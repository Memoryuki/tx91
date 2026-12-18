"""Single low-priority worker; originals are read-only, never browser-decoded for posters."""
import hashlib
import logging
import os
import subprocess
import secrets
import threading
import time
from pathlib import Path

import imageio_ffmpeg
from fastapi import HTTPException, Request
from fastapi.responses import FileResponse, Response
from PIL import Image, ImageStat
from backend.profiles import image_bytes

log = logging.getLogger(__name__)


def install(app, core):
    directory = core.DATA / 'thumbnails'
    directory.mkdir(exist_ok=True, mode=0o700)
    stop = threading.Event()
    wake = threading.Event()
    lock = threading.Lock()
    with core.db() as c:
        c.execute("CREATE TABLE IF NOT EXISTS thumbnails(resource_id INTEGER PRIMARY KEY, signature TEXT NOT NULL, filename TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0, retry_at REAL NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', manual INTEGER NOT NULL DEFAULT 0)")

    def signature(row):
        return hashlib.sha256((str(row['id']) + '|' + row['filename'] + '|' + row['sha256'] + '|thumb-v1').encode()).hexdigest()

    def info(row):
        with core.db() as c:
            t = c.execute('SELECT * FROM thumbnails WHERE resource_id=? AND signature=?', (row['id'],signature(row))).fetchone()
        return t

    def url(row):
        t = info(row)
        return f"/api/thumbnails/{row['id']}/{t['filename']}" if t and t['filename'] else ''
    core.thumbnail_url = url

    def generate(row):
        rid, sig = row['id'], signature(row)
        with core.db() as c:
            c.execute('INSERT INTO thumbnails(resource_id,signature) VALUES(?,?) ON CONFLICT(resource_id) DO UPDATE SET signature=excluded.signature,filename=\'\',attempts=0,retry_at=0,error=\'\',manual=0 WHERE signature!=excluded.signature', (rid,sig))
        t = info(row)
        if t and (t['filename'] or t['attempts']>=3 or t['retry_at']>time.time()):
            return
        tmp = directory / (sig+'.tmp.jpg')
        try:
            current, path = core.get_resource(rid)
            if signature(current) != sig:
                return
            if row['media_type'].startswith('image/'):
                with Image.open(path) as im:
                    if im.width * im.height > 40_000_000:
                        raise ValueError('image dimensions exceed limit')
                    from PIL import ImageOps
                    im = ImageOps.exif_transpose(im)
                    im.thumbnail((320,320))
                    im.convert('RGB').save(tmp, 'JPEG')
            else:
                ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
                for at in ('0.35','1.5','3','0'):
                    if stop.is_set():
                        return
                    cmd = ['nice','-n','15',ffmpeg,'-nostdin','-hide_banner','-loglevel','error','-y','-threads','1','-filter_threads','1','-protocol_whitelist','file,pipe','-ss',at,'-i',str(path),'-frames:v','1','-vf','scale=320:320:force_original_aspect_ratio=decrease','-threads','1',str(tmp)]
                    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=25)
                    if tmp.exists():
                        with Image.open(tmp) as im:
                            if ImageStat.Stat(im.convert('L')).mean[0]>8:
                                break
                if not tmp.exists():
                    raise ValueError('no video frame')
            data = image_bytes(tmp.read_bytes())
            filename = hashlib.sha256(data).hexdigest()+'.webp'
            staging = directory/(filename+'.tmp')
            staging.write_bytes(data)
            os.replace(staging,directory/filename)
            with core.db() as c:
                # A manual cover uploaded during extraction wins over this job.
                c.execute('UPDATE thumbnails SET filename=?,error=\'\',attempts=attempts+1 WHERE resource_id=? AND signature=? AND manual=0', (filename,rid,sig))
        except Exception as exc:
            reason = type(exc).__name__
            if isinstance(exc,subprocess.CalledProcessError):
                reason += ': ' + exc.stderr.decode(errors='replace')[-600:]
            elif isinstance(exc,HTTPException):
                reason += ': ' + str(exc.detail)
            elif isinstance(exc,ValueError):
                reason += ': ' + str(exc)
            log.warning('Thumbnail %s failed: %s',rid,reason)
            with core.db() as c:
                c.execute('UPDATE thumbnails SET attempts=attempts+1,retry_at=?,error=? WHERE resource_id=? AND signature=? AND manual=0', (time.time()+300,reason,rid,sig))
        finally:
            tmp.unlink(missing_ok=True)

    def batch():
        with core.db() as c:
            rows = c.execute("SELECT * FROM resources WHERE deleted_at=0 AND (media_type LIKE 'image/%' OR media_type LIKE 'video/%') ORDER BY created DESC").fetchall()
        for row in rows:
            if stop.is_set():
                return
            with lock:
                generate(row)

    def worker():
        while not stop.is_set():
            try:
                batch()
            except Exception:
                log.exception('Thumbnail batch failed')
            wake.wait(15)
            wake.clear()

    @app.on_event('startup')
    def start():
        stop.clear()
        app.state.thumbnail_thread = threading.Thread(target=worker,daemon=True,name='tx91-thumbnails')
        app.state.thumbnail_thread.start()

    @app.on_event('shutdown')
    def shutdown():
        stop.set()
        wake.set()
        app.state.thumbnail_thread.join(timeout=110)

    @app.api_route('/api/thumbnails/{rid}/{filename}', methods=['GET','HEAD'])
    def thumbnail(rid: int, filename: str, request: Request):
        row, _ = core.get_resource(rid)
        core.content_check_visible(row,request)
        t = info(row)
        if not t or not t['filename'] or t['filename'] != filename:
            raise HTTPException(404,'封面尚未生成')
        # Always revalidate visibility, including formerly public resources.
        headers = {'Cache-Control':'private, no-cache','ETag':'"'+filename+'"'}
        if request.headers.get('if-none-match') == headers['ETag']:
            return Response(status_code=304,headers=headers)
        return FileResponse(directory/filename,media_type='image/webp',headers=headers)

    @app.post('/api/resources/{rid}/cover')
    async def cover(rid: int, request: Request):
        u = core.require_user(request)
        row, _ = core.get_resource(rid)
        if row['owner'] != u['id'] or row['deleted_at']:
            raise HTTPException(404,'资源不存在或无权编辑')
        core.rate(request,'cover',30)
        data = image_bytes(await request.body())
        filename = hashlib.sha256(data).hexdigest()+'.webp'
        temp = directory/(secrets.token_hex(16)+'.tmp')
        temp.write_bytes(data)
        os.replace(temp,directory/filename)
        with core.db() as c:
            c.execute('INSERT INTO thumbnails(resource_id,signature,filename,manual) VALUES(?,?,?,1) ON CONFLICT(resource_id) DO UPDATE SET signature=excluded.signature,filename=excluded.filename,manual=1,error=\'\'', (rid,signature(row),filename))
        return {'thumbnailUrl':url(row)}

    core.thumbnail_batch = batch
