import hashlib
import subprocess
import time
from pathlib import Path

import imageio_ffmpeg
from fastapi.testclient import TestClient
from backend.playback import fast_start
from backend.previews import video_filter
from backend.test_playback import make_mp4
from backend.test_large_upload import site, account
from backend.test_content import create, add, update, endpoint


def test_preview_codec_privacy_range_and_original_download(site,tmp_path):
    m,c,_=site;account(c);g=TestClient(m.app,base_url='https://testserver')
    source=tmp_path/'source.mp4';payload=make_mp4(source)
    v=create(c,kind='video');rid=add(m,c,v,payload,'clip.mp4')
    pending=c.get(f'/api/previews/{rid}').json()
    assert pending['playbackUrl']=='', 'must not fall back to original playback'
    assert pending['playbackStatus'] in ('pending','processing')
    assert g.get(f'/api/previews/{rid}').status_code==404
    m.preview_batch()
    state=c.get(f'/api/previews/{rid}').json();url=state['playbackUrl']
    assert state['playbackStatus']=='ready' and url.startswith('/api/previews/')
    asset=c.get(endpoint(v)).json()['allAssets'][0]
    assert asset['playbackUrl']==url and asset['mediaUrl']!=url
    assert g.get(url).status_code==404
    out=tmp_path/'preview.mp4';out.write_bytes(c.get(url).content)
    assert fast_start(out) is True
    text=subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-hide_banner','-i',str(out)],capture_output=True,text=True).stderr
    assert 'Video: h264 (Main)' in text and 'yuv420p' in text and 'Audio: aac' in text
    assert c.get('/api/download/'+str(rid)).content==payload
    assert hashlib.sha256(m.get_resource(rid)[1].read_bytes()).hexdigest()==hashlib.sha256(payload).hexdigest()
    v=update(c,v,[rid]).json()
    r=g.get(url,headers={'Range':'bytes=0-1023'});assert r.status_code==206 and len(r.content)==1024
    assert r.headers['cache-control']=='private, no-cache'
    assert g.head(url).headers['content-length']==str(out.stat().st_size)
    assert g.get(url,headers={'Range':f'bytes={out.stat().st_size}-'}).status_code==416
    etag=r.headers['etag'];assert g.get(url,headers={'If-None-Match':etag}).status_code==304
    second=add(m,c,v,payload,'second.mp4');assert update(c,v,[second]).status_code==200
    assert g.get(url,headers={'If-None-Match':etag}).status_code==404
    assert g.get(f'/api/previews/{rid}').status_code==404
    assert c.get(url).status_code==200
    assert 'tonemap=' in video_filter(True) and 'tonemap=' not in video_filter(False)


def test_worker_automatically_processes_new_upload(site,tmp_path):
    m,c,_=site;account(c)
    payload=make_mp4(tmp_path/'automatic.mp4')
    v=create(c,kind='video');rid=add(m,c,v,payload,'automatic.mp4')
    deadline=time.monotonic()+12
    while time.monotonic()<deadline:
        state=c.get(f'/api/previews/{rid}').json()
        if state['playbackStatus']=='ready':
            break
        time.sleep(0.2)
    assert state['playbackStatus']=='ready'
    assert c.get('/api/download/'+str(rid)).content==payload


def test_failed_preview_bounded_retries_and_no_original_fallback(site):
    m,c,_=site;account(c)
    v=create(c,kind='video');rid=add(m,c,v,b'\x00\x00\x00\x18ftyp'+b'x'*32,'broken.mp4')
    for _ in range(3):
        with m.db() as db: db.execute('UPDATE previews SET retry_at=0 WHERE resource_id=?',(rid,))
        m.preview_batch()
    state=c.get(f'/api/previews/{rid}').json()
    assert state['playbackStatus']=='error' and state['playbackUrl']==''
    assert 'error' not in state  # internal filenames/decoder diagnostics are never public
    with m.db() as db: assert db.execute('SELECT attempts FROM previews WHERE resource_id=?',(rid,)).fetchone()[0]==3
    m.preview_batch()
    with m.db() as db: assert db.execute('SELECT attempts FROM previews WHERE resource_id=?',(rid,)).fetchone()[0]==3
