import asyncio
import hashlib
import httpx
import importlib
import os
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.large_upload import CHUNK_BYTES


@pytest.fixture
def site(tmp_path, monkeypatch):
    monkeypatch.setenv('TX91_DATA_DIR', str(tmp_path / 'state'))
    monkeypatch.setenv('TX91_FILEBROWSER_SECRET_PATH', str(tmp_path / 'private-secret.json'))
    monkeypatch.setenv('TX91_FILEBROWSER_FILES', str(tmp_path / 'originals'))
    monkeypatch.setenv('TX91_SECURE_COOKIE', '1')
    monkeypatch.setenv('TX91_ORIGIN', 'https://testserver')
    (tmp_path / 'originals').mkdir()
    import backend.app as module
    module = importlib.reload(module)
    calls = []

    def native_api(method, name, data=None, headers=None):
        calls.append((method, name, len(data or b'')))
        target = module.FB.files / name
        if method == 'DELETE':
            target.unlink(missing_ok=True)
            return
        assert method == 'POST'
        offset = int(headers['X-File-Chunk-Offset'])
        total = int(headers['X-File-Total-Size'])
        temp = module.FB.files / module.FB.partial_name(name)
        with temp.open('r+b' if temp.exists() else 'wb') as out:
            out.seek(offset)
            out.write(data)
        if offset + len(data) == total:
            temp.rename(target)

    monkeypatch.setattr(module.FB, 'call', native_api)
    def native_download(name, headers=None):
        from io import BytesIO
        payload=(module.FB.files/name).read_bytes()
        stream=BytesIO(payload);stream.status=200
        stream.headers={'Content-Length':str(len(payload)), 'Accept-Ranges':'bytes'}
        calls.append(('GET', name, 0))
        return stream
    monkeypatch.setattr(module.FB, 'open_download', native_download)
    # Worker is disabled for deterministic tests; execute maintenance explicitly.
    module.FB.enabled = False
    with TestClient(module.app, base_url='https://testserver') as client:
        module.FB.enabled = True
        yield module, client, calls
        module.FB.enabled = False


def account(c, name='owner'):
    r = c.post('/api/auth/register', json={'username': name, 'password': 'x'})
    assert r.status_code == 200, r.text
    return r.json()['user']['id']


def begin(c, size, name='original.txt', **fields):
    return c.post('/api/uploads', json={'name': name, 'title': '原片', 'size': size, **fields})


def chunk(c, uid, content, offset=0):
    return c.put(f'/api/uploads/{uid}/chunk', content=content, headers={'X-Upload-Offset': str(offset)})


def finish(m, c, uid):
    response = c.post(f'/api/uploads/{uid}/complete')
    assert response.status_code == 200, response.text
    m.app.state.upload_maintenance()
    state = c.get(f'/api/uploads/{uid}').json()
    assert state['status'] == 'completed', state
    return state['resourceId']


def test_large_original_and_legacy_coexist(site):
    m, c, calls = site
    owner = account(c)
    old = c.post('/api/upload', data={'title': '旧资源'}, files={'file': ('old.txt', b'old')}).json()['id']
    size = 100 * 1024 * 1024 + 117
    state = begin(c, size, '原片.mp4').json()
    uid = state['id']
    digest = hashlib.sha256()
    offset = 0
    while offset < size:
        data = (b'\x00\x00\x00\x18ftypmp42' if offset == 0 else b'')
        data += bytes([offset // CHUNK_BYTES % 255]) * (min(CHUNK_BYTES, size-offset)-len(data))
        digest.update(data)
        response = chunk(c, uid, data, offset)
        assert response.status_code == 200, response.text
        offset = response.json()['received']
    assert c.get('/api/resources').json()[0]['id'] == old  # Not published before finalize.
    rid = finish(m, c, uid)
    resource = c.get('/api/resources').json()[0]
    assert resource['owner'] == owner and resource['sha256'] == digest.hexdigest()
    assert resource['mediaType'] == 'video/mp4'
    assert not any(k in resource for k in ('storage','filename','token','password'))
    assert c.head(f'/api/media/{rid}').headers['content-length'] == str(size)
    response = c.get(f'/api/download/{rid}', headers={'Range': f'bytes={size-117}-{size-1}'})
    assert response.status_code == 206 and response.content == bytes([12])*117
    assert c.get(f'/api/download/{old}').content == b'old'
    assert len([x for x in calls if x[0] == 'POST']) == 13
    assert max(x[2] for x in calls) <= CHUNK_BYTES
    assert c.delete(f'/api/resources/{rid}').status_code == 200
    assert list(m.FB.files.iterdir())
    assert c.get(f'/api/download/{rid}').status_code == 404
    assert c.post(f'/api/trash/r{rid}/restore').status_code == 200
    assert c.head(f'/api/download/{rid}').headers['content-length'] == str(size)
    assert c.get(f'/api/download/{old}').status_code == 200


def test_owner_origin_stream_boundaries_and_idempotence(site):
    m, c, calls = site
    assert begin(c, 1).status_code == 401
    account(c)
    key = 'a'*32
    uid = begin(c, 4, requestId=key).json()['id']
    assert begin(c, 4, requestId=key).json()['id'] == uid
    assert begin(c, 5, requestId=key).status_code == 409
    assert chunk(c, uid, b'1234', 1).status_code == 409
    assert chunk(c, uid, b'123').status_code == 400
    assert c.put(f'/api/uploads/{uid}/chunk', content=b'1234', headers={'X-Upload-Offset':'0','Origin':'https://evil.test'}).status_code == 403
    assert chunk(c, uid, b'1234').status_code == 200
    before = len(calls)
    assert chunk(c, uid, b'1234').status_code == 200
    assert len(calls) == before
    assert chunk(c, uid, b'abcd').status_code == 409
    with TestClient(m.app, base_url='https://testserver') as other:
        account(other, 'other')
        assert other.get(f'/api/uploads/{uid}').status_code == 404
        assert chunk(other, uid, b'1234').status_code == 404
        assert other.post(f'/api/uploads/{uid}/complete').status_code == 404
        assert other.delete(f'/api/uploads/{uid}').status_code == 404
    rid = finish(m, c, uid)
    assert c.post(f'/api/uploads/{uid}/complete').json()['resourceId'] == rid
    with m.db() as db:
        assert db.execute('SELECT count(*) FROM resources').fetchone()[0] == 1
    uid2 = begin(c, CHUNK_BYTES).json()['id']
    assert chunk(c, uid2, b'x'*(CHUNK_BYTES+1)).status_code == 413
    streamed = iter([b'x'*CHUNK_BYTES, b'x'])
    assert c.put(f'/api/uploads/{uid2}/chunk', content=streamed, headers={'X-Upload-Offset':'0'}).status_code == 413
    assert c.get(f'/api/uploads/{uid2}').json()['received'] == 0
    assert c.get('/backend/filebrowser.py').status_code == 404


def test_lost_final_upstream_reply_and_retry(site, monkeypatch):
    m, c, calls = site
    account(c)
    uid = begin(c, 7).json()['id']
    real = m.FB.call
    failed = False

    def interrupted(*args, **kwargs):
        nonlocal failed
        real(*args, **kwargs)
        if args[0] == 'POST' and not failed:
            failed = True
            raise HTTPException(502, 'temporary')

    monkeypatch.setattr(m.FB, 'call', interrupted)
    assert chunk(c, uid, b'abcdefg').status_code == 502
    assert c.get(f'/api/uploads/{uid}').json()['received'] == 0
    assert chunk(c, uid, b'abcdefg').status_code == 200
    assert len([x for x in calls if x[0]=='POST']) == 1  # Existing final file reconciled, not overwritten.
    rid = finish(m, c, uid)
    assert c.get(f'/api/download/{rid}').content == b'abcdefg'


def test_cancel_validation_expiry_and_cleanup_retry(site, monkeypatch):
    m, c, calls = site
    account(c)
    uid = begin(c, CHUNK_BYTES+1).json()['id']
    assert chunk(c, uid, b'x'*CHUNK_BYTES).status_code == 200
    assert c.post(f'/api/uploads/{uid}/complete').status_code == 409
    assert list(m.FB.files.iterdir())
    real = m.FB.remove
    monkeypatch.setattr(m.FB, 'remove', lambda name: (_ for _ in ()).throw(HTTPException(502, 'temporary')))
    assert c.delete(f'/api/uploads/{uid}').status_code == 502
    assert c.get(f'/api/uploads/{uid}').json()['status'] == 'cleanup'
    monkeypatch.setattr(m.FB, 'remove', real)
    m.app.state.upload_maintenance()
    assert c.get(f'/api/uploads/{uid}').json()['status'] == 'cancelled'
    assert not list(m.FB.files.iterdir())
    invalid = begin(c, 8, 'bad.png').json()['id']
    assert chunk(c, invalid, b'bad data').status_code == 400
    assert c.get(f'/api/uploads/{invalid}').json()['status'] == 'error'
    expired = begin(c, CHUNK_BYTES+1).json()['id']
    assert chunk(c, expired, b'z'*CHUNK_BYTES).status_code == 200
    with m.db() as db:
        db.execute('UPDATE uploads SET updated=? WHERE id=?', (time.time()-86401, expired))
    m.app.state.upload_maintenance()
    assert not list(m.FB.files.iterdir())
    assert c.get(f'/api/uploads/{expired}').json()['status'] == 'cancelled'


def test_unlimited_account_capacity_and_concurrent_reservations(site):
    m, c, _ = site
    account(c)
    def start(n):
        # Reuse cookie via a separate test transport, but no overlapping lifespans.
        client = TestClient(m.app, base_url='https://testserver')
        client.cookies.update(c.cookies)
        return begin(client, 700*1024*1024, requestId=str(n)*32).status_code
    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(executor.map(start, [1,2])) == [200,200]
    with m.db() as db:
        row = db.execute('SELECT id FROM uploads').fetchone()
        db.execute('UPDATE uploads SET size=? WHERE id=?', (1024**3, row['id']))
    assert c.post('/api/upload', data={'title':'legacy'}, files={'file':('test.txt',b'x')}).status_code == 200
    assert c.get('/api/health').json()['userQuotaMb'] is None
    assert c.get('/api/health').json()['maxUploadMb'] is None


def test_reload_preserves_offset_and_finalization(site, monkeypatch):
    m, c, _ = site
    account(c)
    uid = begin(c, CHUNK_BYTES+2).json()['id']
    assert chunk(c, uid, b'r'*CHUNK_BYTES).status_code == 200
    transport = m.FB.call
    m.FB.enabled = False
    m = importlib.reload(m)
    m.FB.enabled = False
    monkeypatch.setattr(m.FB, 'call', transport)
    with TestClient(m.app, base_url='https://testserver') as fresh:
        m.FB.enabled = True
        fresh.cookies.update(c.cookies)
        assert fresh.get(f'/api/uploads/{uid}').json()['received'] == CHUNK_BYTES
        assert chunk(fresh, uid, b'xx', CHUNK_BYTES).status_code == 200
        assert fresh.post(f'/api/uploads/{uid}/complete').json()['status'] == 'finalizing'
        m.app.state.upload_maintenance()
        assert fresh.get(f'/api/uploads/{uid}').json()['status'] == 'completed'
        m.FB.enabled = False


def test_inflight_body_memory_limit(site):
    m, c, _ = site
    account(c)
    uid = begin(c, 4).json()['id']

    async def exercise():
        release = asyncio.Event()
        entered = 0
        async def delayed():
            nonlocal entered
            entered += 1
            await release.wait()
            yield b'data'
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=m.app),
                base_url='https://testserver', headers={'Cookie':'tx91_session='+c.cookies.get('tx91_session')}) as client:
            tasks = [asyncio.create_task(client.put('/api/uploads/'+uid+'/chunk',
                     content=delayed(), headers={'X-Upload-Offset':'0'})) for _ in range(4)]
            for _ in range(100):
                if entered == 4:
                    break
                await asyncio.sleep(.01)
            assert entered == 4
            fifth = await client.put('/api/uploads/'+uid+'/chunk',content=b'data',headers={'X-Upload-Offset':'0'})
            assert fifth.status_code == 429
            release.set()
            results = await asyncio.wait_for(asyncio.gather(*tasks), timeout=10)
            assert [r.status_code for r in results] == [200]*4
    asyncio.run(exercise())
    assert c.get('/api/uploads/'+uid).json()['received'] == 4
