"""Owner-only account editing and explicit public profile allowlists."""
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
from io import BytesIO

from fastapi import HTTPException, Request
from fastapi.responses import FileResponse
from PIL import Image, ImageOps, UnidentifiedImageError


def image_bytes(raw, size=320):
    try:
        with Image.open(BytesIO(raw)) as im:
            if im.width * im.height > 40_000_000:
                raise ValueError()
            im = ImageOps.exif_transpose(im)
            im.thumbnail((size, size))
            out = BytesIO()
            im.convert('RGB').save(out, 'WEBP', quality=65)
            return out.getvalue()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(400, '图片无效或尺寸过大') from None


def install(app, core):
    avatars = core.DATA / 'avatars'
    avatars.mkdir(exist_ok=True, mode=0o700)
    with core.db() as c:
        c.execute("CREATE TABLE IF NOT EXISTS profiles(user_id INTEGER PRIMARY KEY, bio TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', student TEXT NOT NULL DEFAULT '', visibility TEXT NOT NULL DEFAULT '[]', custom TEXT NOT NULL DEFAULT '[]', avatar TEXT NOT NULL DEFAULT '')")

    def profile(uid, private=False):
        with core.db() as c:
            u = c.execute('SELECT id,username FROM users WHERE id=?', (uid,)).fetchone()
            p = c.execute('SELECT * FROM profiles WHERE user_id=?', (uid,)).fetchone()
        if not u:
            raise HTTPException(404, '用户不存在')
        p = dict(p) if p else dict(bio='', phone='', email='', student='', visibility='[]', custom='[]', avatar='')
        visible = json.loads(p['visibility'])
        out = dict(u, bio=p['bio'], avatarUrl=f"/api/avatars/{uid}/{p['avatar']}" if p['avatar'] else '')
        for key in ('phone', 'email', 'student'):
            if private or key in visible:
                out[key] = p[key]
        out['custom'] = [x for x in json.loads(p['custom']) if private or x.get('public') is True]
        if private:
            out['visibility'] = visible
        return out

    def identity(uid):
        p = profile(uid) if uid else None
        return {'username': p['username'], 'profileUrl': '/profile.html?id=' + str(uid), 'avatarUrl': p['avatarUrl']} if p else {}
    core.profile_identity = identity

    @app.get('/api/profile')
    def own(request: Request):
        return profile(core.require_user(request)['id'], True)

    @app.get('/api/users/{uid}')
    def public(uid: int):
        p = profile(uid)
        with core.db() as c:
            resources = [core.public_resource(r) for r in c.execute("SELECT * FROM resources WHERE owner=? AND parent_kind='' AND deleted_at=0 ORDER BY created DESC", (uid,))]
            resources += [r for r in core.content_list(c) if r['owner'] == uid]
            resources += [r for r in core.member_list(c) if r['owner'] == uid]
        return {'profile': p, 'resources': sorted(resources, key=lambda r: r['createdAt'], reverse=True)}

    @app.put('/api/profile')
    async def update(request: Request):
        u = core.require_user(request)
        d = await request.json()
        if not isinstance(d, dict):
            raise HTTPException(400, '资料格式错误')
        vals = {}
        for key, limit in [('username',80),('bio',500),('phone',40),('email',254),('student',80)]:
            v = d.get(key, '')
            if not isinstance(v,str) or len(v) > limit:
                raise HTTPException(400, '字段过长或格式错误：' + key)
            vals[key] = v.strip()
        if not re.fullmatch(r'[A-Za-z0-9_\-\u4e00-\u9fff]+', vals['username']):
            raise HTTPException(400, '用户名只能包含汉字、字母、数字、下划线或短横线')
        vis, custom = d.get('visibility', []), d.get('custom', [])
        if not isinstance(vis,list) or any(x not in ('phone','email','student') for x in vis):
            raise HTTPException(400, '公开范围无效')
        if not isinstance(custom,list) or len(custom)>16:
            raise HTTPException(400, '自定义资料最多16项')
        cleaned = []
        for x in custom:
            if not isinstance(x,dict) or any(not isinstance(x.get(k),str) for k in ('label','value')) or not x['label'].strip() or len(x['label'])>40 or len(x['value'])>500 or not isinstance(x.get('public',False),bool):
                raise HTTPException(400, '自定义资料格式错误')
            cleaned.append(dict(label=x['label'].strip(), value=x['value'].strip(), public=x.get('public',False)))
        try:
            with core.db() as c:
                c.execute('UPDATE users SET username=? WHERE id=?', (vals.pop('username'),u['id']))
                c.execute('INSERT OR IGNORE INTO profiles(user_id) VALUES(?)', (u['id'],))
                c.execute('UPDATE profiles SET bio=?,phone=?,email=?,student=?,visibility=?,custom=? WHERE user_id=?', (*vals.values(),json.dumps(vis),json.dumps(cleaned,ensure_ascii=False),u['id']))
        except sqlite3.IntegrityError:
            raise HTTPException(409, '用户名已被使用') from None
        return profile(u['id'], True)

    @app.post('/api/profile/password')
    async def password(request: Request):
        u = core.require_user(request)
        core.rate(request, 'password', 10)
        d = await request.json()
        if not isinstance(d,dict) or any(not isinstance(d.get(k),str) or not d[k] or len(d[k])>4096 for k in ('current','password','confirm')):
            raise HTTPException(400, '请填写当前密码和新密码')
        if d['password'] != d['confirm']:
            raise HTTPException(400, '两次新密码不一致')
        with core.db() as c:
            row = c.execute('SELECT salt,password_hash FROM users WHERE id=?', (u['id'],)).fetchone()
        if not hmac.compare_digest(core.password_hash(d['current'],row['salt']),row['password_hash']):
            raise HTTPException(400, '当前密码错误')
        salt = secrets.token_hex(16)
        hashed = core.password_hash(d['password'],salt)
        with core.db() as c:
            changed = c.execute('UPDATE users SET salt=?,password_hash=? WHERE id=? AND password_hash=?', (salt,hashed,u['id'],row['password_hash'])).rowcount
            if not changed:
                raise HTTPException(409, '密码已改变，请重新登录')
            c.execute('DELETE FROM sessions WHERE user_id=?', (u['id'],))
        return core.session_response(u)

    @app.post('/api/profile/avatar')
    async def avatar(request: Request):
        u = core.require_user(request)
        core.rate(request, 'avatar', 30)
        data = image_bytes(await request.body(), 256)
        name = hashlib.sha256(data).hexdigest() + '.webp'
        temp = avatars / (secrets.token_hex(16)+'.tmp')
        temp.write_bytes(data)
        os.replace(temp, avatars / name)
        with core.db() as c:
            c.execute('INSERT OR IGNORE INTO profiles(user_id) VALUES(?)', (u['id'],))
            c.execute('UPDATE profiles SET avatar=? WHERE user_id=?', (name,u['id']))
        return profile(u['id'], True)

    @app.get('/api/avatars/{uid}/{name}')
    def get_avatar(uid: int, name: str):
        p = profile(uid)
        if not p['avatarUrl'].endswith('/'+name) or not re.fullmatch(r'[0-9a-f]{64}\.webp',name):
            raise HTTPException(404, '头像不存在')
        return FileResponse(avatars/name, media_type='image/webp', headers={'Cache-Control':'public, max-age=86400'})

    @app.put('/api/resources/{rid}')
    async def legacy_edit(rid: int, request: Request):
        u = core.require_user(request)
        d = await request.json()
        if not isinstance(d,dict):
            raise HTTPException(400, '格式错误')
        vals = []
        for key, limit in [('title',120),('category',50),('desc',500)]:
            val = d.get(key,'')
            if not isinstance(val,str) or len(val)>limit or (key=='title' and not val.strip()):
                raise HTTPException(400, '标题不能为空，字段不能过长')
            vals.append(val.strip())
        with core.db() as c:
            n = c.execute("UPDATE resources SET title=?,category=?,desc=? WHERE id=? AND owner=? AND parent_kind='' AND deleted_at=0", (*vals,rid,u['id'])).rowcount
            if not n:
                raise HTTPException(404, '资源不存在或无权编辑')
        return {'ok':True}

    @app.get('/profile.html')
    def page():
        return FileResponse(core.ROOT/'profile.html')
