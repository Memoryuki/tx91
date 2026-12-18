import hashlib
import subprocess
from pathlib import Path

import imageio_ffmpeg
from fastapi.testclient import TestClient
from backend.playback import fast_start
from backend.test_large_upload import site, account
from backend.test_content import create, add, update, endpoint


def make_mp4(path, fast=False):
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-nostdin','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=128x96:rate=15','-f','lavfi','-i','sine=frequency=440:sample_rate=44100','-t','1','-c:v','libx264','-threads','1','-c:a','aac',*(['-movflags','+faststart'] if fast else []),str(path)],check=True,timeout=20)
    return path.read_bytes()


def hashes(path):
    return subprocess.check_output([imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-i',str(path),'-map','0','-c','copy','-f','streamhash','-hash','sha256','-'],timeout=20)


def test_lossless_faststart_range_privacy_and_download(site,tmp_path):
    m,c,_=site;account(c);g=TestClient(m.app,base_url='https://testserver')
    source=tmp_path/'source.mp4';payload=make_mp4(source)
    assert fast_start(source) is False
    v=create(c,kind='video');rid=add(m,c,v,payload,'clip.mp4')
    m.playback_batch()
    a=c.get(endpoint(v)).json()['allAssets'][0]
    # Legacy fast-start URLs remain valid for old clients, but new UI selects previews.
    url=m.playback_url(m.get_resource(rid)[0]);assert url.startswith('/api/playback/')
    assert g.get(url).status_code==404
    with m.db() as db:
        saved=db.execute('SELECT * FROM playback WHERE resource_id=?',(rid,)).fetchone()
    output=m.DATA/'playback'/saved['filename']
    assert fast_start(output) is True
    assert hashes(source)==hashes(output)
    assert c.get('/api/download/'+str(rid)).content==payload
    assert c.get('/api/media/'+str(rid)).content==payload
    stat=output.stat();m.playback_batch();assert output.stat().st_mtime_ns==stat.st_mtime_ns
    v=update(c,v,[rid]).json();r=g.get(url,headers={'Range':'bytes=0-1023'})
    assert r.status_code==206 and len(r.content)==1024
    assert r.content==output.read_bytes()[:1024]
    assert r.headers['content-range']==f'bytes 0-1023/{stat.st_size}'
    assert r.headers['cache-control']=='private, no-cache'
    assert g.head(url).headers['content-length']==str(stat.st_size)
    assert g.get(url,headers={'Range':f'bytes={stat.st_size}-'}).status_code==416
    etag=r.headers['etag'];assert g.get(url,headers={'If-None-Match':etag}).status_code==304
    # Removing a formerly public asset must revoke both full and conditional access.
    rid2=add(m,c,v,payload,'second.mp4');assert update(c,v,[rid2]).status_code==200
    assert g.get(url,headers={'If-None-Match':etag}).status_code==404
    assert c.get(url).status_code==200
    assert hashlib.sha256(payload).hexdigest()==hashlib.sha256(m.get_resource(rid)[1].read_bytes()).hexdigest()


def test_front_index_no_duplicate_and_failed_input_fallback(site,tmp_path):
    m,c,_=site;account(c)
    source=tmp_path/'fast.mp4';payload=make_mp4(source,True)
    v=create(c,kind='video');rid=add(m,c,v,payload,'fast.mp4')
    bad=add(m,c,v,b'\x00\x00\x00\x18ftyp'+b'x'*32,'broken.mp4')
    m.playback_batch()
    assets=c.get(endpoint(v)).json()['allAssets']
    assert all(a['playbackUrl']!=a['mediaUrl'] for a in assets)
    assert all(m.playback_url(m.get_resource(a['id'])[0])=='' for a in assets)
    with m.db() as db:
        assert db.execute('SELECT status FROM playback WHERE resource_id=?',(rid,)).fetchone()[0]=='original'
        assert db.execute('SELECT status FROM playback WHERE resource_id=?',(bad,)).fetchone()[0]=='unsupported'
    assert list((m.DATA/'playback').glob('*.mp4'))==[]
