import secrets
from fastapi.testclient import TestClient
from backend.test_app import site, register, upload  # noqa: F401
from backend.test_community import admin
from backend.test_updates import note


def test_search_public_titles_body_author_literal_and_combined_filters(site):
    m, c = site
    register(c)
    admin(m, c)
    release = {**note('搜索标题 Alpha 100%'), 'body': '正文关键字 修复换位', 'day': '2026-01-01'}
    assert c.post('/api/admin/updates', json=release).status_code == 200
    rid = upload(c, title='公开视频 ALPHA').json()['id']
    guest = TestClient(m.app, base_url='https://testserver')
    def search(q, **filters):
        return guest.get('/api/updates', params={'q': q, **filters}).json()
    assert search('alpha')['total'] == 2
    assert search('修复换位')['items'][0]['title'] == release['title']
    assert search('alpha', day='2026-01-01', kind='site')['total'] == 1
    assert search('%')['total'] == 1
    assert search("' OR 1=1 --")['total'] == 0
    with m.db() as db:
        db.execute("UPDATE users SET username='搜索上传者' WHERE id=1")
    assert search('搜索上传者')['total'] == 2
    draft = c.post('/api/works', json={'kind':'article', 'title':'秘密搜索', 'requestId':secrets.token_hex(16)}).json()
    assert search('秘密搜索')['total'] == 0
    assert c.delete('/api/resources/' + str(rid)).status_code == 200
    assert search('ALPHA')['total'] == 1
    assert search('搜索上传者')['total'] == 1
    assert c.delete('/api/works/' + str(draft['workId'])).status_code == 200
    assert guest.get('/api/updates', params={'q':'字' * 121}).status_code == 400
    assert search('   ')['total'] == 1


def test_search_pagination_keeps_chronological_order(site):
    m, c = site
    register(c)
    for i in range(23):
        assert upload(c, title='分页搜索 ' + str(i)).status_code == 200
    a = c.get('/api/updates', params={'q':'分页搜索'}).json()
    b = c.get('/api/updates', params={'q':'分页搜索', 'page':2}).json()
    assert a['total'] == b['total'] == 23
    assert len(a['items']) == 20 and len(b['items']) == 3
    items = a['items'] + b['items']
    assert [r['ts'] for r in items] == sorted((r['ts'] for r in items), reverse=True)
    assert len({r['id'] for r in items}) == 23
