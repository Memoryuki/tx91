"""Public counters/search vocabulary and administrator account tools."""
import re
import secrets
import sqlite3
import time
from fastapi import HTTPException, Request


def install(app, core):
    with core.db() as c:
        for table, name, definition in [('users','disabled','INTEGER NOT NULL DEFAULT 0'),('resources','views','INTEGER NOT NULL DEFAULT 0'),('contents','views','INTEGER NOT NULL DEFAULT 0')]:
            if name not in {r['name'] for r in c.execute('PRAGMA table_info('+table+')')}:
                c.execute('ALTER TABLE '+table+' ADD COLUMN '+name+' '+definition)
        c.execute('CREATE TABLE IF NOT EXISTS view_receipts(event TEXT PRIMARY KEY,target TEXT NOT NULL,created REAL NOT NULL)')
        c.execute('CREATE INDEX IF NOT EXISTS view_receipt_date ON view_receipts(created)')

    def public(c, key):
        if not re.fullmatch(r'[rwm][1-9]\d{0,14}',key):
            raise HTTPException(404,'资源不存在')
        ident=int(key[1:]);table='resources' if key[0]=='r' else 'contents'
        r=c.execute('SELECT * FROM '+table+' WHERE id=?',(ident,)).fetchone()
        if not r or r['deleted_at'] or (table=='resources' and r['parent_kind']) or (table=='contents' and (r['status']!='published' or r['domain']!=('work' if key[0]=='w' else 'member'))):
            raise HTTPException(404,'资源不存在')
        return table,r

    @app.post('/api/views/{key}')
    async def view(key: str, request: Request):
        try:
            d=await request.json();event=d.get('event')
        except (ValueError,AttributeError):
            raise HTTPException(400,'请求无效') from None
        if not isinstance(event,str) or not re.fullmatch('[a-f0-9]{32}',event):
            raise HTTPException(400,'请求无效')
        core.rate(request,'view',180,60)
        with core.db() as c:
            c.execute('BEGIN IMMEDIATE');table,r=public(c,key)
            signature=key+(':'+r['filename'] if key[0]=='r' else '')
            c.execute('DELETE FROM view_receipts WHERE created<?',(time.time()-86400,))
            inserted=c.execute('INSERT OR IGNORE INTO view_receipts VALUES(?,?,?)',(event,signature,time.time())).rowcount
            if inserted:c.execute('UPDATE '+table+' SET views=views+1 WHERE id=?',(r['id'],))
            return {'views':c.execute('SELECT views FROM '+table+' WHERE id=?',(r['id'],)).fetchone()[0]}

    @app.get('/api/hot-titles')
    def hot_titles():
        with core.db() as c:
            return {'titles':[r[0] for r in c.execute("SELECT title FROM resources WHERE parent_kind='' AND deleted_at=0 UNION ALL SELECT title FROM contents WHERE domain='work' AND status='published' AND deleted_at=0 LIMIT 5000")]}

    @app.get('/api/admin/accounts')
    def accounts(request: Request, page: int=1, q: str=''):
        core.require_admin(request)
        if not 1<=page<=1000000:raise HTTPException(400,'页码无效')
        with core.db() as c:
            total=c.execute('SELECT count(*) FROM users WHERE instr(lower(username),lower(?))>0',(q[:80],)).fetchone()[0]
            rows=c.execute("SELECT u.id,u.username,u.created,u.disabled,EXISTS(SELECT 1 FROM administrators a WHERE a.user_id=u.id) admin,(SELECT count(*) FROM resources r WHERE r.owner=u.id AND r.deleted_at=0) files FROM users u WHERE instr(lower(username),lower(?))>0 ORDER BY u.id LIMIT 20 OFFSET ?",(q[:80],(page-1)*20)).fetchall()
        return {'items':[dict(r) for r in rows],'total':total,'page':page,'pageSize':20}

    @app.patch('/api/admin/accounts/{uid}')
    async def account(uid: int, request: Request):
        actor=core.require_admin(request)
        try:d=await request.json()
        except ValueError:raise HTTPException(400,'请求无效') from None
        if not isinstance(d,dict) or not 0<uid<2**53:raise HTTPException(400,'请求无效')
        with core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            r=c.execute('SELECT * FROM users WHERE id=?',(uid,)).fetchone()
            if not r:raise HTTPException(404,'账号不存在')
            changes=[];args=[];revoke=False
            if 'username' in d:
                name=d['username']
                if not isinstance(name,str) or not re.fullmatch(r'[A-Za-z0-9_\-\u4e00-\u9fff]{1,80}',name):raise HTTPException(400,'用户名格式不正确')
                changes.append('username=?');args.append(name)
            if 'disabled' in d:
                if type(d['disabled'])!=bool:raise HTTPException(400,'状态无效')
                if d['disabled'] and uid==actor['id']:raise HTTPException(409,'不能停用自己的账号')
                if d['disabled'] and c.execute('SELECT 1 FROM administrators WHERE user_id=?',(uid,)).fetchone():raise HTTPException(409,'不能停用管理员账号')
                changes.append('disabled=?');args.append(int(d['disabled']));revoke=int(d['disabled'])!=r['disabled']
            if 'password' in d:
                password=d['password']
                if not isinstance(password,str) or not 1<=len(password)<=4096:raise HTTPException(400,'请输入有效的新密码')
                salt=secrets.token_hex(16);changes+=['salt=?','password_hash=?'];args+=[salt,core.password_hash(password,salt)];revoke=True
            if not changes:raise HTTPException(400,'没有需要保存的修改')
            try:c.execute('UPDATE users SET '+','.join(changes)+' WHERE id=?',(*args,uid))
            except sqlite3.IntegrityError:raise HTTPException(409,'用户名已被使用') from None
            if revoke:c.execute('DELETE FROM sessions WHERE user_id=?',(uid,))
            core.audit(c,actor['id'],'account-update',uid)
        return {'ok':True}

    @app.get('/api/admin/charts')
    def charts(request: Request):
        core.require_admin(request)
        with core.db() as c:
            types=[dict(r) for r in c.execute("SELECT CASE WHEN media_type LIKE 'image/%' THEN '图片' WHEN media_type LIKE 'video/%' THEN '视频' ELSE '其他文件' END label,count(*) count,coalesce(sum(size),0) bytes FROM resources WHERE deleted_at=0 GROUP BY label")]
            uploads=[dict(r) for r in c.execute("SELECT date(created,'unixepoch','+8 hours') day,count(*) count FROM resources WHERE created>=? GROUP BY day ORDER BY day",(time.time()-7*86400,))]
            members=[dict(r) for r in c.execute('SELECT u.username label,count(r.id) count FROM users u LEFT JOIN resources r ON r.owner=u.id AND r.deleted_at=0 GROUP BY u.id ORDER BY count DESC LIMIT 8')]
            views=c.execute("SELECT coalesce(sum(views),0) FROM resources WHERE parent_kind='' AND deleted_at=0").fetchone()[0]+c.execute("SELECT coalesce(sum(views),0) FROM contents WHERE deleted_at=0").fetchone()[0]
        return {'types':types,'uploads':uploads,'members':members,'views':views}
