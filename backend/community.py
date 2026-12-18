"""Account-ID roles, recoverable deletion, bounded discussion and catalogue APIs."""
import json
import fcntl
import re
import shutil
import time
from datetime import datetime
from fastapi import HTTPException, Request
from fastapi.responses import FileResponse


def install(app, core):
    with core.db() as c:
        for table in ('resources', 'contents'):
            cols = {r['name'] for r in c.execute('PRAGMA table_info(' + table + ')')}
            if 'deleted_at' not in cols:
                c.execute('ALTER TABLE ' + table + ' ADD COLUMN deleted_at REAL NOT NULL DEFAULT 0')
            if 'purging' not in cols:
                c.execute('ALTER TABLE ' + table + ' ADD COLUMN purging INTEGER NOT NULL DEFAULT 0')
        c.executescript('''
        CREATE TABLE IF NOT EXISTS administrators(user_id INTEGER PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, actor INTEGER NOT NULL,
          action TEXT NOT NULL, target TEXT NOT NULL, created REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT NOT NULL,
          author INTEGER NOT NULL, parent INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL,
          created REAL NOT NULL, edited REAL NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0,
          request_key TEXT NOT NULL, UNIQUE(author,request_key));
        CREATE INDEX IF NOT EXISTS comment_thread ON comments(target,parent,id);
        CREATE TABLE IF NOT EXISTS comment_likes(comment_id INTEGER NOT NULL,user_id INTEGER NOT NULL,
          PRIMARY KEY(comment_id,user_id));
        CREATE TABLE IF NOT EXISTS comment_reports(comment_id INTEGER NOT NULL,user_id INTEGER NOT NULL,
          reason TEXT NOT NULL, created REAL NOT NULL, resolved INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(comment_id,user_id));
        ''')
        # Administrators are assigned once by a verified deployment transaction.
        # Never auto-promote usernames or a reused ID after an empty-database recovery.

    def is_admin(uid):
        with core.db() as c:
            return bool(c.execute('SELECT 1 FROM administrators WHERE user_id=?', (uid,)).fetchone())

    def admin_user(request):
        u = core.require_user(request)
        if not is_admin(u['id']):
            raise HTTPException(403, '需要管理员权限')
        return u

    def audit(c, uid, action, target):
        c.execute('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)', (uid,action,str(target),time.time()))

    async def body(request):
        try:
            d = await request.json()
        except ValueError:
            raise HTTPException(400, '请求格式错误') from None
        if not isinstance(d, dict):
            raise HTTPException(400, '请求格式错误')
        return d

    def target(c, key, request, manage=False):
        if not re.fullmatch(r'[rwm][1-9]\d{0,15}', key):
            raise HTTPException(404, '内容不存在')
        kind, ident = key[0], int(key[1:])
        if kind == 'r':
            row = c.execute("SELECT * FROM resources WHERE id=? AND parent_kind=''", (ident,)).fetchone()
        else:
            row = c.execute('SELECT * FROM contents WHERE id=? AND domain=?', (ident,'work' if kind=='w' else 'member')).fetchone()
        if not row:
            raise HTTPException(404, '内容不存在')
        if manage:
            u = core.require_user(request)
            if row['owner'] != u['id'] and not is_admin(u['id']):
                raise HTTPException(403 if kind=='r' else 404, '内容不存在或无权管理')
        elif row['deleted_at'] or (kind != 'r' and row['status'] != 'published'):
            raise HTTPException(404, '内容不存在或未发布')
        # Legacy INTEGER PRIMARY KEY can be reused after physical deletion.
        thread = key + (':' + row['filename'] if kind=='r' else '')
        return row, thread

    def trash(kind, ident, request):
        u = core.require_user(request)
        key = kind + str(ident)
        lock = core.content_lock(ident) if kind!='r' else core.content_asset_lock(core.get_resource(ident,True)[0])
        with lock, core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            row, _ = target(c,key,request,True)
            if row['deleted_at']:
                return {'ok':True}
            if kind!='r':
                active = c.execute(f'SELECT count(*) FROM uploads WHERE target_type=? AND target_id=? AND status IN {core.ACTIVE}',(row['domain'],ident)).fetchone()[0]
                if active:
                    raise HTTPException(409,'仍有上传任务，请先完成或取消再移入回收站')
                c.execute('UPDATE contents SET deleted_at=?,version=version+1 WHERE id=?',(time.time(),ident))
                c.execute('UPDATE resources SET deleted_at=? WHERE parent_kind=? AND parent_id=?',(time.time(),row['domain'],ident))
            else:
                c.execute('UPDATE resources SET deleted_at=? WHERE id=?',(time.time(),ident))
            audit(c,u['id'],'trash',key)
        return {'ok':True}

    core.is_admin = is_admin
    core.require_admin = admin_user
    core.community_trash = trash
    core.audit = audit

    @app.get('/api/permissions')
    def permissions(request: Request):
        u = core.user(request)
        return {'admin':bool(u and is_admin(u['id']))}

    @app.get('/api/trash')
    def trash_list(request: Request, page: int=1):
        u = core.require_user(request)
        page = max(1,page)
        with core.db() as c:
            owner = '' if is_admin(u['id']) else ' AND owner=?'
            args = () if not owner else (u['id'],)
            query = "SELECT 'r'||id AS key,title,owner,deleted_at,purging FROM resources WHERE parent_kind='' AND deleted_at>0"+owner+" UNION ALL SELECT CASE domain WHEN 'work' THEN 'w' ELSE 'm' END||id,title,owner,deleted_at,purging FROM contents WHERE deleted_at>0"+owner
            total = c.execute('SELECT count(*) FROM ('+query+')',args+args).fetchone()[0]
            rows = [dict(r) for r in c.execute(query+' ORDER BY deleted_at DESC LIMIT 20 OFFSET ?',args+args+((page-1)*20,))]
        return {'items':rows,'total':total,'page':page,'pageSize':20,'minimumDays':30}

    @app.post('/api/trash/{key}/restore')
    def restore(key: str, request: Request):
        u = core.require_user(request)
        with core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            row, _ = target(c,key,request,True)
            if row['purging'] or (key[0]!='r' and row['status']=='deleting'):
                raise HTTPException(409,'原资源已进入永久清理，无法恢复')
            table = 'resources' if key[0]=='r' else 'contents'
            c.execute('UPDATE '+table+' SET deleted_at=0 WHERE id=?',(row['id'],))
            if key[0]!='r':
                c.execute('UPDATE contents SET version=version+1 WHERE id=?',(row['id'],))
                c.execute('UPDATE resources SET deleted_at=0 WHERE parent_kind=? AND parent_id=?',(row['domain'],row['id']))
            audit(c,u['id'],'restore',key)
        return {'ok':True}

    @app.delete('/api/trash/{key}')
    def purge(key: str, request: Request):
        u = admin_user(request)
        with core.db() as c:
            initial, _ = target(c,key,request,True)
        raise HTTPException(409,'回收站满30天自动清理，无需手动操作')

    @app.post('/api/admin/resources/{key}/trash')
    def admin_trash(key: str, request: Request):
        admin_user(request)
        with core.db() as c:
            target(c,key,request,True)
        return trash(key[0],int(key[1:]),request)

    @app.patch('/api/admin/resources/{key}')
    async def admin_edit(key: str, request: Request):
        u = admin_user(request)
        d = await body(request)
        vals = []
        for field, limit in [('title',120),('category',50),('desc',500)]:
            value = d.get(field)
            if not isinstance(value,str) or not value.strip() and field=='title' or isinstance(value,str) and len(value)>limit:
                raise HTTPException(400,'标题、分类或简介无效')
            vals.append(value.strip())
        with core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            row, _ = target(c,key,request,True)
            if row['deleted_at']:
                raise HTTPException(409,'请先恢复资源')
            table = 'resources' if key[0]=='r' else 'contents'
            extra = '' if table=='resources' else ',version=version+1'
            if table=='contents' and 'version' in d and d['version']!=row['version']:
                raise HTTPException(409,'内容已更新，请重新打开编辑')
            if table=='contents' and 'body' in d:
                if not isinstance(d['body'],str) or len(d['body'])>16000:raise HTTPException(400,'正文最多16000字')
                if row['kind']=='article' and not d['body'].strip():raise HTTPException(400,'正文不能为空')
                extra+=',body=?';vals.append(d['body'])
            c.execute('UPDATE '+table+' SET title=?,category=?,desc=?'+extra+' WHERE id=?',(*vals,row['id']))
            audit(c,u['id'],'edit',key)
        return {'ok':True}

    @app.get('/api/admin/overview')
    def overview(request: Request):
        admin_user(request)
        usage = shutil.disk_usage(core.DATA)
        with core.db() as c:
            counts = {t:c.execute('SELECT count(*) FROM '+t).fetchone()[0] for t in ('users','resources','contents','comments')}
            originals = c.execute('SELECT coalesce(sum(size),0) FROM resources').fetchone()[0]
            trash_bytes = c.execute('SELECT coalesce(sum(size),0) FROM resources WHERE deleted_at>0').fetchone()[0]
            queue = {r['status']:r['n'] for r in c.execute('SELECT status,count(*) n FROM previews GROUP BY status')}
            logs = [dict(r) for r in c.execute('SELECT a.*,u.username FROM audit a LEFT JOIN users u ON u.id=a.actor ORDER BY a.id DESC LIMIT 50')]
            queue_items = [dict(r) for r in c.execute("SELECT r.id,r.title,r.owner,coalesce(p.status,'pending') status,coalesce(p.attempts,0) attempts FROM resources r LEFT JOIN previews p ON p.resource_id=r.id WHERE r.media_type LIKE 'video/%' AND r.deleted_at=0 AND (p.status IS NULL OR p.status!='ready') ORDER BY r.created LIMIT 50")]
        sizes = {}
        for name in ('previews','playback','thumbnails','avatars','backups'):
            folder = core.DATA/name
            sizes[name] = 0
            if folder.exists():
                for p in folder.rglob('*'):
                    try:
                        if p.is_file() and not p.is_symlink():
                            sizes[name] += p.stat().st_size
                    except OSError:
                        pass  # Regenerable caches may finish/prune during this read-only scan.
        return {'counts':counts,'originalBytes':originals,'trashBytes':trash_bytes,'disk':{'total':usage.total,'free':usage.free},'storageBytes':sizes,'previews':queue,'queue':queue_items,'audit':logs}

    @app.get('/api/admin/resources')
    def admin_resources(request: Request, page: int=1, q: str=''):
        admin_user(request)
        page = max(1,page)
        with core.db() as c:
            query = "SELECT 'r'||r.id AS key,r.title,r.category,r.desc,r.owner,r.deleted_at,r.created,'published' status,u.username,'' body,'' kind,0 version FROM resources r JOIN users u ON u.id=r.owner WHERE r.parent_kind='' UNION ALL SELECT CASE domain WHEN 'work' THEN 'w' ELSE 'm' END||r.id,r.title,r.category,r.desc,r.owner,r.deleted_at,r.created,r.status,u.username,r.body,r.kind,r.version FROM contents r JOIN users u ON u.id=r.owner"
            where = ' WHERE deleted_at=0 AND instr(lower(title||\' \'||username),lower(?))>0'
            args = (q[:120],)
            total = c.execute('SELECT count(*) FROM ('+query+')'+where,args).fetchone()[0]
            rows = [dict(r) for r in c.execute('SELECT * FROM ('+query+')'+where+' ORDER BY created DESC,key LIMIT 20 OFFSET ?',args+((page-1)*20,))]
        return {'items':rows,'total':total,'page':page,'pageSize':20}

    @app.get('/api/catalog')
    def catalog(page: int=1, q: str='', category: str='', kind: str='', sort: str='newest', date: str='', map: str='', mode: str='', player: str=''):
        if page<1 or len(q)>120 or len(category)>50 or kind not in ('','image','video','article','file') or sort not in ('newest','oldest','title'):
            raise HTTPException(400,'筛选参数无效')
        if len(date)>10 or len(map)>50 or len(mode)>50 or len(player)>16:
            raise HTTPException(400,'筛选参数无效')
        if date:
            try: datetime.strptime(date, '%Y-%m-%d')
            except ValueError: raise HTTPException(400,'请选择有效日期') from None
        with core.db() as c:
            query = "SELECT 'r' source,r.id,r.title,r.category,r.desc,r.created,CASE WHEN r.media_type LIKE 'image/%' THEN 'image' WHEN r.media_type LIKE 'video/%' THEN 'video' ELSE 'file' END kind,u.username,0 is_pmv,'' game_date,'' game_map,'' game_mode,'' player_id FROM resources r JOIN users u ON u.id=r.owner WHERE r.parent_kind='' AND r.deleted_at=0 UNION ALL SELECT 'w',r.id,r.title,r.category,r.desc,r.created,CASE WHEN r.kind='pmv' THEN 'video' ELSE r.kind END,u.username,r.kind='pmv',r.game_date,r.game_map,r.game_mode,r.player_id FROM contents r JOIN users u ON u.id=r.owner WHERE r.domain='work' AND r.status='published' AND r.deleted_at=0"
            where = " WHERE instr(lower(title||' '||desc||' '||username),lower(?))>0 AND (?='' OR category=?) AND (?='' OR kind=?)"
            args = (q.strip(),category,category,kind,kind)
            if category=='PMV专区':
                where += " AND is_pmv=1 AND (?='' OR game_date=?) AND (?='' OR game_map=?) AND (?='' OR game_mode=?) AND (?='' OR player_id=?)"
                args += (date,date,map,map,mode,mode,player,player)
            pmv_rows = c.execute("SELECT game_map,game_mode,player_id,u.username FROM contents r JOIN users u ON CAST(u.id AS TEXT)=r.player_id WHERE r.domain='work' AND r.kind='pmv' AND r.status='published' AND r.deleted_at=0").fetchall()
            pmv_options = {'maps':sorted({r['game_map'] for r in pmv_rows if r['game_map']}), 'modes':sorted({r['game_mode'] for r in pmv_rows if r['game_mode']}), 'players':dict(sorted({r['player_id']:r['username'] for r in pmv_rows}.items(),key=lambda item:item[1]))}
            total = c.execute('SELECT count(*) FROM ('+query+')'+where,args).fetchone()[0]
            summary = c.execute('SELECT count(*),max(created),coalesce(sum(created>=?),0) FROM ('+query+')',(datetime.now().replace(hour=0,minute=0,second=0,microsecond=0).timestamp(),)).fetchone()
            today=c.execute("SELECT count(DISTINCT e.entity||e.target) FROM publication_events e JOIN ("+query+") p ON e.entity=p.source AND e.target=p.id WHERE e.published>=? AND (e.entity!='r' OR e.signature=(SELECT filename FROM resources WHERE id=p.id))",(datetime.now().replace(hour=0,minute=0,second=0,microsecond=0).timestamp(),)).fetchone()[0]
            categories = [r[0] for r in c.execute('SELECT DISTINCT category FROM ('+query+') ORDER BY category')]
            order = {'newest':'created DESC,source,id DESC','oldest':'created,source,id','title':'title COLLATE NOCASE,source,id'}[sort]
            rows = c.execute('SELECT source,id FROM ('+query+')'+where+' ORDER BY '+order+' LIMIT 12 OFFSET ?',args+((page-1)*12,)).fetchall()
            items = []
            for r in rows:
                table = 'resources' if r['source']=='r' else 'contents'
                row = c.execute('SELECT * FROM '+table+' WHERE id=?',(r['id'],)).fetchone()
                items.append(core.public_resource(row) if table=='resources' else core.content_view(c,row))
        return {'items':items,'total':total,'page':page,'pageSize':12,'categories':categories,'siteTotal':summary[0],'latestDate':datetime.fromtimestamp(summary[1]).strftime('%Y-%m-%d') if summary[1] else '暂无','today':today,'pmvOptions':pmv_options}

    @app.get('/api/catalog/{key}')
    def catalog_item(key: str, request: Request):
        with core.db() as c:
            row, _ = target(c,key,request)
            return core.public_resource(row) if key[0]=='r' else core.content_view(c,row)

    @app.post('/api/previews/{rid}/retry')
    def retry(rid: int, request: Request):
        u = core.require_user(request)
        row, _ = core.get_resource(rid)
        if row['owner']!=u['id'] and not is_admin(u['id']):
            raise HTTPException(403,'只能重试自己的视频')
        if row['deleted_at'] or not row['media_type'].startswith('video/'):
            raise HTTPException(400,'资源不是可处理的视频')
        core.rate(request,'preview-retry-'+str(u['id']),10,300)
        with core.db() as c:
            c.execute("UPDATE previews SET status='pending',attempts=0,retry_at=0,error='' WHERE resource_id=? AND status='error'",(rid,))
        return core.preview_info(row)

    def comment_view(c, r, uid, admin):
        d = dict(r)
        d.pop('target',None)
        d.pop('request_key',None)
        d['body'] = '' if r['deleted'] else r['body']
        try:
            d.update(core.profile_identity(r['author']))
        except HTTPException:
            d.update(username='已注销用户',profileUrl='',avatarUrl='')
        d['canEdit'] = uid==r['author'] and not r['deleted']
        d['canDelete'] = bool(uid and (uid==r['author'] or admin) and not r['deleted'])
        d['likes'] = c.execute('SELECT count(*) FROM comment_likes WHERE comment_id=?',(r['id'],)).fetchone()[0]
        d['liked'] = bool(uid and c.execute('SELECT 1 FROM comment_likes WHERE comment_id=? AND user_id=?',(r['id'],uid)).fetchone())
        return d

    @app.get('/api/discussions/{key}')
    def discussion(key: str, request: Request, page: int=1, parent: int=0):
        if page<1 or parent<0:
            raise HTTPException(400,'页码无效')
        u = core.user(request)
        uid = u['id'] if u else None
        admin = bool(uid and is_admin(uid))
        with core.db() as c:
            _, thread = target(c,key,request)
            if parent and not c.execute('SELECT 1 FROM comments WHERE id=? AND target=? AND parent=0',(parent,thread)).fetchone():
                raise HTTPException(404,'评论不存在')
            total = c.execute('SELECT count(*) FROM comments WHERE target=? AND parent=?',(thread,parent)).fetchone()[0]
            count = c.execute('SELECT count(*) FROM comments WHERE target=? AND deleted=0',(thread,)).fetchone()[0]
            rows = c.execute('SELECT * FROM comments WHERE target=? AND parent=? ORDER BY id '+('ASC' if parent else 'DESC')+' LIMIT 20 OFFSET ?',(thread,parent,(page-1)*20)).fetchall()
            items = []
            for r in rows:
                d = comment_view(c,r,uid,admin)
                d['replies'] = c.execute('SELECT count(*) FROM comments WHERE parent=?',(r['id'],)).fetchone()[0]
                items.append(d)
        return {'items':items,'total':total,'count':count,'page':page,'pageSize':20}

    @app.get('/api/discussions/{key}/locate/{cid}')
    def locate_comment(key: str, cid: int, request: Request):
        with core.db() as c:
            _, thread = target(c,key,request)
            row = c.execute('SELECT * FROM comments WHERE id=? AND target=?',(cid,thread)).fetchone()
            if not row:
                raise HTTPException(404,'评论不存在')
            root = row['parent'] or cid
            before = c.execute('SELECT count(*) FROM comments WHERE target=? AND parent=0 AND id>?',(thread,root)).fetchone()[0]
            replies_before = c.execute('SELECT count(*) FROM comments WHERE target=? AND parent=? AND id<?',(thread,root,cid)).fetchone()[0] if row['parent'] else 0
        return {'page':before//20+1,'parent':row['parent'],'replyPage':replies_before//20+1}

    @app.post('/api/discussions/{key}')
    async def add_comment(key: str, request: Request):
        u = core.require_user(request)
        d = await body(request)
        text, parent, nonce = d.get('body',''),d.get('parent',0),d.get('requestId','')
        if not isinstance(text,str) or not 1<=len(text.strip())<=2000 or type(parent)!=int or parent<0 or not isinstance(nonce,str) or not re.fullmatch('[a-f0-9]{32}',nonce):
            raise HTTPException(400,'评论需为1–2000字，请求标识或回复对象无效')
        with core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            _, thread = target(c,key,request)
            old = c.execute('SELECT * FROM comments WHERE author=? AND request_key=?',(u['id'],nonce)).fetchone()
            if old:
                if old['target']!=thread or old['body']!=text.strip() or old['parent']!=parent:
                    raise HTTPException(409,'重复请求内容不一致')
                return {'id':old['id']}
            if parent and not c.execute('SELECT 1 FROM comments WHERE id=? AND target=? AND parent=0 AND deleted=0',(parent,thread)).fetchone():
                raise HTTPException(400,'只能回复当前内容中未删除的主评论')
            n = c.execute('SELECT count(*) FROM comments WHERE author=? AND created>?',(u['id'],time.time()-60)).fetchone()[0]
            if n>=5:
                raise HTTPException(429,'每分钟最多5条评论，请稍后再试')
            cur = c.execute('INSERT INTO comments(target,author,parent,body,created,request_key) VALUES(?,?,?,?,?,?)',(thread,u['id'],parent,text.strip(),time.time(),nonce))
            return {'id':cur.lastrowid}

    def get_comment(c, key, cid, request):
        _, thread = target(c,key,request)
        r = c.execute('SELECT * FROM comments WHERE id=? AND target=?',(cid,thread)).fetchone()
        if not r:
            raise HTTPException(404,'评论不存在')
        return r

    @app.put('/api/discussions/{key}/{cid}')
    async def edit_comment(key: str, cid: int, request: Request):
        u = core.require_user(request)
        d = await body(request)
        text = d.get('body')
        if not isinstance(text,str) or not 1<=len(text.strip())<=2000:
            raise HTTPException(400,'评论需为1–2000字')
        with core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            r = get_comment(c,key,cid,request)
            if r['author']!=u['id'] or r['deleted']:
                raise HTTPException(403,'只能编辑自己的未删除评论')
            c.execute('UPDATE comments SET body=?,edited=? WHERE id=?',(text.strip(),time.time(),cid))
        return {'ok':True}

    @app.delete('/api/discussions/{key}/{cid}')
    def delete_comment(key: str, cid: int, request: Request):
        u = core.require_user(request)
        with core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            r = get_comment(c,key,cid,request)
            if r['author']!=u['id'] and not is_admin(u['id']):
                raise HTTPException(403,'只能删除自己的评论')
            c.execute("UPDATE comments SET deleted=1,body='' WHERE id=?",(cid,))
            c.execute('UPDATE comment_reports SET resolved=1 WHERE comment_id=?',(cid,))
            audit(c,u['id'],'comment-delete',cid)
        return {'ok':True}

    @app.put('/api/discussions/{key}/{cid}/like')
    async def like(key: str, cid: int, request: Request):
        u = core.require_user(request)
        d = await body(request)
        if type(d.get('liked'))!=bool:
            raise HTTPException(400,'点赞状态无效')
        with core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            r = get_comment(c,key,cid,request)
            if r['deleted']:
                raise HTTPException(404,'评论已删除')
            if d['liked']:
                c.execute('INSERT OR IGNORE INTO comment_likes VALUES(?,?)',(cid,u['id']))
            else:
                c.execute('DELETE FROM comment_likes WHERE comment_id=? AND user_id=?',(cid,u['id']))
        return {'ok':True}

    @app.post('/api/discussions/{key}/{cid}/report')
    async def report(key: str, cid: int, request: Request):
        u = core.require_user(request)
        d = await body(request)
        reason = d.get('reason','')
        if not isinstance(reason,str) or not 1<=len(reason.strip())<=300:
            raise HTTPException(400,'举报原因需为1–300字')
        core.rate(request,'report-'+str(u['id']),10,600)
        with core.db() as c:
            get_comment(c,key,cid,request)
            c.execute('INSERT OR IGNORE INTO comment_reports VALUES(?,?,?,?,0)',(cid,u['id'],reason.strip(),time.time()))
        return {'ok':True}

    @app.get('/api/admin/comments')
    def admin_comments(request: Request, page: int=1, reports: bool=False):
        admin_user(request)
        with core.db() as c:
            where = ' WHERE EXISTS(SELECT 1 FROM comment_reports r WHERE r.comment_id=t.id AND r.resolved=0)' if reports else ''
            total = c.execute('SELECT count(*) FROM comments t'+where).fetchone()[0]
            items = [dict(r) for r in c.execute('SELECT t.id,t.target,t.body,t.author,t.deleted,t.created,u.username FROM comments t LEFT JOIN users u ON u.id=t.author'+where+' ORDER BY t.id DESC LIMIT 20 OFFSET ?',((max(1,page)-1)*20,))]
            for item in items:
                item['reports'] = [dict(r) for r in c.execute('SELECT reason,created FROM comment_reports WHERE comment_id=? AND resolved=0',(item['id'],))]
                key = item['target'].split(':',1)[0]
                item['url'] = ''
                try:
                    _, thread = target(c,key,request)
                    if thread == item['target']:
                        item['url'] = ('/members.html?id='+key[1:] if key[0]=='m' else '/?work='+('w' if key[0]=='w' else '')+key[1:])+'&comment='+str(item['id'])
                except HTTPException:
                    pass  # Recycled/private or replaced resources must not open another thread.
        return {'items':items,'total':total,'page':page,'pageSize':20}

    @app.post('/api/admin/comments/{cid}/{action}')
    def moderate(cid: int, action: str, request: Request):
        u = admin_user(request)
        if action not in ('delete','resolve'):
            raise HTTPException(404,'操作不存在')
        with core.db() as c:
            if action=='delete':
                c.execute("UPDATE comments SET deleted=1,body='' WHERE id=?",(cid,))
            c.execute('UPDATE comment_reports SET resolved=1 WHERE comment_id=?',(cid,))
            audit(c,u['id'],'comment-'+action,cid)
        return {'ok':True}

    @app.get('/admin.html')
    def admin_page():
        return FileResponse(core.ROOT/'admin.html')
