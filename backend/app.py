"""TX91 same-origin application. Production entry: uvicorn backend.app:app."""
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import sqlite3
import sys
import time
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from starlette.staticfiles import StaticFiles
from backend.storage_paths import safe_file, upload_name

from backend.content import install as install_content
from backend.filebrowser import FileBrowser
from backend.large_upload import ACTIVE, CHUNK_BYTES, MAX_FILE_BYTES, install

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get('TX91_DATA_DIR', str(ROOT / 'backend' / 'data')))
DATA.mkdir(parents=True, exist_ok=True, mode=0o700)
FILES = DATA / 'files'
FILES.mkdir(exist_ok=True, mode=0o700)
DB = DATA / 'data.db'
FB = FileBrowser(os.environ.get('TX91_FILEBROWSER_SECRET_PATH', ''),
                 os.environ.get('TX91_FILEBROWSER_FILES', str(DATA / 'fb-files')))
MAX_MB = int(os.environ.get('MAX_UPLOAD_MB', '95'))
SECURE = os.environ.get('TX91_SECURE_COOKIE', '1') == '1'
ORIGIN = os.environ.get('TX91_ORIGIN', 'https://tx91.memoryuki.cn').rstrip('/')
COOKIE = 'tx91_session'
TTL = 7 * 86400
ALLOWED = set('.zip .rar .7z .tar .gz .bz2 .xz .pdf .doc .docx .xls .xlsx .ppt .pptx .txt .md .csv .json .sql .ipynb .png .jpg .jpeg .gif .webp .svg .mp4 .webm .mkv .mov .mp3 .ogg .flac .wav .m4a .py .js .java .c .cpp .sh .bat .exe .msi .iso .apk'.split())

@contextmanager
def db():
    conn = sqlite3.connect(DB, timeout=30)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    finally:
        conn.close()

with db() as c:
    c.execute('PRAGMA journal_mode=WAL')
    c.executescript('''
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, salt TEXT NOT NULL, password_hash TEXT NOT NULL, created REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts(ip TEXT NOT NULL, kind TEXT NOT NULL, ts REAL NOT NULL);
    CREATE INDEX IF NOT EXISTS attempts_lookup ON attempts(ip,kind,ts);
    CREATE TABLE IF NOT EXISTS resources(id INTEGER PRIMARY KEY, owner INTEGER NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL, desc TEXT NOT NULL, size INTEGER NOT NULL, date TEXT NOT NULL, downloads INTEGER NOT NULL DEFAULT 0, stars INTEGER NOT NULL DEFAULT 5, hd TEXT NOT NULL, dur TEXT NOT NULL, badge TEXT NOT NULL, emoji TEXT NOT NULL, filename TEXT NOT NULL, orig_name TEXT NOT NULL, sha256 TEXT NOT NULL, media_type TEXT NOT NULL, created REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS visits(ts REAL NOT NULL, ip TEXT NOT NULL);
    ''')
os.chmod(DB, 0o600)

app = FastAPI(title='TX91', docs_url=None, redoc_url=None, openapi_url=None)

def ip(request):
    # Only the loopback tunnel connector is trusted to assert Cloudflare's IP.
    remote = request.client.host if request.client else 'unknown'
    return request.headers.get('cf-connecting-ip', remote) if remote in ('127.0.0.1', '::1') else remote

def user(request):
    token = request.cookies.get(COOKIE, '')
    if not token or len(token) > 200:
        return None
    with db() as c:
        row = c.execute('SELECT u.id,u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>? AND u.disabled=0', (hashlib.sha256(token.encode()).hexdigest(), time.time())).fetchone()
    return dict(row) if row else None

def require_user(request):
    u = user(request)
    if not u:
        raise HTTPException(401, '请先登录')
    return u

def rate(request, kind, limit, window=600):
    now = time.time()
    with db() as c:
        c.execute('DELETE FROM attempts WHERE ts<?', (now - 86400,))
        n = c.execute('SELECT count(*) FROM attempts WHERE ip=? AND kind=? AND ts>?', (ip(request), kind, now-window)).fetchone()[0]
        if n >= limit:
            raise HTTPException(429, '操作过于频繁，请稍后重试')
        c.execute('INSERT INTO attempts VALUES(?,?,?)', (ip(request), kind, now))

def password_hash(password, salt):
    return hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()

def session_response(u):
    token = secrets.token_urlsafe(32)
    with db() as c:
        c.execute('DELETE FROM sessions WHERE expires<?', (time.time(),))
        c.execute('INSERT INTO sessions VALUES(?,?,?)', (hashlib.sha256(token.encode()).hexdigest(), u['id'], time.time()+TTL))
    response = JSONResponse({'user': u})
    response.set_cookie(COOKIE, token, max_age=TTL, secure=SECURE, httponly=True, samesite='lax', path='/')
    return response

class TooLarge(Exception):
    pass

class BoundaryMiddleware:
    """Bound request bodies BEFORE multipart parsing; reject unauthenticated uploads early."""
    def __init__(self, app):
        self.app = app
    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        request = Request(scope)
        path, method = scope['path'], scope['method']
        async def secure_send(message):
            if message['type'] == 'http.response.start':
                headers = list(message.get('headers', []))
                headers += [(b'x-content-type-options', b'nosniff'), (b'referrer-policy', b'same-origin'), (b'x-frame-options', b'DENY')]
                if path.startswith('/api/'):
                    if not any(k.lower() == b'cache-control' for k, _ in headers):
                        headers += [(b'cache-control', b'no-store')]
                elif not path.startswith('/assets/'):
                    headers += [(b'cache-control', b'no-cache')]
                message['headers'] = headers
            await send(message)
        try:
            if method in ('POST', 'DELETE', 'PUT', 'PATCH'):
                origin = request.headers.get('origin')
                if origin and origin != ORIGIN:
                    raise HTTPException(403, '跨站请求已拒绝')
                if request.headers.get('sec-fetch-site') == 'cross-site':
                    raise HTTPException(403, '跨站请求已拒绝')
            if (path == '/api/upload' and method == 'POST') or path.startswith('/api/uploads'):
                require_user(request)
            limit = (MAX_MB * 1024 * 1024 + 65536) if path == '/api/upload' else 16384
            if path.startswith(('/api/works', '/api/members')) and method in ('POST', 'PUT', 'PATCH', 'DELETE'):
                require_user(request)
                limit = 131072
            if path.startswith('/api/admin/updates') and method in ('POST','PUT'):
                require_admin(request)
                limit = 32768
            if path.startswith('/api/admin/resources/') and method=='PATCH':
                require_admin(request)
                limit=131072
            if path == '/api/profile/avatar' or (path.startswith('/api/resources/') and path.endswith('/cover')):
                require_user(request)
                limit = 2 * 1024 * 1024
            if path.startswith('/api/uploads/') and path.endswith('/chunk') and method == 'PUT':
                limit = CHUNK_BYTES
            length = request.headers.get('content-length')
            if length and (not length.isdigit() or int(length) > limit):
                raise HTTPException(413, '请求超过大小限制')
            size = 0
            async def bounded():
                nonlocal size
                message = await receive()
                size += len(message.get('body', b''))
                if size > limit:
                    raise TooLarge()
                return message
            await self.app(scope, bounded, secure_send)
        except (HTTPException, TooLarge) as exc:
            status = exc.status_code if isinstance(exc, HTTPException) else 413
            detail = exc.detail if isinstance(exc, HTTPException) else '请求超过大小限制'
            await JSONResponse({'detail': detail}, status_code=status)(scope, receive, secure_send)

app.add_middleware(BoundaryMiddleware)

@app.post('/api/auth/register')
async def register(request: Request):
    rate(request, 'register', 5, 3600)
    try:
        data = await request.json()
        username, password = data.get('username', ''), data.get('password', '')
    except (ValueError, AttributeError):
        raise HTTPException(400, '请求格式错误')
    if not isinstance(username, str) or not re.fullmatch(r'[A-Za-z0-9_\-\u4e00-\u9fff]+', username):
        raise HTTPException(400, '用户名不能为空，且只能包含汉字、字母、数字、下划线或短横线')
    if not isinstance(password, str) or not password:
        raise HTTPException(400, '密码不能为空')
    salt = secrets.token_hex(16)
    hashed = password_hash(password, salt)
    try:
        with db() as c:
            cur = c.execute('INSERT INTO users(username,salt,password_hash,created) VALUES(?,?,?,?)', (username, salt, hashed, time.time()))
            uid = cur.lastrowid
    except sqlite3.IntegrityError:
        raise HTTPException(409, '用户名已被使用')
    invalidate(request)
    return session_response({'id': uid, 'username': username})

@app.post('/api/auth/login')
async def login(request: Request):
    rate(request, 'login', 15)
    try:
        data = await request.json()
        username, password = data.get('username', ''), data.get('password', '')
    except (ValueError, AttributeError):
        raise HTTPException(400, '请求格式错误')
    if not isinstance(username, str) or not isinstance(password, str) or not username or not password:
        raise HTTPException(400, '账号和密码不能为空')
    with db() as c:
        row = c.execute('SELECT * FROM users WHERE username=?', (username,)).fetchone()
    hashed = password_hash(password, row['salt'] if row else '00'*16)
    if not row or not hmac.compare_digest(hashed, row['password_hash']):
        raise HTTPException(401, '用户名或密码错误')
    if row['disabled']:
        raise HTTPException(403, '账号已停用，请联系管理员')
    # Rotate any previous browser session rather than leaving it valid.
    invalidate(request)
    return session_response({'id': row['id'], 'username': row['username']})

@app.get('/api/auth/me')
def me(request: Request):
    return {'user': user(request)}

def invalidate(request):
    token = request.cookies.get(COOKIE, '')
    with db() as c:
        c.execute('DELETE FROM sessions WHERE token_hash=?', (hashlib.sha256(token.encode()).hexdigest(),))

@app.post('/api/auth/logout')
def logout(request: Request):
    invalidate(request)
    response = JSONResponse({'ok': True})
    response.delete_cookie(COOKIE, secure=SECURE, httponly=True, samesite='lax')
    return response

def public_resource(row):
    r = dict(row)
    r['createdAt'] = r['created']
    for key in ('filename', 'created', 'storage'):
        r.pop(key)
    for key in ('parent_kind', 'parent_id', 'deleted_at', 'purging', 'admin_downloaded_at'):
        r.pop(key, None)
    r['origName'] = r.pop('orig_name')
    r['mediaType'] = r.pop('media_type')
    r['mediaUrl'] = '/api/media/' + str(r['id']) if r['mediaType'] else ''
    r['downloadUrl'] = '/api/download/' + str(r['id'])
    r['color'] = ''
    r['sizeText'] = f"{r['size']/1024/1024:.2f} MB"
    r['thumbnailUrl'] = thumbnail_url(row)
    if r['mediaType'].startswith('video/'):
        r.update(preview_info(row))
    else:
        r['playbackUrl'] = r['mediaUrl']
    try:
        r.update(profile_identity(r['owner']))
    except HTTPException:
        r.update(username='未知用户', profileUrl='', avatarUrl='')
    return r

@app.get('/api/resources')
def resources():
    with db() as c:
        rows = c.execute("SELECT * FROM resources WHERE parent_kind='' AND deleted_at=0 ORDER BY id DESC").fetchall()
        works = content_list(c)
    return sorted([public_resource(row) for row in rows] + works, key=lambda r: r['createdAt'], reverse=True)

def detect_media(ext, header):
    if ext in ('.jpg', '.jpeg') and header.startswith(b'\xff\xd8\xff'): return 'image/jpeg'
    if ext == '.png' and header.startswith(b'\x89PNG\r\n\x1a\n'): return 'image/png'
    if ext == '.gif' and header[:6] in (b'GIF87a', b'GIF89a'): return 'image/gif'
    if ext == '.webp' and header[:4] == b'RIFF' and header[8:12] == b'WEBP': return 'image/webp'
    if ext in ('.mp4', '.mov', '.m4a') and header[4:8] == b'ftyp': return 'audio/mp4' if ext == '.m4a' else 'video/mp4'
    if ext == '.webm' and header[:4] == b'\x1aE\xdf\xa3': return 'video/webm'
    if ext == '.mkv' and header[:4] == b'\x1aE\xdf\xa3': return 'video/x-matroska'
    if ext == '.mp3' and (header[:3] == b'ID3' or (len(header)>1 and header[0]==255 and header[1]&224==224)): return 'audio/mpeg'
    if ext == '.wav' and header[:4] == b'RIFF' and header[8:12] == b'WAVE': return 'audio/wav'
    if ext == '.flac' and header[:4] == b'fLaC': return 'audio/flac'
    if ext == '.ogg' and header[:4] == b'OggS': return 'audio/ogg'
    return ''

@app.post('/api/upload')
async def upload(request: Request):
    u = require_user(request)
    with db() as c:
        reserved = c.execute(f'SELECT coalesce(sum(size),0) FROM uploads WHERE status IN {ACTIVE}').fetchone()[0]
    if shutil.disk_usage(FILES).free < reserved + MAX_MB * 1024**2 + 2 * 1024**3:
        raise HTTPException(507, '磁盘可用空间不足，请稍后重试')
    # Context manager closes ALL spooled files, also on rejected/aborted requests.
    async with request.form(max_files=1, max_fields=12, max_part_size=16384) as form:
        file = form.get('file')
        if not hasattr(file, 'filename'):
            raise HTTPException(400, '请选择文件')
        title = str(form.get('title', '')).strip()[:120]
        if not title:
            raise HTTPException(400, '标题不能为空')
        orig = Path(file.filename.replace('\\', '/')).name[:200]
        ext = Path(orig).suffix.lower()
        if ext not in ALLOWED:
            raise HTTPException(400, '不支持的文件类型')
        dest = FILES / (secrets.token_hex(16) + ext)
        size, sha, header = 0, hashlib.sha256(), b''
        try:
            with dest.open('xb') as output:
                while chunk := await file.read(1024*1024):
                    size += len(chunk)
                    if size > MAX_MB * 1024*1024:
                        raise HTTPException(413, f'文件不能超过{MAX_MB}MB')
                    if not header: header = chunk[:512]
                    output.write(chunk)
                    sha.update(chunk)
                output.flush()
                os.fsync(output.fileno())
            if not size:
                raise HTTPException(400, '不能上传空文件')
            media = detect_media(ext, header)
            if ext in ('.jpg','.jpeg','.png','.gif','.webp','.mp4','.webm','.mkv','.mov','.mp3','.wav','.flac','.ogg','.m4a') and not media:
                raise HTTPException(400, '文件内容与媒体格式不符')
            fields = {key: str(form.get(key, '')).strip()[:limit] for key,limit in [('category',50),('desc',500),('hd',10),('dur',20),('badge',10)]}
            if fields['badge'] not in ('new','hot','rec','urgent'): fields['badge']=''
            with db() as c:
                c.execute('BEGIN IMMEDIATE')
                target_type, target_id = content_upload_target(c, u['id'], dict(form), ext)
                filename = upload_name(c, target_type, target_id, dest.name)
                target = safe_file(FILES, filename)
                if target != dest:
                    target.parent.mkdir(exist_ok=True)
                    os.replace(dest, target)
                    dest = target
                cur = c.execute('INSERT INTO resources(owner,title,category,desc,size,date,hd,dur,badge,emoji,filename,orig_name,sha256,media_type,created,parent_kind,parent_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (u['id'],title,fields['category'] or '高清无码',fields['desc'],size,datetime.now().strftime('%Y-%m-%d'),fields['hd'],fields['dur'],fields['badge'],'🎬' if media.startswith('video/') else '📁',filename,orig,sha.hexdigest(),media,time.time(),target_type,target_id))
                rid = cur.lastrowid
            return {'ok':True,'id':rid,'title':title,'category':fields['category'],'sizeText':f'{size/1024/1024:.2f} MB','url':f'/api/download/{rid}'}
        except BaseException:
            dest.unlink(missing_ok=True)
            raise

def get_resource(rid, allow_missing=False):
    with db() as c:
        row = c.execute('SELECT * FROM resources WHERE id=?', (rid,)).fetchone()
    if not row: raise HTTPException(404, '资源不存在')
    base = FB.files if row['storage'] == 'filebrowser' else FILES
    try:
        path = safe_file(base, row['filename'])
    except ValueError:
        raise HTTPException(410, '资源文件不可访问') from None
    if not allow_missing and not path.is_file(): raise HTTPException(410, '文件已丢失')
    return row, path

@app.api_route('/api/media/{rid}', methods=['GET','HEAD'])
def media(rid: int, request: Request):
    row, path = get_resource(rid)
    content_check_visible(row, request)
    if not row['media_type']: raise HTTPException(415, '此格式仅支持下载')
    return FileResponse(path, media_type=row['media_type'], content_disposition_type='inline', headers={'Content-Security-Policy':"default-src 'none'; sandbox"})

@app.api_route('/api/download/{rid}', methods=['GET','HEAD'])
def download(rid: int, request: Request):
    row, path = get_resource(rid)
    content_check_visible(row, request)
    response = pmv_source_download(row, request)
    if response is not None and response.status_code >= 400:
        return response
    if request.method == 'GET':
        pmv_record_download(row, request)
        if not request.headers.get('range'):
            with db() as c: c.execute('UPDATE resources SET downloads=downloads+1 WHERE id=?', (rid,))
    return response if response is not None else FileResponse(path, filename=row['orig_name'], media_type='application/octet-stream')

@app.delete('/api/resources/{rid}')
def delete(rid: int, request: Request):
    u = require_user(request)
    row, path = get_resource(rid, allow_missing=True)
    if row['owner'] != u['id']: raise HTTPException(403, '只能删除自己的资源')
    if not row['parent_kind']:
        return community_trash('r', rid, request)
    if row['deleted_at']:
        raise HTTPException(409, '资源已在回收站，30天后自动清理')
    with content_asset_lock(row):
        content_check_delete(row)
        content_remove_asset(row)
    return {'ok': True}

@app.get('/api/health')
def health():
    with db() as c: count=c.execute('SELECT count(*) FROM resources').fetchone()[0]
    return {'ok': True, 'resources': count, 'maxUploadMb': None if FB.enabled else MAX_MB,
            'legacyMaxUploadMb': MAX_MB, 'filebrowserUpload': FB.enabled, 'chunkSize': CHUNK_BYTES,
            'userQuotaMb': None, 'siteQuotaMb': None, 'contentFeatures': True}

@app.post('/api/visit')
def visit(request: Request):
    rate(request, 'visit', 60)
    with db() as c:
        c.execute('INSERT INTO visits VALUES(?,?)', (time.time(), hashlib.sha256(ip(request).encode()).hexdigest()))
    return {'ok': True}

@app.get('/api/stats')
def stats():
    midnight = datetime.now().replace(hour=0,minute=0,second=0,microsecond=0).timestamp()
    with db() as c:
        total=c.execute('SELECT count(*) FROM visits').fetchone()[0]
        today=c.execute('SELECT count(*) FROM visits WHERE ts>?',(midnight,)).fetchone()[0]
        online=c.execute('SELECT count(DISTINCT ip) FROM visits WHERE ts>?',(time.time()-300,)).fetchone()[0]
    return {'total':total,'today':today,'online':online}

install(app, sys.modules[__name__])
install_content(app, sys.modules[__name__])
from backend.profiles import install as install_profiles
from backend.thumbnails import install as install_thumbnails
install_profiles(app, sys.modules[__name__])
install_thumbnails(app, sys.modules[__name__])
from backend.playback import install as install_playback
install_playback(app, sys.modules[__name__], worker_enabled=False)
from backend.previews import install as install_previews
install_previews(app, sys.modules[__name__])
from backend.community import install as install_community
install_community(app, sys.modules[__name__])
from backend.experience import install as install_experience
install_experience(app, sys.modules[__name__])
from backend.backups import install as install_backups
install_backups(app, sys.modules[__name__])
from backend.updates import install as install_updates
install_updates(app, sys.modules[__name__])
from backend.pmv import install as install_pmv
install_pmv(app, sys.modules[__name__])

# Never mount the project root: backend, databases, tools and screenshots stay private.
for directory in ('css','js','assets'):
    app.mount('/'+directory, StaticFiles(directory=ROOT/directory), name=directory)

@app.get('/')
@app.get('/index.html')
def index(): return FileResponse(ROOT/'index.html')

@app.get('/upload.html')
def upload_page(): return FileResponse(ROOT/'upload.html')

@app.get('/ad.html')
def ad_page(): return FileResponse(ROOT/'ad.html')

@app.get('/members.html')
def members_page(): return FileResponse(ROOT/'members.html')

@app.get('/login.html')
def login_page(): return FileResponse(ROOT/'login.html')
