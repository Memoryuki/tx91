import secrets
from concurrent.futures import ThreadPoolExecutor
from fastapi.testclient import TestClient
from backend.test_app import site, register, upload  # noqa: F401
from backend.test_community import admin
from backend.test_content import create, update


def test_views_count_open_events_not_media_requests(site):
    m,c=site;register(c);r=upload(c,b'content',title='公开标题').json();key='r'+str(r['id'])
    guest=TestClient(m.app,base_url='https://testserver')
    event={'event':secrets.token_hex(16)}
    assert guest.post('/api/views/'+key,json=event).json()['views']==1
    assert guest.post('/api/views/'+key,json=event).json()['views']==1
    assert guest.get('/api/catalog/'+key).json()['views']==1
    assert guest.get('/api/download/'+str(r['id'])).status_code==200
    assert guest.get('/api/catalog/'+key).json()['views']==1
    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(lambda _:guest.post('/api/views/'+key,json={'event':secrets.token_hex(16)}),range(12)))
    assert guest.get('/api/catalog/'+key).json()['views']==13
    assert guest.post('/api/views/'+key,json=event,headers={'Origin':'https://evil.example'}).status_code==403
    assert guest.post('/api/views/'+key,json=[]).status_code==400
    assert guest.post('/api/views/r99999',json=event).status_code==404
    assert c.delete('/api/resources/'+str(r['id'])).status_code==200
    assert guest.post('/api/views/'+key,json=event).status_code==404
    assert '公开标题' not in guest.get('/api/hot-titles').json()['titles']


def test_draft_privacy_and_publication_counts(site):
    m,c=site;register(c);v=create(c,'article',title='私密草稿',body='文章')
    key=v['id'];event={'event':secrets.token_hex(16)}
    assert c.post('/api/views/'+key,json=event).status_code==404
    assert '私密草稿' not in c.get('/api/hot-titles').json()['titles']
    result=update(c,v,[],title='公开图文');assert result.status_code==200
    assert c.post('/api/views/'+key,json=event).json()['views']==1
    assert c.get('/api/catalog/'+key).json()['views']==1
    assert '公开图文' in c.get('/api/hot-titles').json()['titles']


def test_account_management_permissions_sessions_and_charts(site):
    m,c=site;register(c,'adminuser');aid=admin(m,c)
    other=TestClient(m.app,base_url='https://testserver');register(other,'normaluser');uid=other.get('/api/auth/me').json()['user']['id']
    assert other.get('/api/admin/accounts').status_code==403
    assert other.get('/api/admin/charts').status_code==403
    assert other.patch('/api/admin/accounts/'+str(aid),json={'disabled':True}).status_code==403
    assert c.patch('/api/admin/accounts/'+str(aid),json={'disabled':True}).status_code==409
    assert c.patch('/api/admin/accounts/'+str(uid),json={'username':'adminuser'}).status_code==409
    assert c.patch('/api/admin/accounts/'+str(uid),json={'password':''}).status_code==400
    assert c.patch('/api/admin/accounts/'+str(uid),json={'disabled':True}).status_code==200
    assert other.get('/api/auth/me').json()['user'] is None
    assert c.patch('/api/admin/accounts/'+str(uid),json={'disabled':False,'username':'newname','password':'newpassword123'}).status_code==200
    assert other.post('/api/auth/login',json={'username':'newname','password':'newpassword123'}).status_code==200
    assert c.patch('/api/admin/accounts/'+str(uid),json={'password':'changedAgain123'}).status_code==200
    assert other.get('/api/auth/me').json()['user'] is None
    accounts=c.get('/api/admin/accounts?q=newname').json()
    assert accounts['total']==1 and accounts['items'][0]['id']==uid
    assert 'salt' not in accounts['items'][0] and 'password_hash' not in accounts['items'][0]
    assert c.get('/api/admin/charts').status_code==200
    assert c.patch('/api/admin/accounts/'+str(aid),json={'username':'renamedAdmin'}).status_code==200
    assert c.get('/api/permissions').json()['admin']
