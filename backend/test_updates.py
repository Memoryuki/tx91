import importlib
import secrets
from datetime import datetime
from fastapi.testclient import TestClient
from backend.test_app import site, register, upload  # noqa: F401
from backend.test_community import admin
from backend.updates import ZONE


def note(title='更新说明'):
    return {'title':title,'body':'新增功能\n修复问题','day':datetime.now(ZONE).strftime('%Y-%m-%d'),'requestId':secrets.token_hex(16)}


def test_release_permissions_validation_idempotence_conflicts(site):
    m,c=site;guest=TestClient(m.app,base_url='https://testserver')
    assert guest.get('/api/updates').json()['canManage'] is False
    assert c.post('/api/admin/updates',json=note()).status_code==401
    register(c);assert c.post('/api/admin/updates',json=note()).status_code==403
    admin(m,c);d=note('<script>literal</script>')
    r=c.post('/api/admin/updates',json=d);assert r.status_code==200;r_id=r.json()['id']
    assert c.post('/api/admin/updates',json=d).json()['id']==r_id
    assert c.post('/api/admin/updates',json={**d,'title':'changed'}).status_code==409
    row=guest.get('/api/updates?kind=site&day='+d['day']).json()['items'][0]
    assert row['title']==d['title'] and row['body']==d['body']
    assert 'request_key' not in row and row['profileUrl']=='/profile.html?id=1'
    assert c.put('/api/admin/updates/'+str(r_id),json={**d,'version':1,'title':'edited'}).status_code==200
    assert c.put('/api/admin/updates/'+str(r_id),json={**d,'version':1}).status_code==409
    assert guest.delete('/api/admin/updates/'+str(r_id)+'?version=2').status_code==401
    assert c.delete('/api/admin/updates/'+str(r_id)+'?version=1').status_code==409
    assert c.delete('/api/admin/updates/'+str(r_id)+'?version=2').status_code==200
    assert guest.get('/api/updates').json()['total']==0
    for bad in ('2026-02-30','2099-01-01','bad'):
        assert c.post('/api/admin/updates',json={**note(),'day':bad}).status_code==400
    assert c.post('/api/admin/updates',json=[]).status_code==400
    assert c.post('/api/admin/updates',json={**note(),'body':'x'*4001}).status_code==400
    assert c.post('/api/admin/updates',json=note(),headers={'Origin':'https://evil.test'}).status_code==403


def test_publication_visibility_links_and_first_publish(site):
    m,c=site;uid=register(c).json()['user']['id'];guest=TestClient(m.app,base_url='https://testserver')
    rid=upload(c,title='legacy').json()['id']
    entry=guest.get('/api/updates').json()['items'][0]
    assert entry['url']=='/?work='+str(rid) and entry['profileUrl']=='/profile.html?id='+str(uid)
    assert entry['historical']==0
    work=c.post('/api/works',json={'kind':'article','title':'draft secret','requestId':secrets.token_hex(16)}).json()
    assert guest.get('/api/updates').json()['total']==1
    payload={'title':'Public article','body':'text','publish':True,'version':work['version'],'assetIds':[]}
    path='/api/works/'+str(work['workId'])
    published=c.put(path,json=payload).json()
    items=guest.get('/api/updates').json()['items'];assert len(items)==2
    entry=next(r for r in items if r['title']=='Public article')
    assert entry['url']=='/?work='+work['id'] and entry['historical']==0
    # Editing an existing publication doesn't pretend it is a fresh upload.
    published=c.put(path,json={**payload,'version':published['version'],'title':'renamed'}).json()
    assert guest.get('/api/updates').json()['total']==2
    assert c.delete(path).status_code==200
    assert guest.get('/api/updates').json()['total']==1
    assert 'renamed' not in guest.get('/api/updates').text
    assert c.post('/api/trash/'+work['id']+'/restore').status_code==200
    assert guest.get('/api/updates').json()['total']==2
    published=c.get(path).json()
    draft=c.put(path,json={**payload,'version':published['version'],'publish':False}).json()
    assert guest.get('/api/updates').json()['total']==1
    assert c.put(path,json={**payload,'version':draft['version']}).status_code==200
    assert guest.get('/api/updates').json()['total']==2
    # Integer reuse after physical deletion cannot reveal an earlier publication.
    m.content_remove_asset(m.get_resource(rid)[0])
    new=upload(c,title='replacement').json()['id'];assert new==rid
    data=guest.get('/api/updates').json();assert data['total']==2
    assert sum(r['title']=='replacement' for r in data['items'])==1
    with m.db() as db:db.execute("UPDATE users SET username='renamed-user' WHERE id=?",(uid,))
    assert all(r['username']=='renamed-user' for r in guest.get('/api/updates').json()['items'])


def test_migration_paging_china_day_and_members(site):
    m,c=site;register(c)
    for i in range(23):assert upload(c,title='item'+str(i)).status_code==200
    a=c.get('/api/updates').json();b=c.get('/api/updates?page=2').json()
    assert len(a['items'])==20 and len(b['items'])==3
    assert not {r['id'] for r in a['items']} & {r['id'] for r in b['items']}
    with m.db() as db:
        db.execute('DELETE FROM publication_events')
        db.execute("UPDATE resources SET created=1767196800")  # Jan 1 2026 at 00:00 Shanghai
    m=importlib.reload(m)
    g=TestClient(m.app,base_url='https://testserver')
    rows=g.get('/api/updates').json()['items']
    assert all(r['historical']==1 and r['day']=='2026-01-01' for r in rows)
    assert g.get('/api/updates?day=2026-01-01').json()['total']==23
    assert g.get('/api/updates?kind=site').json()['total']==0
    assert g.get('/api/updates?page=0').status_code==400
    assert g.get('/api/updates?kind=invalid').status_code==400
    member=c.post('/api/members',json={'title':'member','requestId':secrets.token_hex(16)}).json()
    path='/api/members/'+str(member['memberId'])
    assert c.put(path,json={'title':'member','body':'text','version':member['version'],'publish':True,'assetIds':[]}).status_code==200
    entry=g.get('/api/updates').json()['items'][0]
    assert entry['url']=='/members.html?id='+str(member['memberId'])
    m=importlib.reload(m)
    assert TestClient(m.app,base_url='https://testserver').get('/api/updates').json()['total']==24


def test_staged_attachments_are_not_individual_public_updates(site):
    from backend.test_content import PNG
    m,c=site;register(c)
    work=c.post('/api/works',json={'kind':'image','title':'album','requestId':secrets.token_hex(16)}).json()
    r=c.post('/api/upload',data={'title':'private attachment','targetType':'work','targetId':str(work['workId'])},files={'file':('photo.png',PNG)})
    assert r.status_code==200,r.text
    rid=r.json()['id']
    assert c.get('/api/updates').json()['total']==0
    assert c.put('/api/works/'+str(work['workId']),json={'title':'album','version':work['version'],'publish':True,'assetIds':[rid]}).status_code==200
    d=c.get('/api/updates').json()
    assert d['total']==1 and d['items'][0]['title']=='album'
    assert 'private attachment' not in str(d)
    assert c.delete('/api/works/'+str(work['workId'])).status_code==200
    assert c.get('/api/updates').json()['total']==0
