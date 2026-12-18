import hashlib
import json
import secrets
import sqlite3
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from backend.test_app import site, register, upload  # noqa: F401
from backend.backups import Store


def admin(m,c):
    uid=c.get('/api/auth/me').json()['user']['id']
    with m.db() as db:
        db.execute('INSERT INTO administrators VALUES(?)',(uid,))
    return uid


def comment(c,key,text='hello',parent=0,nonce=None):
    return c.post('/api/discussions/'+key,json={'body':text,'parent':parent,'requestId':nonce or secrets.token_hex(16)})


def test_roles_catalog_and_recycle(site):
    m,c=site;register(c,'ordinary')
    assert c.get('/api/admin/overview').status_code==403
    assert c.get('/api/admin/resources').status_code==403
    assert c.get('/api/admin/backups').status_code==403
    assert c.get('/api/permissions').json()=={'admin':False}
    for i in range(25):
        assert upload(c,title='item%02d'%i).status_code==200
    first=c.get('/api/catalog').json();second=c.get('/api/catalog?page=2').json()
    assert first['total']==25 and len(first['items'])==len(second['items'])==12
    assert not {r['id'] for r in first['items']} & {r['id'] for r in second['items']}
    assert c.get('/api/catalog?page=3').json()['items'][0]['title']=='item00'
    assert c.get('/api/catalog?sort=oldest').json()['items'][0]['title']=='item00'
    assert c.get('/api/catalog?q=ordinary').json()['total']==25
    assert c.get('/api/catalog?q=description').json()['total']==25
    assert c.get('/api/catalog?q=%25').json()['total']==0  # literal %, not a SQL wildcard
    assert c.get('/api/catalog?kind=video').json()['total']==0
    assert c.get('/api/catalog?page=0').status_code==400
    rid=first['items'][0]['id'];key='r'+str(rid)
    assert c.delete('/api/resources/'+str(rid)).status_code==200
    assert c.get('/api/catalog').json()['total']==24
    assert c.get('/api/users/1').json()['resources'].__len__()==24
    assert c.head('/api/download/'+str(rid),headers={'Range':'bytes=0-1'}).status_code==404
    assert c.get('/api/catalog/'+key).status_code==404
    assert c.get('/api/trash').json()['total']==1
    other=TestClient(m.app,base_url='https://testserver');register(other,'another')
    assert other.get('/api/trash').json()['total']==0
    assert other.post('/api/trash/'+key+'/restore').status_code==403
    admin(m,other)
    assert other.get('/api/trash').json()['total']==1
    assert other.post('/api/trash/'+key+'/restore').status_code==200
    assert c.get('/api/download/'+str(rid)).content==b'hello\r\n'
    assert other.patch('/api/admin/resources/'+key,json={'title':'moderated','category':'c','desc':'note'}).status_code==200
    assert c.get('/api/catalog/'+key).json()['title']=='moderated'
    assert other.post('/api/admin/resources/'+key+'/trash',headers={'Origin':'https://evil.test'}).status_code==403
    assert other.post('/api/admin/resources/'+key+'/trash').status_code==200
    assert c.get('/api/catalog').json()['total']==24
    assert other.get('/api/admin/overview').json()['audit']
    # Renaming cannot transfer privileges to someone who claims the old display name.
    with m.db() as db:
        db.execute("UPDATE users SET username='renamed' WHERE username='another'")
    claimant=TestClient(m.app,base_url='https://testserver');register(claimant,'another')
    assert claimant.get('/api/admin/overview').status_code==403
    assert other.get('/api/admin/overview').status_code==200


def test_comments_reply_like_report_edit_moderation_privacy(site):
    m,c=site;register(c);rid=upload(c).json()['id'];key='r'+str(rid)
    guest=TestClient(m.app,base_url='https://testserver')
    assert comment(guest,key).status_code==401
    nonce=secrets.token_hex(16)
    cid=comment(c,key,'<img src=x onerror=alert(1)>',nonce=nonce).json()['id']
    assert comment(c,key,'<img src=x onerror=alert(1)>',nonce=nonce).json()['id']==cid
    assert comment(c,key,'different',nonce=nonce).status_code==409
    assert c.put(f'/api/discussions/{key}/{cid}',json={'body':'edited'}).status_code==200
    reply=comment(c,key,'reply',cid).json()['id']
    assert comment(c,key,'nested',reply).status_code==400
    assert guest.get('/api/discussions/'+key).json()['items'][0]['replies']==1
    assert guest.get('/api/discussions/'+key+'?parent='+str(cid)).json()['items'][0]['body']=='reply'
    other=TestClient(m.app,base_url='https://testserver');register(other,'another')
    assert other.delete(f'/api/discussions/{key}/{cid}').status_code==403
    assert other.put(f'/api/discussions/{key}/{cid}',json={'body':'forged'}).status_code==403
    for _ in range(2):
        assert other.put(f'/api/discussions/{key}/{cid}/like',json={'liked':True}).status_code==200
    assert other.get('/api/discussions/'+key).json()['items'][0]['likes']==1
    assert other.post(f'/api/discussions/{key}/{cid}/report',json={'reason':'spam'}).status_code==200
    assert other.get('/api/admin/comments?reports=true').status_code==403
    admin(m,other)
    assert other.get('/api/admin/comments?reports=true').json()['total']==1
    assert other.post(f'/api/admin/comments/{cid}/delete').status_code==200
    item=guest.get('/api/discussions/'+key).json()['items'][0]
    assert item['deleted'] and item['body']=='' and item['replies']==1
    assert other.get('/api/admin/comments?reports=true').json()['total']==0
    assert c.delete('/api/resources/'+str(rid)).status_code==200
    assert guest.get('/api/discussions/'+key).status_code==404
    assert comment(c,key).status_code==404
    assert c.post('/api/trash/'+key+'/restore').status_code==200
    assert guest.get('/api/discussions/'+key).json()['count']==1
    # Structured malformed requests, body cap, and same-origin checks.
    assert comment(c,key,'x'*2001).status_code==400
    assert c.post('/api/discussions/'+key,json=[]).status_code==400
    assert c.post('/api/discussions/'+key,json={},headers={'Origin':'https://evil.test'}).status_code==403


def test_comment_limit_and_page_bounds(site):
    m,c=site;register(c);key='r'+str(upload(c).json()['id'])
    for _ in range(5):
        assert comment(c,key).status_code==200
    assert comment(c,key).status_code==429
    assert c.get('/api/discussions/'+key+'?page=0').status_code==400
    assert c.get('/api/discussions/'+key+'?parent=999').status_code==404


def test_backup_incremental_restore_corruption_and_permissions(site,tmp_path):
    m,c=site;register(c);rid=upload(c,b'irreplaceable','original.txt').json()['id']
    store=Store(m.DATA,m.FB.files,m.ROOT)
    name=store.run()
    assert store.items()[0]['verified']
    before={p.name for p in (store.root/'objects').iterdir()}
    second=store.run()
    assert before=={p.name for p in (store.root/'objects').iterdir()}  # unchanged originals copied only once
    restored=tmp_path/'isolated-restore'
    store.run('verify',name,restored)
    db=sqlite3.connect(restored/'data/data.db')
    filename=db.execute('SELECT filename FROM resources WHERE id=?',(rid,)).fetchone()[0]
    assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
    db.close()
    assert (restored/'data/files'/filename).read_bytes()==b'irreplaceable'
    with pytest.raises(FileExistsError):
        store.verify(name,restored)
    assert c.delete('/api/admin/backups/'+name).status_code==403
    admin(m,c)
    assert c.get('/api/admin/backups').status_code==200
    assert c.delete('/api/admin/backups/'+name).status_code==200
    assert c.delete('/api/admin/backups/'+second).status_code==409
    assert c.get('/api/download/'+str(rid)).content==b'irreplaceable'
    manifest=json.loads((store.name(second)/'manifest.json').read_text())
    original=next(v for k,v in manifest['files'].items() if k.startswith('data/files/'))
    (store.root/'objects'/original['sha256']).write_bytes(b'corrupt')
    with pytest.raises(ValueError):
        store.run('verify',second)
    assert json.loads((store.root/'job.json').read_text())['status']=='error'
    assert c.get('/api/download/'+str(rid)).content==b'irreplaceable'
    with pytest.raises(ValueError):
        store.name('../data.db')


def test_automatic_expiry_and_three_backups(site, tmp_path, monkeypatch):
    from backend.retention import mirror_prune
    import shutil
    m,c=site;register(c);rid=upload(c,b'expiring-file').json()['id'];key='r'+str(rid)
    row,path=m.get_resource(rid);sha=row['sha256'];store=m.backup_store
    first=store.run();remote=tmp_path/'external';shutil.copytree(store.root,remote)
    assert c.delete('/api/resources/'+str(rid)).status_code==200
    assert c.delete('/api/trash/'+key).status_code==403
    store.run();assert path.exists()  # not 30 days old
    with m.db() as db:db.execute('UPDATE resources SET deleted_at=? WHERE id=?',(time.time()-31*86400,rid))
    original=Path.unlink
    def fail(p,*args,**kwargs):
        if p==path:raise OSError('temporary')
        return original(p,*args,**kwargs)
    monkeypatch.setattr(Path,'unlink',fail)
    with pytest.raises(OSError):store.run()
    assert c.post('/api/trash/'+key+'/restore').status_code==409
    monkeypatch.setattr(Path,'unlink',original)
    name=store.run()
    assert not path.exists() and not (store.root/'objects'/sha).exists()
    assert c.get('/api/trash').json()['total']==0
    assert c.get('/api/download/'+str(rid)).status_code==404
    for _ in range(3):name=store.run()
    assert len(store.items())==3 and store.items()[0]['id']==name
    assert not store.name(first).exists()
    for item in store.items():
        store.verify(item['id'])
        db=sqlite3.connect(store.name(item['id'])/'data.db')
        assert not db.execute('SELECT 1 FROM resources WHERE filename=?',(row['filename'],)).fetchone()
        db.close()
    shutil.copytree(store.root,remote,dirs_exist_ok=True)
    mirror_prune(store.root,remote)
    assert len(list((remote/'snapshots').iterdir()))==3
    assert not (remote/'objects'/sha).exists()


def test_trashed_media_revalidates_head_range_and_etag(site,tmp_path):
    from backend.test_playback import make_mp4
    m,c=site;register(c)
    payload=make_mp4(tmp_path/'clip.mp4')
    rid=upload(c,payload,'clip.mp4').json()['id']
    m.preview_batch();m.thumbnail_batch()
    asset=c.get('/api/catalog/r'+str(rid)).json()
    guest=TestClient(m.app,base_url='https://testserver')
    urls=[asset['playbackUrl'],asset['thumbnailUrl'],asset['downloadUrl'],asset['mediaUrl']]
    assert all(urls)
    assert c.delete('/api/resources/'+str(rid)).status_code==200
    for client in (c,guest):
        for url in urls:
            for method,headers in [('GET',{}),('HEAD',{}),('GET',{'Range':'bytes=0-1'}),('GET',{'If-None-Match':'"cached"'})]:
                assert client.request(method,url,headers=headers).status_code==404
    assert c.post('/api/trash/r'+str(rid)+'/restore').status_code==200
    assert guest.get(asset['playbackUrl'],headers={'Range':'bytes=0-1'}).status_code==206
    assert c.get(asset['downloadUrl']).content==payload


def test_article_comments_require_current_publication(site):
    m,c=site;register(c)
    draft=c.post('/api/works',json={'requestId':secrets.token_hex(16),'kind':'article','title':'Article','body':'text'}).json()
    key=draft['id'];endpoint='/api/works/'+str(draft['workId'])
    assert comment(c,key).status_code==404
    assert c.put(endpoint,json={'version':draft['version'],'publish':True,'title':'Article','body':'text','assetIds':[]}).status_code==200
    assert comment(c,key).status_code==200
    assert c.delete(endpoint).status_code==200
    assert c.get('/api/discussions/'+key).status_code==404
    assert c.get('/api/catalog').json()['total']==0
    assert c.post('/api/trash/'+key+'/restore').status_code==200
    assert c.get('/api/discussions/'+key).json()['count']==1
    assert c.get('/api/catalog').json()['total']==1
