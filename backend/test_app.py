import hashlib
import importlib
import os
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

@pytest.fixture
def site(tmp_path, monkeypatch):
    monkeypatch.setenv('TX91_DATA_DIR', str(tmp_path))
    monkeypatch.setenv('TX91_SECURE_COOKIE', '1')
    monkeypatch.setenv('TX91_ORIGIN', 'https://testserver')
    monkeypatch.setenv('MAX_UPLOAD_MB', '1')
    import backend.app as module
    module = importlib.reload(module)
    with TestClient(module.app, base_url='https://testserver') as client:
        yield module, client

def register(client, username='tester'):
    return client.post('/api/auth/register', json={'username':username,'password':'very-long-test-password'}, headers={'origin':'https://testserver'})

def upload(client, content=b'hello\r\n', name='notes.txt', title='test'):
    return client.post('/api/upload', data={'title':title,'category':'test','desc':'description'}, files={'file':(name,content)})

def test_auth_security(site):
    m,c=site
    assert c.get('/api/auth/me').json()=={'user':None}
    assert upload(c).status_code==401
    assert c.post('/api/auth/register',json={'username':'abc','password':''}).status_code==400
    response=register(c)
    assert response.status_code==200
    cookie=response.headers['set-cookie']
    assert 'HttpOnly' in cookie and 'Secure' in cookie and 'SameSite=lax' in cookie
    token=c.cookies.get('tx91_session')
    with m.db() as db:
        row=db.execute('SELECT * FROM users').fetchone()
        assert row['password_hash']!='very-long-test-password'
        assert db.execute('SELECT token_hash FROM sessions').fetchone()[0]!=token
    assert register(c,'TESTER').status_code==409
    assert c.post('/api/auth/login',json={'username':'tester','password':'wrong'}).status_code==401
    assert c.post('/api/auth/logout',headers={'origin':'https://evil.test'}).status_code==403
    assert c.get('/api/auth/me').json()['user']['username']=='tester'
    c.post('/api/auth/logout')
    c.cookies.set('tx91_session',token)
    assert c.get('/api/auth/me').json()['user'] is None
    c.cookies.clear()
    assert c.post('/api/auth/login',json={'username':'tester','password':'very-long-test-password'}).status_code==200
    with m.db() as db: db.execute('UPDATE sessions SET expires=0')
    assert c.get('/api/auth/me').json()['user'] is None


def test_storage_range_and_delete(site):
    m,c=site
    uid=register(c).json()['user']['id']
    content=b'RIFF'+(96).to_bytes(4,'little')+b'WAVE'+b'12345678'*12
    response=upload(c,content,'测试.wav','<img src=x onerror=alert(1)>')
    assert response.status_code==200,response.text
    rid=response.json()['id']
    resource=c.get('/api/resources').json()[0]
    assert resource['owner']==uid and resource['mediaType']=='audio/wav'
    assert resource['sha256']==hashlib.sha256(content).hexdigest()
    assert c.get(resource['downloadUrl']).content==content
    response=c.get(resource['mediaUrl'],headers={'Range':'bytes=8-19'})
    assert response.status_code==206
    assert response.content==content[8:20]
    assert response.headers['content-range']==f'bytes 8-19/{len(content)}'
    assert c.head(resource['mediaUrl']).headers['content-length']==str(len(content))
    assert c.get(resource['mediaUrl'],headers={'Range':'bytes=999-'}).status_code==416
    # Fresh client and module reload: SQLite and file state survive application restart.
    with TestClient(importlib.reload(m).app,base_url='https://testserver') as other:
        assert other.get(resource['mediaUrl']).content==content
        register(other,'another')
        assert other.delete('/api/resources/'+str(rid)).status_code==403
    assert c.delete('/api/resources/'+str(rid)).status_code==200
    assert list(m.FILES.iterdir())  # Recycle bin preserves originals.
    assert c.get(resource['downloadUrl']).status_code==404
    assert c.post('/api/trash/r'+str(rid)+'/restore').status_code==200
    assert c.get(resource['downloadUrl']).content==content


def test_upload_validation_and_boundaries(site):
    m,c=site
    register(c)
    assert upload(c,b'bad','fake.png').status_code==400
    assert upload(c,b'','empty.txt').status_code==400
    assert upload(c,b'bad','bad.html').status_code==400
    assert upload(c,b'x'*(1024*1024+1)).status_code==413
    assert c.post('/api/auth/login',content=b'x'*20000).status_code==413
    assert not list(m.FILES.iterdir())
    chunked = iter([b'--abc\r\nContent-Disposition: form-data; name="file"; filename="t.txt"\r\n\r\n', b'x'*1200000, b'\r\n--abc--\r\n'])
    assert c.post('/api/upload', content=chunked, headers={'Content-Type':'multipart/form-data; boundary=abc'}).status_code == 413
    assert c.post('/api/auth/logout', headers={'Sec-Fetch-Site':'cross-site'}).status_code == 403
    for path in ['/backend/app.py','/backend/data/data.db','/.env','/.venv/bin/python','/tools/gen_ads_mcp.py','/assets/../backend/app.py']:
        assert c.get(path).status_code==404
    assert c.get('/').status_code==200
    assert c.get('/js/auth.js').headers['x-content-type-options']=='nosniff'
    assert c.get('/api/auth/me').headers['cache-control']=='no-store'


def test_concurrent_uploads(site):
    m,c=site
    register(c)
    payloads=[os.urandom(180000)+b'\r\n' for _ in range(6)]
    def send(content):
        with TestClient(m.app,base_url='https://testserver') as other:
            other.cookies.update(c.cookies)
            r=upload(other,content)
            assert r.status_code==200,r.text
            assert other.get('/api/download/'+str(r.json()['id'])).content==content
    with ThreadPoolExecutor(max_workers=6) as pool: list(pool.map(send,payloads))
    assert len(list(m.FILES.iterdir()))==6
    with m.db() as db: assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'


@pytest.mark.parametrize('username,password', [('a','1'), ('u'*256,'p'*2048)])
def test_account_lengths_not_restricted(site, username, password):
    m,c = site
    credentials = {'username':username,'password':password}
    assert c.post('/api/auth/register',json=credentials).status_code == 200
    assert c.get('/api/auth/me').json()['user']['username'] == username
    assert c.post('/api/auth/logout').status_code == 200
    assert c.post('/api/auth/login',json=credentials).status_code == 200
    assert c.post('/api/auth/login',json={'username':username,'password':password+'wrong'}).status_code == 401
    assert c.post('/api/auth/register',json={'username':'','password':'not-empty'}).status_code == 400


def test_login_rate_limit(site):
    m,c=site
    for _ in range(15):
        assert c.post('/api/auth/login',json={'username':'nobody','password':'wrong'}).status_code==401
    assert c.post('/api/auth/login',json={'username':'nobody','password':'wrong'}).status_code==429
