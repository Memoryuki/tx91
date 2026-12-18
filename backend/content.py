"""Atomic publications over privately staged original assets; additive migration."""
import json
import re
import time
import threading
from contextlib import nullcontext
from starlette.concurrency import run_in_threadpool
from datetime import datetime
from pathlib import Path

from fastapi import HTTPException, Request
from backend.storage_paths import safe_file

IMAGE_EXT = {'.png', '.jpg', '.jpeg', '.gif', '.webp'}
VIDEO_EXT = {'.mp4', '.webm', '.mkv', '.mov'}
MAX_ASSETS = 40


def install(app, core):
    locks = [threading.RLock() for _ in range(128)]
    def content_lock(cid):
        return locks[cid % len(locks)]
    with core.db() as c:
        c.execute('BEGIN IMMEDIATE')
        for table, additions in {
            'resources': [('parent_kind', "TEXT NOT NULL DEFAULT ''"), ('parent_id', 'INTEGER NOT NULL DEFAULT 0')],
            'uploads': [('target_type', "TEXT NOT NULL DEFAULT ''"), ('target_id', 'INTEGER NOT NULL DEFAULT 0')],
        }.items():
            cols = {r['name'] for r in c.execute('PRAGMA table_info(' + table + ')')}
            for name, sql in additions:
                if name not in cols:
                    c.execute('ALTER TABLE ' + table + ' ADD COLUMN ' + name + ' ' + sql)
        c.executescript('''
        CREATE TABLE IF NOT EXISTS contents(
          id INTEGER PRIMARY KEY AUTOINCREMENT, domain TEXT NOT NULL, owner INTEGER NOT NULL,
          request_key TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL,
          desc TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT '',
          facts TEXT NOT NULL DEFAULT '[]', related TEXT NOT NULL DEFAULT '[]', assets TEXT NOT NULL DEFAULT '[]',
          hd TEXT NOT NULL DEFAULT '', dur TEXT NOT NULL DEFAULT '', badge TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'draft', version INTEGER NOT NULL DEFAULT 1,
          created REAL NOT NULL, updated REAL NOT NULL, UNIQUE(owner,domain,request_key));
        CREATE INDEX IF NOT EXISTS content_owner ON contents(owner,status);
        CREATE INDEX IF NOT EXISTS resource_parent ON resources(parent_kind,parent_id);
        CREATE INDEX IF NOT EXISTS upload_target ON uploads(target_type,target_id,status);
        ''')
        cols = {r['name'] for r in c.execute('PRAGMA table_info(contents)')}
        for name in ('game_date', 'game_map', 'game_mode', 'player_id'):
            if name not in cols:
                c.execute("ALTER TABLE contents ADD COLUMN " + name + " TEXT NOT NULL DEFAULT ''")

        if 'publication' not in {r['name'] for r in c.execute('PRAGMA table_info(contents)')}:
            c.execute("ALTER TABLE contents ADD COLUMN publication TEXT NOT NULL DEFAULT ''")

    def get(c, domain, cid, owner=None):
        row = c.execute('SELECT * FROM contents WHERE id=? AND domain=?', (cid, domain)).fetchone()
        if not row or (owner is not None and row['owner'] != owner):
            raise HTTPException(404, '内容不存在或无权访问')
        return row

    def target(c, owner, data, ext, reserve=True):
        typ, cid = data.get('targetType', ''), data.get('targetId', 0)
        if typ == '' and cid in (0, '', None):
            return '', 0
        if typ not in ('work', 'member') or isinstance(cid, bool):
            raise HTTPException(400, '上传目标无效')
        if isinstance(cid, str) and re.fullmatch(r'[1-9]\d{0,15}', cid):
            cid = int(cid)
        if not isinstance(cid, int) or not 0 < cid <= 2**53-1:
            raise HTTPException(400, '上传目标无效')
        row = get(c, typ, cid, owner)
        if row['status'] == 'deleting' or row['deleted_at']:
            raise HTTPException(409, '内容正在删除')
        allowed = IMAGE_EXT if row['kind'] in ('image', 'article', 'member') else VIDEO_EXT if row['kind'] in ('video', 'game_source', 'pmv') else core.ALLOWED
        if ext not in allowed:
            raise HTTPException(400, '文件类型不符合所选内容类型（图片/成员/图文仅支持图片，视频作品仅支持视频）')
        if reserve:
            count = c.execute('SELECT count(*) FROM resources WHERE parent_kind=? AND parent_id=?', (typ,cid)).fetchone()[0]
            count += c.execute(f'SELECT count(*) FROM uploads WHERE target_type=? AND target_id=? AND status IN {core.ACTIVE}', (typ,cid)).fetchone()[0]
            if count >= MAX_ASSETS:
                raise HTTPException(400, '每条内容最多40个文件，请删除未选暂存或新建作品')
        return typ, cid

    def finalized(c, upload, media):
        typ, cid = upload['target_type'], upload['target_id']
        if not typ:
            return '', 0
        try:
            target(c, upload['owner'], {'targetType':typ,'targetId':cid}, Path(upload['orig_name']).suffix.lower(), False)
        except HTTPException:
            raise ValueError('内容已删除，无法上传文件') from None
        row = get(c, typ, cid, upload['owner'])
        if row['kind'] in ('image','article','member') and not media.startswith('image/'):
            raise ValueError('图片内容无效')
        if row['kind'] in ('video', 'game_source', 'pmv') and not media.startswith('video/'):
            raise ValueError('视频内容无效')
        return typ, cid

    def visible(row, request):
        if row['deleted_at']:
            raise HTTPException(404, '资源已移入回收站')
        if not row['parent_kind']:
            return
        with core.db() as c:
            parent = c.execute('SELECT owner,status,assets,deleted_at,kind FROM contents WHERE id=? AND domain=?', (row['parent_id'],row['parent_kind'])).fetchone()
        if parent and not parent['deleted_at'] and parent['status'] == 'published' and row['id'] in json.loads(parent['assets']):
            return
        u = core.user(request)
        if parent and not parent['deleted_at'] and u and (parent['owner'] == u['id'] or (parent['kind']=='game_source' and core.is_admin(u['id']))) and parent['status'] != 'deleting':
            return
        raise HTTPException(404, '资源不存在或尚未发布')

    def refs(c, ids):
        if not isinstance(ids, list) or len(ids) > 32 or any(not isinstance(x, (str,int)) or isinstance(x,bool) for x in ids):
            raise HTTPException(400, '相关作品格式错误或超过32项')
        out, seen = [], set()
        for val in ids:
            val = str(val)
            if val in seen:
                continue
            seen.add(val)
            if not re.fullmatch(r'w?[1-9]\d{0,15}', val):
                raise HTTPException(400, '相关作品ID无效')
            if val.startswith('w'):
                r = c.execute("SELECT id FROM contents WHERE id=? AND domain='work' AND status='published' AND deleted_at=0", (int(val[1:]),)).fetchone()
                signature = ''
            else:
                r = c.execute("SELECT filename FROM resources WHERE id=? AND parent_kind='' AND deleted_at=0", (int(val),)).fetchone()
                signature = r['filename'] if r else ''
            if not r:
                raise HTTPException(400, '关联作品不存在或未发布：' + val)
            out.append({'id':val,'signature':signature})
        return out

    def related_views(c, saved):
        out = []
        for ref in json.loads(saved):
            ident = ref['id']
            if ident.startswith('w'):
                r = c.execute("SELECT title FROM contents WHERE id=? AND domain='work' AND status='published' AND deleted_at=0", (int(ident[1:]),)).fetchone()
            else:
                r = c.execute("SELECT title FROM resources WHERE id=? AND parent_kind='' AND deleted_at=0 AND filename=?", (int(ident),ref['signature'])).fetchone()
            if r:
                out.append({'id':ident, 'title':r['title'], 'href':'/?work=' + ident})
        return out

    def view(c, row, private=False):
        all_rows = c.execute('SELECT * FROM resources WHERE parent_kind=? AND parent_id=? ORDER BY id', (row['domain'],row['id'])).fetchall()
        by_id = {r['id']:r for r in all_rows}
        chosen = [by_id[n] for n in json.loads(row['assets']) if n in by_id]
        assets = [core.public_resource(r) for r in chosen]
        size = sum(r['size'] for r in chosen)
        first = assets[0] if assets else {}
        result = {k:row[k] for k in ('views','domain','kind','owner','title','category','desc','body','role','hd','dur','badge','status','version','publication','game_date','game_map','game_mode','player_id')}
        result.update(id=('w'+str(row['id']) if row['domain']=='work' else row['id']),
            createdAt=row['created'], date=datetime.fromtimestamp(row['created']).strftime('%Y-%m-%d'), size=size,
            sizeText=f'{size/1024**2:.2f} MB', downloads=sum(r['downloads'] for r in chosen), stars=5, color='',
            emoji={'image':'🖼️','video':'🎬','article':'📰','member':'👤'}.get(row['kind'],'📁'),
            mediaType=first.get('mediaType',''),mediaUrl=first.get('mediaUrl',''),playbackUrl=first.get('playbackUrl',''),playbackStatus=first.get('playbackStatus',''),previewStatusUrl=first.get('previewStatusUrl',''),downloadUrl=first.get('downloadUrl',''),
            assets=assets,facts=json.loads(row['facts']),related=related_views(c,row['related']))
        durations=[a.get('durationSeconds',0) for a in assets]
        result['durationSeconds'] = sum(durations) if durations and all(durations) else 0
        result['thumbnailUrl'] = next((a['thumbnailUrl'] for a in assets if a.get('thumbnailUrl')), '')
        try:
            result.update(core.profile_identity(row['owner']))
        except HTTPException:
            result.update(username='未知用户',profileUrl='',avatarUrl='')
        result['memberId' if row['domain']=='member' else 'workId'] = row['id']
        if row['player_id']:
            player = c.execute('SELECT username FROM users WHERE id=?', (row['player_id'],)).fetchone()
            result['playerName'] = player['username'] if player else '未知成员'
        if row['domain'] == 'member':
            result.update(name=row['title'],motto=row['desc'])
        if private:
            result.update(allAssets=[core.public_resource(r) for r in all_rows], publishedAssetIds=json.loads(row['assets']) if row['status']=='published' else [])
        return result

    def listed(c, domain, owner=None):
        rows = c.execute('SELECT * FROM contents WHERE deleted_at=0 AND domain=? AND '+ ('status=\'published\'' if owner is None else 'owner=?')+' ORDER BY created DESC,id DESC', (domain,) if owner is None else (domain,owner)).fetchall()
        return [view(c,r, owner is not None) for r in rows]

    def normalize(c, data, domain, kind):
        if not isinstance(data, dict):
            raise HTTPException(400, '内容格式错误')
        limits = {'title':120,'category':50,'desc':500,'body':16000,'role':120,'hd':10,'dur':20,'badge':10}
        out = {}
        for key, limit in limits.items():
            val = data.get(key, '')
            if not isinstance(val,str) or len(val)>limit:
                raise HTTPException(400, '字段格式错误或过长：'+key)
            out[key] = val.strip()
        if not out['title']:
            raise HTTPException(400, '标题 / 姓名不能为空')
        out['category'] = '成员风采' if domain=='member' else '图文报道' if kind=='article' else out['category'] or '高清无码'
        if out['badge'] not in ('new','hot','rec','urgent'):
            out['badge'] = ''
        facts = data.get('facts', [])
        if not isinstance(facts,list) or len(facts)>32:
            raise HTTPException(400, '百科资料最多32项')
        clean = []
        for item in facts:
            if not isinstance(item,dict) or any(not isinstance(item.get(k),str) for k in ('label','value')) or not item['label'].strip() or len(item['label'])>80 or len(item['value'])>500:
                raise HTTPException(400, '百科资料格式错误')
            clean.append({'label':item['label'].strip(),'value':item['value'].strip()})
        for key, limit in (('game_date',10),('game_map',50),('game_mode',50),('player_id',16)):
            val = data.get(key, '')
            if not isinstance(val,str) or len(val)>limit:
                raise HTTPException(400, '游戏信息格式错误')
            out[key] = val.strip() if kind in ('pmv','game_source') else ''
        if kind in ('pmv','game_source'):
            if out['game_date']:
                try:
                    datetime.strptime(out['game_date'], '%Y-%m-%d')
                except ValueError:
                    raise HTTPException(400, '请选择有效日期') from None
            if out['player_id'] and not c.execute('SELECT id FROM users WHERE CAST(id AS TEXT)=?',(out['player_id'],)).fetchone():
                raise HTTPException(400, '请选择有效成员')
            out.update(category='PMV专区' if kind=='pmv' else '游戏素材', hd='',dur='',badge='')
        publication = data.get('publication', 'admin' if kind=='game_source' else 'direct') if kind in ('pmv','game_source') else 'direct'
        if publication not in ('admin', 'direct'):
            raise HTTPException(400, '请选择发布方式')
        out['publication'] = publication if kind in ('pmv','game_source') else ''
        out['facts'] = json.dumps(clean,ensure_ascii=False)
        out['related'] = json.dumps(refs(c,data.get('related',[])),ensure_ascii=False)
        return out

    def validate_assets(c, row, ids, publish, body):
        if not isinstance(ids,list) or len(ids)>MAX_ASSETS or any(not isinstance(n,int) or isinstance(n,bool) for n in ids) or len(set(ids))!=len(ids):
            raise HTTPException(400, '文件列表无效、重复或超过40项')
        assets = []
        for rid in ids:
            asset = c.execute('SELECT * FROM resources WHERE id=? AND parent_kind=? AND parent_id=? AND owner=?', (rid,row['domain'],row['id'],row['owner'])).fetchone()
            if not asset:
                raise HTTPException(400, '只能选择当前内容的已上传文件')
            assets.append(asset)
        if row['kind'] in ('image','member','article') and any(not a['media_type'].startswith('image/') for a in assets):
            raise HTTPException(400, '此内容只能包含图片')
        if row['kind'] in ('video','game_source','pmv') and any(not a['media_type'].startswith('video/') for a in assets):
            raise HTTPException(400, '视频作品只能包含视频')
        if publish and row['kind'] in ('image','video','file','game_source','pmv') and not assets:
            raise HTTPException(400, '请选择并完整上传至少一个文件')
        if publish and row['kind']=='article' and not body.strip():
            raise HTTPException(400, '图文正文不能为空')
        for marker in re.finditer(r'\[\[图片(\d+)\]\]',body):
            i = int(marker[1])-1
            if not 0<=i<len(assets) or not assets[i]['media_type'].startswith('image/'):
                raise HTTPException(400, '正文图片编号与所选图片不符')
        return json.dumps(ids)

    async def data(request):
        try:
            value = await request.json()
        except ValueError:
            raise HTTPException(400, '请求格式错误') from None
        if not isinstance(value,dict):
            raise HTTPException(400, '请求格式错误')
        return value

    def remove_asset(row):
        # Filename/owner predicates protect integer IDs reused during upstream deletion.
        base = core.FB.files if row['storage']=='filebrowser' else core.FILES
        filename = row['filename']
        try:
            path = safe_file(base, filename)
        except ValueError:
            raise HTTPException(410, '资源文件不可访问') from None
        if row['storage']=='filebrowser':
            core.FB.remove(filename)
        else:
            path.unlink(missing_ok=True)
        with core.db() as c:
            c.execute('DELETE FROM resources WHERE id=? AND owner=? AND filename=?', (row['id'],row['owner'],filename))
            c.execute("UPDATE uploads SET status='cancelled',resource_id=NULL,updated=? WHERE filename=? AND status='completed'", (time.time(),filename))

    def cleanup(row):
        with content_lock(row['id']):
            return cleanup_locked(row)

    def cleanup_locked(row):
        with core.db() as c:
            assets = c.execute('SELECT * FROM resources WHERE parent_kind=? AND parent_id=? AND owner=?', (row['domain'],row['id'],row['owner'])).fetchall()
        for asset in assets:
            remove_asset(asset)
        with core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            pending = c.execute(f'SELECT count(*) FROM uploads WHERE target_type=? AND target_id=? AND status IN {core.ACTIVE}', (row['domain'],row['id'])).fetchone()[0]
            if not pending:
                c.execute("DELETE FROM contents WHERE id=? AND domain=? AND status='deleting'", (row['id'],row['domain']))
        return not pending

    def maintenance():
        with core.db() as c:
            rows = c.execute("SELECT * FROM contents WHERE status='deleting' ORDER BY updated LIMIT 4").fetchall()
        for row in rows:
            try:
                cleanup(row)
            except (HTTPException,OSError):
                continue

    def routes(domain, prefix):
        @app.get(prefix)
        def collection():
            with core.db() as c:
                return listed(c,domain)

        @app.post(prefix)
        async def create(request: Request):
            u = core.require_user(request)
            d = await data(request)
            request_key = d.get('requestId')
            if not isinstance(request_key,str) or not re.fullmatch('[a-f0-9]{32}',request_key):
                raise HTTPException(400,'请求标识无效')
            kind = 'member' if domain=='member' else d.get('kind')
            if kind not in ('image','video','file','article','member','game_source','pmv') or (domain=='work' and kind=='member'):
                raise HTTPException(400,'内容类型无效')
            with core.db() as c:
                c.execute('BEGIN IMMEDIATE')
                old = c.execute('SELECT * FROM contents WHERE owner=? AND domain=? AND request_key=?', (u['id'],domain,request_key)).fetchone()
                if old:
                    if old['kind'] != kind:
                        raise HTTPException(409,'请求标识已用于另一种内容')
                    return view(c,old,True)
                fields = normalize(c,d,domain,kind)
                now = time.time()
                names = list(fields)
                cur = c.execute('INSERT INTO contents(domain,owner,request_key,kind,'+','.join(names)+',created,updated) VALUES('+','.join('?' for _ in range(len(names)+6))+')', (domain,u['id'],request_key,kind,*[fields[k] for k in names],now,now))
                return view(c,get(c,domain,cur.lastrowid),True)

        @app.get(prefix+'/{cid}')
        def detail(cid: int, request: Request):
            u = core.user(request)
            with core.db() as c:
                row = get(c,domain,cid)
                own = u and (row['owner']==u['id'] or (row['kind']=='game_source' and core.is_admin(u['id'])))
                if row['deleted_at'] or (row['status']!='published' and not own):
                    raise HTTPException(404,'内容不存在或尚未发布')
                return view(c,row,bool(own))

        @app.put(prefix+'/{cid}')
        async def update(cid: int, request: Request):
            u = core.require_user(request)
            d = await data(request)
            if not isinstance(d.get('version'),int) or isinstance(d['version'],bool) or not isinstance(d.get('publish'),bool):
                raise HTTPException(400,'版本与发布状态无效')
            def commit():
                with content_lock(cid), core.db() as c:
                    c.execute('BEGIN IMMEDIATE')
                    row = get(c,domain,cid,u['id'])
                    if row['deleted_at'] or row['status']=='deleting' or row['version']!=d['version']:
                        raise HTTPException(409,'版本已改变或内容正在删除，请重新载入核对')
                    fields = normalize(c,d,domain,row['kind'])
                    if row['kind']=='game_source' or (row['kind']=='pmv' and not core.is_admin(u['id'])):
                        fields['player_id'] = str(u['id'])
                    if d['publish'] and row['kind'] in ('pmv','game_source') and any(not fields[k] for k in ('game_date','game_map','game_mode','player_id')):
                        raise HTTPException(400, '请填写日期、地图、模式并选择成员')
                    fields['assets'] = validate_assets(c,row,d.get('assetIds'),d['publish'],fields['body'])
                    kind = row['kind']
                    if d['publish'] and kind in ('pmv','game_source'):
                        kind = 'pmv' if fields['publication']=='direct' else 'game_source'
                        fields.update(kind=kind, category='PMV专区' if kind=='pmv' else '游戏素材')
                    fields['status'] = ('submitted' if kind=='game_source' else 'published') if d['publish'] else 'draft'
                    names = list(fields)
                    c.execute('UPDATE contents SET '+','.join(k+'=?' for k in names)+',version=version+1,updated=? WHERE id=?', (*[fields[k] for k in names],time.time(),cid))
                    return view(c,get(c,domain,cid),True)
            return await run_in_threadpool(commit)

        @app.delete(prefix+'/{cid}')
        def delete(cid: int, request: Request):
            return core.community_trash('w' if domain=='work' else 'm', cid, request)

    routes('work','/api/works')
    routes('member','/api/members')

    @app.get('/api/content/mine')
    def mine(request: Request):
        u = core.require_user(request)
        with core.db() as c:
            resources = c.execute("SELECT * FROM resources WHERE owner=? AND parent_kind='' AND deleted_at=0 ORDER BY id DESC", (u['id'],)).fetchall()
            return {'works':listed(c,'work',u['id']), 'members':listed(c,'member',u['id']), 'resources':[core.public_resource(r) for r in resources]}

    def check_delete(row):
        if row['parent_kind']:
            with core.db() as c:
                r = c.execute("SELECT assets,status FROM contents WHERE id=? AND domain=?", (row['parent_id'],row['parent_kind'])).fetchone()
            if r and r['status']=='published' and row['id'] in json.loads(r['assets']):
                raise HTTPException(409,'文件已发布，请先在编辑页面移除')

    core.content_lock = content_lock
    core.content_view = view
    core.content_upload_target = target
    core.content_finalize_target = finalized
    core.content_check_visible = visible
    core.content_list = lambda c: listed(c,'work')
    core.member_list = lambda c: listed(c,'member')
    core.content_remove_asset = remove_asset
    core.content_check_delete = check_delete
    core.content_asset_lock = lambda row: content_lock(row['parent_id']) if row['parent_kind'] else nullcontext()
    core.content_maintenance = maintenance
