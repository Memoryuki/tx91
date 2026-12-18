import importlib
import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.test_large_upload import site, account, begin, chunk, finish

PNG = b'\x89PNG\r\n\x1a\n' + b'p' * 24
WEBM = b'\x1aE\xdf\xa3' + b'v' * 32


def create(c, kind='image', domain='work', **fields):
    path = '/api/members' if domain=='member' else '/api/works'
    r = c.post(path, json={'requestId':__import__('secrets').token_hex(16),'kind':kind,'title':'测试作品',**fields})
    assert r.status_code==200, r.text
    return r.json()


def endpoint(v):
    return ('/api/members/' + str(v['memberId'])) if v['domain']=='member' else '/api/works/'+str(v['workId'])


def add(m,c,v,payload=PNG,name='photo.png'):
    state = begin(c,len(payload),name,targetType=v['domain'],targetId=v.get('workId',v.get('memberId')))
    assert state.status_code==200, state.text
    uid = state.json()['id']
    assert chunk(c,uid,payload).status_code==200
    return finish(m,c,uid)


def update(c,v,ids,publish=True,**fields):
    data = {k:v[k] for k in ['title','category','desc','body','role','hd','dur','badge','facts','version']}
    data.update(related=[x['id'] for x in v['related']],assetIds=ids,publish=publish,**fields)
    return c.put(endpoint(v),json=data)


def guest(m):
    return TestClient(m.app,base_url='https://testserver')


def test_gallery_atomic_publish_private_staging_and_order(site):
    m,c,_ = site; account(c); g=guest(m)
    v=create(c); a=add(m,c,v); b=add(m,c,v,PNG+b'b','second.png')
    assert g.get(endpoint(v)).status_code==404
    assert g.get('/api/resources').json()==[]
    assert g.get(f'/api/media/{a}').status_code==404
    assert g.get(f'/api/download/{a}').status_code==404
    assert c.get(f'/api/media/{a}',headers={'Range':'bytes=0-7'}).content==PNG[:8]
    r=update(c,v,[b,a]); assert r.status_code==200,r.text; v=r.json()
    assert [x['id'] for x in g.get(endpoint(v)).json()['assets']]==[b,a]
    assert 'allAssets' not in g.get(endpoint(v)).json()
    assert g.get('/api/resources').json()[0]['id']==v['id']
    assert len(g.get('/api/resources').json())==1
    assert g.get(f'/api/media/{a}').status_code==200
    extra=add(m,c,v,PNG+b'extra','extra.png')
    assert len(c.get(endpoint(v)).json()['allAssets'])==3
    assert len(g.get(endpoint(v)).json()['assets'])==2
    assert g.get(f'/api/media/{extra}').status_code==404
    assert c.delete(f'/api/resources/{a}').status_code==409
    r=update(c,v,[extra,b],title='新标题'); assert r.status_code==200,r.text
    assert [x['id'] for x in g.get(endpoint(v)).json()['assets']]==[extra,b]
    assert g.get(f'/api/media/{a}').status_code==404
    assert c.delete(f'/api/resources/{a}').status_code==200


def test_member_wiki_and_article_link_identity(site):
    m,c,_=site; account(c); g=guest(m)
    old=c.post('/api/upload',data={'title':'旧资源'},files={'file':('old.txt',b'old')}).json()['id']
    article=create(c,'article',body='# 现场\n前文\n[[图片1]]\n后文')
    image=add(m,c,article)
    r=update(c,article,[image]); assert r.status_code==200,r.text; article=r.json()
    assert article['category']=='图文报道'
    member=create(c,domain='member',title='成员甲',role='摄影师',facts=[{'label':'参与活动','value':'12次'}],related=[article['id'],str(old)],body='## 经历\n介绍')
    p=add(m,c,member); r=update(c,member,[p]); assert r.status_code==200,r.text; member=r.json()
    detail=g.get(endpoint(member)).json()
    assert detail['name']=='成员甲' and detail['facts'][0]['value']=='12次'
    assert len(detail['related'])==2 and detail['related'][0]['href']=='/?work='+article['id']
    assert len(g.get('/api/members').json())==1
    assert len(g.get('/api/resources').json())==2  # article + old; no member-photo duplicate
    assert c.delete(f'/api/resources/{old}').status_code==200
    # Simulate later operator permanent cleanup, then integer reuse.
    m.content_remove_asset(m.get_resource(old)[0])
    # Reuse same integer ID and same bytes: an old wiki link must not point to the new upload.
    new=c.post('/api/upload',data={'title':'不是原作品'},files={'file':('old.txt',b'old')}).json()['id']
    with m.db() as db:
        db.execute('UPDATE resources SET id=? WHERE id=?',(old,new))
    assert len(g.get(endpoint(member)).json()['related'])==1
    assert c.delete(endpoint(article)).status_code==200
    assert g.get(endpoint(member)).json()['related']==[]


def test_validation_owner_conflict_and_idempotence(site):
    m,c,_=site; account(c); v=create(c)
    raw={'requestId':'a'*32,'title':'幂等','kind':'article'}
    one=c.post('/api/works',json=raw).json()
    assert c.post('/api/works',json=raw).json()['id']==one['id']
    assert c.post('/api/works',json={**raw,'kind':'video'}).status_code==409
    assert begin(c,4,'video.webm',targetType='work',targetId=v['workId']).status_code==400
    a=add(m,c,v)
    assert update(c,v,[a,a]).status_code==400
    assert update(c,v,[a],body='[[图片2]]').status_code==400
    assert update(c,v,[],publish=True).status_code==400
    with guest(m) as other:
        account(other,'other')
        assert other.get(endpoint(v)).status_code==404
        assert begin(other,32,'other.png',targetType='work',targetId=v['workId']).status_code==404
        assert update(other,v,[a]).status_code==404
        assert other.delete(endpoint(v)).status_code==404
    with ThreadPoolExecutor(max_workers=2) as pool:
        def save(n):
            client=guest(m); client.cookies.update(c.cookies)
            return update(client,v,[a],title='版本'+str(n)).status_code
        assert sorted(pool.map(save,[1,2]))==[200,409]
    assert update(c,v,[a]).status_code==409
    assert c.put(endpoint(v),json={'version':True,'publish':True}).status_code==400
    assert c.post('/api/works',json=[1]).status_code==400
    assert c.post('/api/works',json=raw,headers={'Origin':'https://evil.test'}).status_code==403
    assert guest(m).post('/api/works',json=raw).status_code==401


def test_legacy_grouped_upload_and_restart_migration(site,monkeypatch):
    m,c,_=site; account(c); v=create(c,'video')
    old=m.DB.read_bytes()
    a=add(m,c,v,WEBM,'one.webm')
    r=c.post('/api/upload',data={'title':'第二段','targetType':'work','targetId':str(v['workId'])},files={'file':('two.webm',WEBM+b'2')})
    assert r.status_code==200,r.text; b=r.json()['id']
    r=update(c,v,[a,b]); assert r.status_code==200,r.text; v=r.json()
    assert [x['id'] for x in v['assets']]==[a,b]
    transport=m.FB.call; m.FB.enabled=False
    m=importlib.reload(m); m.FB.enabled=False; monkeypatch.setattr(m.FB,'call',transport)
    assert guest(m).get(endpoint(v)).json()['assets'][1]['mediaType']=='video/webm'
    with m.db() as db:
        assert db.execute('pragma integrity_check').fetchone()[0]=='ok'
        assert db.execute('SELECT count(*) FROM contents').fetchone()[0]==1
    m.FB.enabled=True


def test_delete_cleanup_retry_pending_and_no_orphans(site,monkeypatch):
    m,c,_=site; account(c); v=create(c); a=add(m,c,v)
    v=update(c,v,[a]).json()
    pending=begin(c,32,'pending.png',targetType='work',targetId=v['workId']).json()['id']
    assert chunk(c,pending,PNG).status_code==200
    assert c.post(f'/api/uploads/{pending}/complete').status_code==200
    # Active finalization must settle before reversible deletion, never discard writes.
    assert c.delete(endpoint(v)).status_code==409
    finish(m,c,pending)
    monkeypatch.setattr(m.FB,'remove',lambda name: (_ for _ in ()).throw(AssertionError('must preserve original')))
    assert c.delete(endpoint(v)).status_code==200
    assert guest(m).get(endpoint(v)).status_code==404
    assert c.get(endpoint(v)).status_code==404
    assert begin(c,32,'new.png',targetType='work',targetId=v['workId']).status_code==409
    m.app.state.upload_maintenance()
    assert len(list(m.FB.files.iterdir()))==2
    assert c.post('/api/trash/'+v['id']+'/restore').status_code==200
    assert guest(m).get(endpoint(v)).status_code==200
    with m.db() as db:
        assert db.execute('SELECT count(*) FROM resources').fetchone()[0]==2


def test_no_account_file_or_daily_cap_and_disk_safety(site,monkeypatch):
    m,c,_=site; account(c)
    for i in range(35):
        state=begin(c,1).json(); assert chunk(c,state['id'],b'x').status_code==200
        finish(m,c,state['id'])
    state=begin(c,2*1024**3); assert state.status_code==200,state.text
    assert c.delete('/api/uploads/'+state.json()['id']).status_code==200
    monkeypatch.setattr('backend.large_upload.shutil.disk_usage',lambda _:SimpleNamespace(free=2*1024**3+5))
    assert begin(c,6).status_code==507
    assert c.post('/api/upload',data={'title':'legacy'},files={'file':('x.txt',b'x')}).status_code==507
