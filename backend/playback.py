"""Lossless MP4 fast-start derivatives. Downloads always keep the uploaded bytes."""
import hashlib
import logging
import os
import re
import shutil
import struct
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import imageio_ffmpeg
from fastapi import HTTPException, Request
from fastapi.responses import FileResponse, Response

log = logging.getLogger(__name__)


def fast_start(path):
    """True: moov before mdat; False: moov after mdat; None: not a usable MP4."""
    size = path.stat().st_size
    moov = mdat = None
    with path.open('rb') as f:
        offset = 0
        # Bounded atom walk; never read an entire media payload into memory.
        for _ in range(10000):
            if offset + 8 > size:
                break
            f.seek(offset)
            n, typ = struct.unpack('>I4s', f.read(8))
            header = 8
            if n == 1:
                if offset + 16 > size:
                    break
                n = struct.unpack('>Q', f.read(8))[0]
                header = 16
            elif n == 0:
                n = size - offset
            if n < header or offset + n > size:
                break
            if typ == b'moov':
                moov = offset
            if typ == b'mdat':
                mdat = offset
            if moov is not None and mdat is not None:
                return moov < mdat
            offset += n
    return None


def install(app, core, worker_enabled=True):
    directory = core.DATA / 'playback'
    directory.mkdir(exist_ok=True, mode=0o700)
    stop = threading.Event()
    lock = threading.Lock()
    with core.db() as c:
        c.execute("CREATE TABLE IF NOT EXISTS playback(resource_id INTEGER PRIMARY KEY, signature TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', filename TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0, retry_at REAL NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '')")

    def signature(row):
        return hashlib.sha256((str(row['id']) + '|' + row['filename'] + '|' + row['sha256'] + '|lossless-faststart-v2').encode()).hexdigest()

    def lookup(row):
        with core.db() as c:
            return c.execute('SELECT * FROM playback WHERE resource_id=? AND signature=?', (row['id'], signature(row))).fetchone()

    def playback_url(row):
        if row['media_type'] != 'video/mp4':
            return ''
        p = lookup(row)
        if p and p['status'] == 'ready' and (directory / p['filename']).is_file():
            return f"/api/playback/{row['id']}/{p['filename']}"
        return ''
    core.playback_url = playback_url

    def generate(row):
        sig = signature(row)
        with core.db() as c:
            c.execute("INSERT INTO playback(resource_id,signature) VALUES(?,?) ON CONFLICT(resource_id) DO UPDATE SET signature=excluded.signature,status='pending',filename='',attempts=0,retry_at=0,error='' WHERE signature!=excluded.signature", (row['id'],sig))
        p = lookup(row)
        if p['status'] in ('original','unsupported') or (p['status']=='ready' and (directory/p['filename']).is_file()) or p['attempts']>=3 or p['retry_at']>time.time():
            return
        temporary = directory/(sig+'.tmp.mp4')
        process = None
        try:
            current, original = core.get_resource(row['id'])
            if signature(current) != sig:
                return
            layout = fast_start(original)
            if layout is not False:
                with core.db() as c:
                    c.execute('UPDATE playback SET status=?,error=\'\' WHERE resource_id=? AND signature=?', ('original' if layout else 'unsupported',row['id'],sig))
                return
            with core.db() as c:
                reserved = c.execute(f'SELECT coalesce(sum(size-received),0) FROM uploads WHERE status IN {core.ACTIVE}').fetchone()[0]
            if shutil.disk_usage(directory).free < original.stat().st_size + reserved + 2 * 1024**3 + 1024**2:
                raise ValueError('insufficient free disk for disposable playback copy')
            before = original.stat()
            with tempfile.TemporaryFile() as errors:
                process = subprocess.Popen(['nice','-n','15',imageio_ffmpeg.get_ffmpeg_exe(),'-nostdin','-hide_banner','-loglevel','error','-y','-protocol_whitelist','file,pipe','-i',str(original),'-map','0:v','-map','0:a?','-map','0:s?','-c','copy','-movflags','+faststart',str(temporary)],stdout=subprocess.DEVNULL,stderr=errors)
                deadline = time.monotonic()+300
                while process.poll() is None:
                    if stop.wait(0.2):
                        return
                    if time.monotonic()>deadline:
                        raise ValueError('lossless remux timed out')
                if process.returncode:
                    errors.seek(0,2)
                    end = errors.tell()
                    errors.seek(max(0,end-600))
                    raise ValueError('remux failed: '+errors.read().decode(errors='replace'))
            if fast_start(temporary) is not True:
                raise ValueError('output does not have a front-loaded index')
            current, current_path = core.get_resource(row['id'])
            after = current_path.stat()
            if signature(current)!=sig or (before.st_size,before.st_mtime_ns)!=(after.st_size,after.st_mtime_ns):
                raise ValueError('source changed during remux')
            with temporary.open('rb') as f:
                os.fsync(f.fileno())
            filename = sig+'.mp4'
            os.replace(temporary,directory/filename)
            with core.db() as c:
                c.execute("UPDATE playback SET status='ready',filename=?,attempts=attempts+1,error='' WHERE resource_id=? AND signature=?", (filename,row['id'],sig))
        except Exception as exc:
            reason = str(exc.detail) if isinstance(exc,HTTPException) else str(exc)
            log.warning('Fast-start %s: %s',row['id'],reason)
            with core.db() as c:
                c.execute("UPDATE playback SET status='error',attempts=attempts+1,retry_at=?,error=? WHERE resource_id=? AND signature=?", (time.time()+300,reason[:800],row['id'],sig))
        finally:
            if process and process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=2)
            temporary.unlink(missing_ok=True)

    def batch():
        with core.db() as c:
            rows = c.execute("SELECT * FROM resources WHERE media_type='video/mp4' ORDER BY created DESC").fetchall()
            c.execute('DELETE FROM playback WHERE resource_id NOT IN (SELECT id FROM resources)')
        # Only disposable derivatives are pruned, with a grace period for in-flight reads.
        live_names = {signature(row)+'.mp4' for row in rows}
        for cached in directory.glob('*.mp4'):
            if re.fullmatch(r'[0-9a-f]{64}\.mp4', cached.name) and cached.name not in live_names and not cached.is_symlink() and cached.stat().st_mtime < time.time()-86400:
                cached.unlink(missing_ok=True)
        for row in rows:
            if stop.is_set():
                return
            with lock:
                generate(row)
    core.playback_batch = batch

    def worker():
        while not stop.is_set():
            try:
                batch()
            except Exception:
                log.exception('Fast-start batch failed')
            stop.wait(15)

    @app.on_event('startup')
    def start():
        if not worker_enabled:
            return
        stop.clear()
        app.state.playback_thread = threading.Thread(target=worker,daemon=True,name='tx91-faststart')
        app.state.playback_thread.start()

    @app.on_event('shutdown')
    def shutdown():
        stop.set()
        if worker_enabled:
            app.state.playback_thread.join(timeout=6)

    @app.api_route('/api/playback/{rid}/{filename}',methods=['GET','HEAD'])
    def playback(rid: int, filename: str, request: Request):
        row, _ = core.get_resource(rid)
        core.content_check_visible(row,request)
        p = lookup(row)
        if not p or p['status']!='ready' or p['filename']!=filename or not (directory/filename).is_file():
            raise HTTPException(404,'快速播放文件尚未就绪')
        headers={'Cache-Control':'private, no-cache','ETag':'"'+filename+'"','Content-Security-Policy':"default-src 'none'; sandbox"}
        if request.headers.get('if-none-match')==headers['ETag'] and not request.headers.get('range'):
            return Response(status_code=304,headers=headers)
        return FileResponse(directory/filename,media_type='video/mp4',content_disposition_type='inline',headers=headers)
