"""Authenticated, durable upload sessions; FileBrowser owns new file writes.

One Uvicorn worker is required: fixed-size per-upload locks serialize disk/DB
transitions. Quota reservations themselves are serialized in SQLite.
"""
import asyncio
import hashlib
import os
import re
import secrets
import shutil
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

from fastapi import HTTPException, Request
from starlette.concurrency import run_in_threadpool

CHUNK_BYTES = 8 * 1024 * 1024
# Maximum exact integer shared by JSON/JavaScript; not an account/storage quota.
MAX_FILE_BYTES = 2**53 - 1
ACTIVE = "('uploading','finalizing','cleanup')"
EXPIRE_SECONDS = 86400
MEDIA_EXTENSIONS = {'.jpg','.jpeg','.png','.gif','.webp','.mp4','.webm','.mkv','.mov','.mp3','.wav','.flac','.ogg','.m4a'}


def install(app, core):
    locks = [threading.RLock() for _ in range(128)]
    receivers = asyncio.Semaphore(4)
    store = core.FB

    with core.db() as conn:
        columns = {row['name'] for row in conn.execute('PRAGMA table_info(resources)')}
        if 'storage' not in columns:
            conn.execute("ALTER TABLE resources ADD COLUMN storage TEXT NOT NULL DEFAULT 'legacy'")
        conn.executescript('''
        CREATE TABLE IF NOT EXISTS uploads(
            id TEXT PRIMARY KEY, owner INTEGER NOT NULL, filename TEXT NOT NULL,
            orig_name TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL,
            desc TEXT NOT NULL, hd TEXT NOT NULL, dur TEXT NOT NULL, badge TEXT NOT NULL,
            size INTEGER NOT NULL, received INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'uploading', last_offset INTEGER NOT NULL DEFAULT -1,
            last_length INTEGER NOT NULL DEFAULT 0, last_sha TEXT NOT NULL DEFAULT '',
            resource_id INTEGER, error TEXT NOT NULL DEFAULT '', created REAL NOT NULL,
            updated REAL NOT NULL);
        CREATE INDEX IF NOT EXISTS upload_owner ON uploads(owner,status);
        ''')

    def lock(uid):
        return locks[int(hashlib.sha256(uid.encode()).hexdigest()[:8], 16) % len(locks)]

    def get(uid, owner=None):
        with core.db() as conn:
            row = conn.execute('SELECT * FROM uploads WHERE id=?', (uid,)).fetchone()
        if row is None:
            raise HTTPException(404, '上传任务不存在或已过期')
        if owner is not None and row['owner'] != owner:
            raise HTTPException(404, '上传任务不存在或已过期')
        return row

    def view(row):
        result = {'id': row['id'], 'received': row['received'], 'size': row['size'],
                  'status': row['status'], 'chunkSize': CHUNK_BYTES, 'title': row['title'],
                  'error': row['error'], 'expiresIn': EXPIRE_SECONDS}
        if row['resource_id'] is not None:
            result.update({'ok': True, 'resourceId': row['resource_id'],
                           'sizeText': f"{row['size']/1024/1024:.2f} MB"})
        return result

    def check_enabled():
        if not store.enabled or not store.files.is_dir():
            raise HTTPException(503, '分片上传暂不可用')

    def clean(row, message=''):
        # Failed deletes keep the reservation, so abandoned disk bytes cannot bypass quotas.
        with core.db() as conn:
            conn.execute("UPDATE uploads SET status='cleanup',error=? WHERE id=?", (message, row['id']))
        store.discard(row['filename'])
        with core.db() as conn:
            conn.execute('UPDATE uploads SET status=?,updated=? WHERE id=?',
                         ('error' if message else 'cancelled', time.time(), row['id']))

    def finalize(row):
        uid = row['id']
        with lock(uid):
            row = get(uid)
            if row['status'] != 'finalizing':
                return
            try:
                path = store.path(row['filename'])
                if path.is_symlink() or not path.is_file() or path.stat().st_size != row['size']:
                    raise ValueError('原片保存不完整，请重新上传')
                digest = hashlib.sha256()
                with path.open('rb') as source:
                    header = source.read(512)
                    digest.update(header)
                    while chunk := source.read(1024 * 1024):
                        digest.update(chunk)
                media_type = core.detect_media(Path(row['orig_name']).suffix.lower(), header)
                if Path(row['orig_name']).suffix.lower() in MEDIA_EXTENSIONS and not media_type:
                    raise ValueError('文件内容与媒体格式不符')
                with core.db() as conn:
                    conn.execute('BEGIN IMMEDIATE')
                    current = conn.execute('SELECT status FROM uploads WHERE id=?', (uid,)).fetchone()
                    if not current or current['status'] != 'finalizing':
                        return
                    typ, cid = core.content_finalize_target(conn, row, media_type)
                    cur = conn.execute('''INSERT INTO resources(owner,title,category,desc,size,date,hd,dur,badge,emoji,
                        filename,orig_name,sha256,media_type,created,storage,parent_kind,parent_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                        (row['owner'],row['title'],row['category'],row['desc'],row['size'],datetime.now().strftime('%Y-%m-%d'),
                         row['hd'],row['dur'],row['badge'],'🎬' if media_type.startswith('video/') else '📁',
                         row['filename'],row['orig_name'],digest.hexdigest(),media_type,time.time(),'filebrowser',typ,cid))
                    conn.execute("UPDATE uploads SET status='completed',resource_id=?,updated=? WHERE id=?",
                                 (cur.lastrowid, time.time(), uid))
            except (ValueError, OSError) as exc:
                message = str(exc) if isinstance(exc, ValueError) else '原片读取失败，请重新上传'
                clean(row, message)

    def maintenance():
        now = time.time()
        with core.db() as conn:
            rows = conn.execute("SELECT * FROM uploads WHERE status='finalizing' OR status='cleanup' "
                                "OR (status='uploading' AND updated<?) ORDER BY updated LIMIT 16",
                                (now - EXPIRE_SECONDS,)).fetchall()
        for row in rows:
            try:
                with lock(row['id']):
                    current = get(row['id'])
                    if current['status'] == 'finalizing':
                        finalize(current)
                    elif current['status'] == 'cleanup' or (current['status'] == 'uploading' and current['updated'] < now-EXPIRE_SECONDS):
                        clean(current, current['error'])
            except (HTTPException, OSError, ValueError):
                # Retry next cycle; no credentials or raw upstream errors in logs.
                continue
        with core.db() as conn:
            conn.execute("DELETE FROM uploads WHERE status IN ('completed','cancelled','error') AND updated<?", (now-7*86400,))
        core.content_maintenance()

    async def maintain_loop(stop):
        while not stop.is_set():
            try:
                await run_in_threadpool(maintenance)
            except sqlite_error:
                pass
            try:
                await asyncio.wait_for(stop.wait(), timeout=2)
            except asyncio.TimeoutError:
                pass

    # Recovery is periodic rather than tied to a user's HTTP request; finalization
    # survives browser disconnection and service restart without a long CF request.
    import sqlite3
    sqlite_error = sqlite3.Error

    previous_lifespan = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(application):
        async with previous_lifespan(application) as state:
            stop = asyncio.Event()
            worker = asyncio.create_task(maintain_loop(stop)) if store.enabled else None
            try:
                yield state
            finally:
                stop.set()
                if worker is not None:
                    await worker

    app.router.lifespan_context = lifespan

    @app.post('/api/uploads')
    async def begin(request: Request):
        check_enabled()
        owner = core.require_user(request)['id']
        try:
            data = await request.json()
            if not isinstance(data, dict):
                raise ValueError()
            size = data.get('size')
            original = data.get('name')
            title = data.get('title')
            uid = data.get('requestId') or secrets.token_hex(16)
            if not isinstance(uid, str) or not re.fullmatch('[a-f0-9]{32}', uid):
                raise ValueError()
            if not isinstance(size, int) or isinstance(size, bool) or size <= 0:
                raise ValueError()
            if not isinstance(original, str) or not original or not isinstance(title, str) or not title.strip():
                raise ValueError()
        except (ValueError, AttributeError):
            raise HTTPException(400, '文件名、标题和大小不能为空') from None
        original = Path(original.replace('\\', '/')).name[:200]
        ext = Path(original).suffix.lower()
        if ext not in core.ALLOWED:
            raise HTTPException(400, '不支持的文件类型')
        if size > MAX_FILE_BYTES:
            raise HTTPException(413, '文件大小无法安全表示')
        fields = {}
        for key, limit in [('title',120),('category',50),('desc',500),('hd',10),('dur',20),('badge',10)]:
            value = data.get(key, '')
            if not isinstance(value, str):
                raise HTTPException(400, '资源信息格式错误')
            fields[key] = value.strip()[:limit]
        fields['category'] = fields['category'] or '高清无码'
        if fields['badge'] not in ('new','hot','rec','urgent'):
            fields['badge'] = ''
        with lock(uid):
            with core.db() as conn:
                conn.execute('BEGIN IMMEDIATE')
                old = conn.execute('SELECT * FROM uploads WHERE id=?', (uid,)).fetchone()
                if old:
                    if old['owner'] != owner or old['orig_name'] != original or old['size'] != size or any(old[k] != fields[k] for k in fields) or old['target_type'] != data.get('targetType','') or old['target_id'] != data.get('targetId',0):
                        raise HTTPException(409, '上传任务信息不一致')
                    return view(old)
                typ, cid = core.content_upload_target(conn, owner, data, ext)
                active_count = conn.execute(f'SELECT count(*) FROM uploads WHERE owner=? AND status IN {ACTIVE}', (owner,)).fetchone()[0]
                global_count = conn.execute(f'SELECT count(*) FROM uploads WHERE status IN {ACTIVE}').fetchone()[0]
                if active_count >= 2 or global_count >= 16:
                    raise HTTPException(429, '未完成的上传过多，请先继续或取消原任务')
                reserved = conn.execute(f'SELECT coalesce(sum(size),0) FROM uploads WHERE status IN {ACTIVE}').fetchone()[0]
                if shutil.disk_usage(store.files).free < reserved+size+2*1024**3:
                    raise HTTPException(507, '磁盘可用空间不足，请稍后重试')
                now = time.time()
                from backend.storage_paths import upload_name
                filename = upload_name(conn, typ, cid, secrets.token_hex(16)+ext)
                conn.execute('''INSERT INTO uploads(id,owner,filename,orig_name,title,category,desc,hd,dur,badge,size,created,updated,target_type,target_id)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                    (uid,owner,filename,original,fields['title'],fields['category'],fields['desc'],fields['hd'],fields['dur'],fields['badge'],size,now,now,typ,cid))
            return view(get(uid, owner))

    @app.get('/api/uploads/{uid}')
    def status(uid: str, request: Request):
        return view(get(uid, core.require_user(request)['id']))

    def write(uid, owner, offset, content):
        with lock(uid):
            row = get(uid, owner)
            sha = hashlib.sha256(content).hexdigest()
            if row['status'] in ('uploading','finalizing','completed') and offset == row['last_offset'] and len(content) == row['last_length'] and sha == row['last_sha']:
                return view(row)
            if row['status'] != 'uploading':
                raise HTTPException(409, '上传任务已结束或正在入库')
            if offset != row['received']:
                raise HTTPException(409, '分片位置不一致，请读取进度后重试')
            expected = min(CHUNK_BYTES, row['size']-offset)
            if not content or len(content) != expected:
                raise HTTPException(400, '分片大小与任务不符')
            if offset == 0:
                ext = Path(row['orig_name']).suffix.lower()
                if ext in MEDIA_EXTENSIONS and not core.detect_media(ext, content[:512]):
                    clean(row, '文件内容与媒体格式不符')
                    raise HTTPException(400, '文件内容与媒体格式不符')
            store.write(row['filename'], offset, row['size'], content)
            with core.db() as conn:
                conn.execute('UPDATE uploads SET received=?,last_offset=?,last_length=?,last_sha=?,updated=? WHERE id=?',
                             (offset+len(content),offset,len(content),sha,time.time(),uid))
            return view(get(uid, owner))

    @app.put('/api/uploads/{uid}/chunk')
    async def chunk(uid: str, request: Request):
        check_enabled()
        owner = core.require_user(request)['id']
        row = get(uid, owner)  # Reject another owner's request BEFORE consuming its body.
        if row['status'] not in ('uploading','finalizing','completed'):
            raise HTTPException(409, '上传任务已取消或结束')
        offset_text = request.headers.get('x-upload-offset', '')
        if not re.fullmatch('[0-9]{1,12}', offset_text):
            raise HTTPException(400, '分片位置无效')
        if receivers.locked():
            raise HTTPException(429, '同时上传较多，请稍后继续')
        # Bound memory even if one account sends many simultaneous duplicate chunks.
        async with receivers:
            content = await request.body()  # Middleware imposes the 8 MiB streaming boundary.
            return await run_in_threadpool(write, uid, owner, int(offset_text), content)

    @app.post('/api/uploads/{uid}/complete')
    def complete(uid: str, request: Request):
        owner = core.require_user(request)['id']
        with lock(uid):
            row = get(uid, owner)
            if row['status'] == 'completed' or row['status'] == 'finalizing':
                return view(row)
            if row['status'] != 'uploading' or row['received'] != row['size']:
                raise HTTPException(409, '原片尚未完整上传')
            with core.db() as conn:
                conn.execute("UPDATE uploads SET status='finalizing',updated=? WHERE id=?", (time.time(),uid))
            return view(get(uid, owner))

    @app.delete('/api/uploads/{uid}')
    def cancel(uid: str, request: Request):
        owner = core.require_user(request)['id']
        with lock(uid):
            row = get(uid, owner)
            if row['status'] == 'completed':
                raise HTTPException(409, '资源已经入库，请在我的上传记录中删除')
            if row['status'] not in ('cancelled','error'):
                clean(row)
            return view(get(uid, owner))

    # Expose maintenance only to local tests/admin code, not as a public endpoint.
    app.state.upload_maintenance = maintenance
