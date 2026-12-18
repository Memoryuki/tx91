"""Bounded, asynchronous H.264/AAC streaming previews; originals are download-only in the UI."""
import hashlib
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import imageio_ffmpeg
from fastapi import HTTPException, Request
from fastapi.responses import FileResponse, Response
from backend.playback import fast_start

log = logging.getLogger(__name__)
PROFILE = 'smooth-720p30-h264-crf25-1800k-aac96-hdr709-v1'
FLOOR = 2 * 1024**3


def video_filter(hdr):
    # Portrait and landscape both fit a 1280px long edge / 720px short edge, never upscale.
    scale = "scale=w='if(gte(iw,ih),min(iw,1280),min(iw,720))':h='if(gte(iw,ih),min(ih,720),min(ih,1280))':force_original_aspect_ratio=decrease:force_divisible_by=2"
    if hdr:
        color = 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=limited,format=yuv420p'
    else:
        scale += ':out_color_matrix=bt709:out_range=tv'
        color = 'format=yuv420p'
    return scale + ',fps=30,' + color


def install(app, core):
    directory = core.DATA / 'previews'
    directory.mkdir(exist_ok=True, mode=0o700)
    stop = threading.Event()
    lock = threading.Lock()
    with core.db() as c:
        c.execute("CREATE TABLE IF NOT EXISTS previews(resource_id INTEGER PRIMARY KEY, signature TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', filename TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0, retry_at REAL NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', duration REAL NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0, hdr INTEGER NOT NULL DEFAULT 0)")
        # A shutdown/crash cannot leave a permanently processing record.
        c.execute("UPDATE previews SET status='pending' WHERE status='processing'")

    def signature(row):
        return hashlib.sha256((str(row['id'])+'|'+row['filename']+'|'+row['sha256']+'|'+PROFILE).encode()).hexdigest()

    def lookup(row):
        with core.db() as c:
            return c.execute('SELECT * FROM previews WHERE resource_id=? AND signature=?', (row['id'],signature(row))).fetchone()

    def info(row):
        p = lookup(row)
        ready = bool(p and p['status']=='ready' and (directory/p['filename']).is_file())
        status = 'ready' if ready else 'error' if p and p['attempts']>=3 else 'processing' if p and p['status']=='processing' else 'pending'
        return {'durationSeconds':p['duration'] if ready else 0, 'playbackUrl':f"/api/previews/{row['id']}/{p['filename']}" if ready else '', 'playbackStatus':status, 'previewStatusUrl':f"/api/previews/{row['id']}"}
    core.preview_info = info

    def available():
        with core.db() as c:
            reserved = c.execute(f'SELECT coalesce(sum(size-received),0) FROM uploads WHERE status IN {core.ACTIVE}').fetchone()[0]
        return shutil.disk_usage(directory).free - reserved

    def run(args, timeout, monitor_disk=False):
        process = None
        with tempfile.TemporaryFile() as errors:
            try:
                process = subprocess.Popen(['nice','-n','15',imageio_ffmpeg.get_ffmpeg_exe(),'-nostdin','-hide_banner',*args],stdout=subprocess.DEVNULL,stderr=errors)
                deadline = time.monotonic()+timeout
                next_disk_check = 0
                while process.poll() is None:
                    if stop.wait(0.2):
                        raise InterruptedError('preview worker stopping')
                    if time.monotonic()>deadline:
                        raise ValueError('preview timed out')
                    if monitor_disk and time.monotonic()>next_disk_check:
                        next_disk_check = time.monotonic()+3
                        if available()<FLOOR:
                            raise ValueError('low disk space during preview generation')
                errors.seek(0)
                output = errors.read(2*1024*1024).decode(errors='replace')
                if process.returncode:
                    raise ValueError('FFmpeg failed: '+output[-800:])
                return output
            finally:
                if process and process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=2)

    def probe(original):
        # Bundled FFmpeg has no ffprobe executable. Decode one frame to inspect its actual tags.
        text = run(['-loglevel','info','-threads','2','-protocol_whitelist','file,pipe','-i',str(original),'-map','0:v:0','-an','-vf','showinfo','-frames:v','1','-f','null','-'],30)
        duration = re.search(r'Duration: (\d+):(\d+):(\d+(?:\.\d+)?)',text)
        seconds = int(duration[1])*3600+int(duration[2])*60+float(duration[3]) if duration else 0
        if seconds<=0:
            raise ValueError('missing or invalid video duration')
        frames = '\n'.join(line for line in text.splitlines() if 'showinfo' in line and 'color_trc:' in line)
        hdr = bool(re.search(r'color_trc:(?:smpte2084|arib-std-b67)',frames))
        return seconds,hdr

    def generate(row):
        sig = signature(row)
        with core.db() as c:
            c.execute("INSERT INTO previews(resource_id,signature) VALUES(?,?) ON CONFLICT(resource_id) DO UPDATE SET signature=excluded.signature,status='pending',filename='',attempts=0,retry_at=0,error='',duration=0,size=0,hdr=0 WHERE signature!=excluded.signature", (row['id'],sig))
        p = lookup(row)
        if (p['status']=='ready' and (directory/p['filename']).is_file()) or p['attempts']>=3 or p['retry_at']>time.time():
            return
        temporary = directory/(sig+'.tmp.mp4')
        try:
            current, original = core.get_resource(row['id'])
            if signature(current)!=sig:
                return
            before = original.stat()
            with core.db() as c:
                c.execute("UPDATE previews SET status='processing',error='' WHERE resource_id=? AND signature=?", (row['id'],sig))
            duration,hdr = probe(original)
            # Reserve output at the bitrate ceiling (+container/buffer margin), not source filesize.
            budget = int(duration*2_000_000/8*1.15)+4*1024**2
            if available()<FLOOR+budget:
                raise ValueError('insufficient free disk for streaming preview')
            run(['-loglevel','error','-y','-threads','2','-filter_threads','1','-protocol_whitelist','file,pipe','-i',str(original),'-map','0:v:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1','-vf',video_filter(hdr),'-c:v','libx264','-preset','fast','-crf','25','-maxrate','1800k','-bufsize','3600k','-profile:v','main','-level:v','3.1','-pix_fmt','yuv420p','-threads','2','-g','60','-keyint_min','30','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-color_range','tv','-c:a','aac','-b:a','96k','-ac','2','-ar','48000','-movflags','+faststart',str(temporary)],min(7200,max(120,duration*12)),True)
            if fast_start(temporary) is not True:
                raise ValueError('preview index is not front-loaded')
            output_duration,_ = probe(temporary)
            if abs(output_duration-duration)>max(0.5,duration*0.01):
                raise ValueError('preview duration differs from original')
            current, current_path = core.get_resource(row['id'])
            after = current_path.stat()
            if signature(current)!=sig or (before.st_size,before.st_mtime_ns)!=(after.st_size,after.st_mtime_ns):
                raise ValueError('source changed during preview generation')
            with temporary.open('rb') as f:
                os.fsync(f.fileno())
            filename = sig+'.mp4'
            os.replace(temporary,directory/filename)
            with core.db() as c:
                c.execute("UPDATE previews SET status='ready',filename=?,duration=?,size=?,hdr=?,attempts=attempts+1,error='' WHERE resource_id=? AND signature=?", (filename,output_duration,(directory/filename).stat().st_size,int(hdr),row['id'],sig))
        except InterruptedError:
            with core.db() as c:
                c.execute("UPDATE previews SET status='pending' WHERE resource_id=? AND signature=?", (row['id'],sig))
        except Exception as exc:
            reason = str(exc.detail) if isinstance(exc,HTTPException) else str(exc)
            log.warning('Preview %s: %s',row['id'],reason)
            with core.db() as c:
                c.execute("UPDATE previews SET status='error',attempts=attempts+1,retry_at=?,error=? WHERE resource_id=? AND signature=?", (time.time()+300,reason[:1000],row['id'],sig))
        finally:
            temporary.unlink(missing_ok=True)

    def batch():
        with core.db() as c:
            rows = c.execute("SELECT * FROM resources WHERE media_type LIKE 'video/%' ORDER BY created DESC").fetchall()
            c.execute('DELETE FROM previews WHERE resource_id NOT IN (SELECT id FROM resources)')
        live = {signature(row)+'.mp4' for row in rows}
        for cached in directory.glob('*.mp4'):
            if re.fullmatch(r'[0-9a-f]{64}\.mp4',cached.name) and cached.name not in live and not cached.is_symlink() and cached.stat().st_mtime<time.time()-86400:
                cached.unlink(missing_ok=True)
        for row in rows:
            if row['deleted_at']:
                continue
            if stop.is_set():
                return
            with lock:
                generate(row)
    core.preview_batch = batch

    def worker():
        while not stop.is_set():
            try:
                batch()
            except Exception:
                log.exception('Preview batch failed')
            stop.wait(5)

    @app.on_event('startup')
    def start():
        stop.clear()
        app.state.preview_thread = threading.Thread(target=worker,daemon=True,name='tx91-previews')
        app.state.preview_thread.start()

    @app.on_event('shutdown')
    def shutdown():
        stop.set()
        app.state.preview_thread.join(timeout=6)

    def visible(rid, request):
        row,_ = core.get_resource(rid)
        core.content_check_visible(row,request)
        if not row['media_type'].startswith('video/'):
            raise HTTPException(404,'视频不存在')
        return row

    @app.get('/api/previews/{rid}')
    def status(rid: int, request: Request):
        return info(visible(rid,request))

    @app.api_route('/api/previews/{rid}/{filename}',methods=['GET','HEAD'])
    def preview(rid: int, filename: str, request: Request):
        row = visible(rid,request)
        p = lookup(row)
        if not p or p['status']!='ready' or p['filename']!=filename or not (directory/filename).is_file():
            raise HTTPException(404,'视频尚未处理完成')
        headers={'Cache-Control':'private, no-cache','ETag':'"'+filename+'"','Content-Security-Policy':"default-src 'none'; sandbox"}
        if request.headers.get('if-none-match')==headers['ETag'] and not request.headers.get('range'):
            return Response(status_code=304,headers=headers)
        return FileResponse(directory/filename,media_type='video/mp4',content_disposition_type='inline',headers=headers)
