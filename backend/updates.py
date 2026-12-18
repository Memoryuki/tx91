"""Public daily release notes and publication history; never expose private audit logs."""
from datetime import datetime, timezone
from email.utils import format_datetime
from hashlib import sha256
from html import escape
from xml.etree.ElementTree import Element, SubElement, tostring
from zoneinfo import ZoneInfo
import re
import time
from fastapi import HTTPException, Request
from fastapi.responses import FileResponse, Response

ZONE = ZoneInfo('Asia/Shanghai')


def install(app, core):
    with core.db() as c:
        c.executescript('''
        CREATE TABLE IF NOT EXISTS release_notes(
          id INTEGER PRIMARY KEY AUTOINCREMENT, author INTEGER NOT NULL,
          day TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
          request_key TEXT NOT NULL UNIQUE, version INTEGER NOT NULL DEFAULT 1,
          created REAL NOT NULL, edited REAL NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS publication_events(
          id INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT NOT NULL,
          target INTEGER NOT NULL, signature TEXT NOT NULL DEFAULT '',
          published REAL NOT NULL, historical INTEGER NOT NULL DEFAULT 0,
          UNIQUE(entity,target,signature));
        CREATE INDEX IF NOT EXISTS publication_date ON publication_events(published DESC,id DESC);
        CREATE INDEX IF NOT EXISTS release_date ON release_notes(day DESC,id DESC);
        CREATE TRIGGER IF NOT EXISTS publication_legacy_insert AFTER INSERT ON resources
          WHEN NEW.parent_kind='' AND NEW.deleted_at=0
          BEGIN
            INSERT OR IGNORE INTO publication_events(entity,target,signature,published)
            VALUES('r',NEW.id,NEW.filename,NEW.created);
          END;
        CREATE TRIGGER IF NOT EXISTS publication_content_publish AFTER UPDATE OF status ON contents
          WHEN NEW.status='published' AND NEW.deleted_at=0 AND OLD.status!='published'
          BEGIN
            INSERT OR IGNORE INTO publication_events(entity,target,published)
            VALUES(CASE NEW.domain WHEN 'work' THEN 'w' ELSE 'm' END,NEW.id,
              CAST(strftime('%s','now') AS REAL));
          END;
        CREATE TRIGGER IF NOT EXISTS publication_content_insert AFTER INSERT ON contents
          WHEN NEW.status='published' AND NEW.deleted_at=0
          BEGIN
            INSERT OR IGNORE INTO publication_events(entity,target,published)
            VALUES(CASE NEW.domain WHEN 'work' THEN 'w' ELSE 'm' END,NEW.id,
              CAST(strftime('%s','now') AS REAL));
          END;
        ''')
        # Existing first-publication times were not recorded. Do not invent them.
        c.execute("INSERT OR IGNORE INTO publication_events(entity,target,signature,published,historical) SELECT 'r',id,filename,created,1 FROM resources WHERE parent_kind='' AND deleted_at=0")
        c.execute("INSERT OR IGNORE INTO publication_events(entity,target,published,historical) SELECT CASE domain WHEN 'work' THEN 'w' ELSE 'm' END,id,created,1 FROM contents WHERE status='published' AND deleted_at=0")

    # Resolve titles/identities against current visibility on EVERY request. A stale
    # event cannot disclose drafts, recycled/deleted content or a reused legacy ID.
    union = '''
      SELECT 'site' type,n.id id,n.day day,n.created ts,n.author owner,n.title title,
        n.body body,n.version version,n.edited edited,'' entity,0 target,0 historical
        FROM release_notes n
      UNION ALL
      SELECT 'upload',e.id,date(e.published,'unixepoch','+8 hours'),e.published,r.owner,
        r.title,'',0,0,'r',r.id,e.historical
        FROM publication_events e JOIN resources r ON e.entity='r' AND r.id=e.target
        AND r.filename=e.signature WHERE r.parent_kind='' AND r.deleted_at=0
      UNION ALL
      SELECT 'upload',e.id,date(e.published,'unixepoch','+8 hours'),e.published,r.owner,
        r.title,'',0,0,e.entity,r.id,e.historical
        FROM publication_events e JOIN contents r ON r.id=e.target
        AND ((e.entity='w' AND r.domain='work') OR (e.entity='m' AND r.domain='member'))
        WHERE r.status='published' AND r.deleted_at=0
    '''

    def validate_day(day):
        if not isinstance(day,str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}',day):
            raise HTTPException(400,'日期格式应为 YYYY-MM-DD')
        try:
            value = datetime.strptime(day,'%Y-%m-%d').date()
        except ValueError:
            raise HTTPException(400,'日期无效') from None
        if value>datetime.now(ZONE).date():
            raise HTTPException(400,'不能发布未来日期的日志')
        return day

    @app.get('/api/updates')
    def listing(request: Request, page: int=1, day: str='', kind: str='all', q: str=''):
        if not 1<=page<=1000000 or kind not in ('all','site','upload'):
            raise HTTPException(400,'分页或类型无效')
        if day:
            validate_day(day)
        q = q.strip()
        if len(q)>120:
            raise HTTPException(400,'搜索内容最多120字')
        u = core.user(request)
        manage = bool(u and core.is_admin(u['id']))
        where = """ WHERE (?='' OR day=?) AND (?='all' OR type=?)
          AND (?='' OR instr(lower(title),lower(?))>0 OR instr(lower(body),lower(?))>0
            OR owner IN (SELECT id FROM users WHERE instr(lower(username),lower(?))>0))"""
        args = (day,day,kind,kind,q,q,q,q)
        with core.db() as c:
            total = c.execute('SELECT count(*) FROM ('+union+')'+where,args).fetchone()[0]
            rows = c.execute('SELECT * FROM ('+union+')'+where+' ORDER BY day DESC,ts DESC,type,id DESC LIMIT 20 OFFSET ?',args+((page-1)*20,)).fetchall()
        items = []
        for row in rows:
            r = dict(row)
            owner = r.pop('owner')
            try:
                identity = core.profile_identity(owner) if owner else {'username':'站点维护','profileUrl':''}
            except HTTPException:
                identity = {'username':'未知用户','profileUrl':''}
            r.update(username=identity['username'],profileUrl=identity['profileUrl'])
            entity, target = r.pop('entity'),r.pop('target')
            r['url'] = ('/members.html?id='+str(target) if entity=='m' else '/?work='+('w' if entity=='w' else '')+str(target)) if entity else ''
            items.append(r)
        return {'items':items,'total':total,'page':page,'pageSize':20,'canManage':manage,'timezone':'Asia/Shanghai'}

    @app.get('/rss.xml')
    def rss(request: Request):
        # Reuse the update history's current-publication and legacy signature checks.
        with core.db() as c:
            rows = c.execute('SELECT * FROM ('+union+') ORDER BY ts DESC,type,id DESC LIMIT 50').fetchall()
        feed = Element('rss', {'version':'2.0', 'xmlns:atom':'http://www.w3.org/2005/Atom'})
        channel = SubElement(feed,'channel')
        def text(parent, tag, value):
            # XML 1.0 excludes some controls that plain-text user input may contain.
            value = ''.join(ch for ch in str(value) if ch in '\t\n\r' or '\x20'<=ch<='\ud7ff' or '\ue000'<=ch<='\ufffd' or '\U00010000'<=ch<='\U0010ffff')
            SubElement(parent,tag).text = value
        text(channel,'title','糖心91资源站 · 更新订阅')
        text(channel,'link',core.ORIGIN+'/updates.html')
        text(channel,'description','网站更新与公开资源上传动态')
        text(channel,'language','zh-CN')
        SubElement(channel,'atom:link',{'href':core.ORIGIN+'/rss.xml','rel':'self','type':'application/rss+xml'})
        for r in rows:
            item = SubElement(channel,'item')
            path = '/updates.html' if r['type']=='site' else '/members.html?id='+str(r['target']) if r['entity']=='m' else '/?work='+('w' if r['entity']=='w' else '')+str(r['target'])
            text(item,'title',r['title'])
            text(item,'link',core.ORIGIN+path)
            text(item,'description',escape(r['body'] if r['type']=='site' else '上传了资源：'+r['title']))
            SubElement(item,'guid',{'isPermaLink':'false'}).text = core.ORIGIN+'/rss.xml#'+r['type']+'-'+str(r['id'])
            text(item,'pubDate',format_datetime(datetime.fromtimestamp(r['ts'],timezone.utc),usegmt=True))
            text(item,'category','网站更新' if r['type']=='site' else '资源上传')
        payload = tostring(feed,encoding='utf-8',xml_declaration=True)
        etag = '"'+sha256(payload).hexdigest()+'"'
        headers = {'ETag':etag,'Cache-Control':'no-cache'}
        if any(part.strip().removeprefix('W/') in (etag,'*') for part in request.headers.get('if-none-match','').split(',')):
            return Response(status_code=304,headers=headers)
        return Response(payload,media_type='application/rss+xml; charset=utf-8',headers=headers)

    async def data(request):
        try:
            d = await request.json()
        except ValueError:
            raise HTTPException(400,'请求格式错误') from None
        if not isinstance(d,dict):
            raise HTTPException(400,'请求格式错误')
        for name,limit in (('title',120),('body',4000)):
            if not isinstance(d.get(name),str) or not 1<=len(d[name].strip())<=limit:
                raise HTTPException(400,'标题需1–120字，内容需1–4000字')
            d[name] = d[name].strip()
        d['day'] = validate_day(d.get('day'))
        return d

    @app.post('/api/admin/updates')
    async def create(request: Request):
        u = core.require_admin(request)
        d = await data(request)
        key = d.get('requestId')
        if not isinstance(key,str) or not re.fullmatch('[a-f0-9]{32}',key):
            raise HTTPException(400,'请求标识无效')
        with core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            old = c.execute('SELECT * FROM release_notes WHERE request_key=?',(key,)).fetchone()
            if old:
                if old['author']!=u['id'] or any(old[k]!=d[k] for k in ('day','title','body')):
                    raise HTTPException(409,'请求标识已被使用')
                return {'id':old['id']}
            cur = c.execute('INSERT INTO release_notes(author,day,title,body,request_key,created) VALUES(?,?,?,?,?,?)',(u['id'],d['day'],d['title'],d['body'],key,time.time()))
            core.audit(c,u['id'],'release-create',cur.lastrowid)
            return {'id':cur.lastrowid}

    @app.put('/api/admin/updates/{nid}')
    async def edit(nid: int, request: Request):
        u = core.require_admin(request)
        d = await data(request)
        if type(d.get('version'))!=int or not 0<nid<2**53:
            raise HTTPException(400,'版本或编号无效')
        with core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            n = c.execute('UPDATE release_notes SET day=?,title=?,body=?,version=version+1,edited=? WHERE id=? AND version=?',(d['day'],d['title'],d['body'],time.time(),nid,d['version'])).rowcount
            if not n:
                raise HTTPException(409,'日志已修改或删除，请刷新后重试')
            core.audit(c,u['id'],'release-edit',nid)
        return {'ok':True}

    @app.delete('/api/admin/updates/{nid}')
    def delete(nid: int, request: Request, version: int):
        u = core.require_admin(request)
        if not 0<nid<2**53 or not 0<version<2**53:
            raise HTTPException(400,'版本或编号无效')
        with core.db() as c:
            n = c.execute('DELETE FROM release_notes WHERE id=? AND version=?',(nid,version)).rowcount
            if not n:
                raise HTTPException(409,'日志已修改或删除，请刷新后重试')
            core.audit(c,u['id'],'release-delete',nid)
        return {'ok':True}

    @app.get('/updates.html')
    def page():
        return FileResponse(core.ROOT/'updates.html')
