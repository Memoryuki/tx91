import secrets
import time
from xml.etree import ElementTree as ET

from fastapi.testclient import TestClient
from backend.test_app import site, register, upload  # noqa: F401
from backend.test_community import admin, comment
from backend.test_updates import note


def test_comment_links_and_locate_pages_replies_and_visibility(site):
    m, c = site
    uid = register(c).json()['user']['id']
    admin(m, c)
    rid = upload(c).json()['id']
    key = 'r'+str(rid)
    root = comment(c, key, 'oldest').json()['id']
    with m.db() as db:
        thread = db.execute('SELECT target FROM comments WHERE id=?', (root,)).fetchone()[0]
        for i in range(25):
            db.execute('INSERT INTO comments(target,author,parent,body,created,request_key) VALUES(?,?,?,?,?,?)',
                       (thread, uid, 0, 'root '+str(i), time.time(), secrets.token_hex(16)))
        for i in range(25):
            reply = db.execute('INSERT INTO comments(target,author,parent,body,created,request_key) VALUES(?,?,?,?,?,?)',
                               (thread, uid, root, 'reply '+str(i), time.time(), secrets.token_hex(16))).lastrowid
    guest = TestClient(m.app, base_url='https://testserver')
    assert guest.get(f'/api/discussions/{key}/locate/{root}').json() == {'page': 2, 'parent': 0, 'replyPage': 1}
    position = guest.get(f'/api/discussions/{key}/locate/{reply}').json()
    assert position == {'page': 2, 'parent': root, 'replyPage': 2}
    assert guest.get(f'/api/discussions/{key}?page=2').json()['items'][-1]['id'] == root
    assert guest.get(f'/api/discussions/{key}?parent={root}&page=2').json()['items'][-1]['id'] == reply
    entry = c.get('/api/admin/comments').json()['items'][0]
    assert entry['url'] == f'/?work={rid}&comment={reply}'
    assert guest.get(f'/api/discussions/{key}/locate/999999').status_code == 404
    assert c.delete('/api/resources/'+str(rid)).status_code == 200
    assert guest.get(f'/api/discussions/{key}/locate/{reply}').status_code == 404
    assert c.get('/api/admin/comments').json()['items'][0]['url'] == ''
    assert c.post('/api/trash/'+key+'/restore').status_code == 200
    m.content_remove_asset(m.get_resource(rid)[0])
    assert upload(c, title='replacement').json()['id'] == rid
    assert guest.get(f'/api/discussions/{key}/locate/{reply}').status_code == 404
    assert c.get('/api/admin/comments').json()['items'][0]['url'] == ''


def test_rss_valid_xml_canonical_links_cache_and_privacy(site):
    m, c = site
    register(c)
    admin(m, c)
    guest = TestClient(m.app, base_url='https://testserver')
    title = '<script>&"资源\x01'
    rid = upload(c, title=title).json()['id']
    draft = c.post('/api/works', json={'kind': 'article', 'title': 'PRIVATE DRAFT', 'requestId': secrets.token_hex(16)}).json()
    release = note('网站更新')
    nid = c.post('/api/admin/updates', json=release).json()['id']
    response = guest.get('/rss.xml', headers={'Host': 'untrusted.invalid'})
    assert response.status_code == 200
    assert response.headers['content-type'].startswith('application/rss+xml')
    feed = ET.fromstring(response.content)
    items = feed.findall('./channel/item')
    assert len(items) == 2
    entry = next(i for i in items if i.findtext('category') == '资源上传')
    assert entry.findtext('title') == title.replace('\x01', '')
    assert '&lt;script&gt;' in entry.findtext('description')
    assert entry.findtext('link') == f'https://testserver/?work={rid}'
    assert entry.findtext('pubDate').endswith(' GMT')
    assert 'PRIVATE DRAFT' not in response.text and 'untrusted.invalid' not in response.text
    assert feed.find('./channel/{http://www.w3.org/2005/Atom}link').get('href') == 'https://testserver/rss.xml'
    etag = response.headers['etag']
    assert guest.get('/rss.xml', headers={'If-None-Match': etag}).status_code == 304
    assert guest.get('/rss.xml', headers={'If-None-Match': 'W/'+etag}).status_code == 304
    assert c.delete('/api/resources/'+str(rid)).status_code == 200
    changed = guest.get('/rss.xml', headers={'If-None-Match': etag})
    assert changed.status_code == 200 and len(ET.fromstring(changed.content).findall('./channel/item')) == 1
    assert c.post('/api/trash/r'+str(rid)+'/restore').status_code == 200
    restored = ET.fromstring(guest.get('/rss.xml').content).findall('./channel/item')
    assert any(i.findtext('guid') == entry.findtext('guid') for i in restored)
    assert c.delete(f'/api/admin/updates/{nid}?version=1').status_code == 200
    assert c.put('/api/works/'+str(draft['workId']), json={'title':'公开文章','body':'text','publish':True,'version':draft['version'],'assetIds':[]}).status_code == 200
    published = guest.get('/rss.xml')
    assert '公开文章' in published.text and 'PRIVATE DRAFT' not in published.text


def test_member_comment_link_and_feed_bound(site):
    m, c = site
    uid = register(c).json()['user']['id']
    admin(m, c)
    member = c.post('/api/members', json={'title':'成员','requestId':secrets.token_hex(16)}).json()
    mid = member['memberId']
    assert c.put(f'/api/members/{mid}', json={'title':'成员','body':'text','version':member['version'],'publish':True,'assetIds':[]}).status_code == 200
    cid = comment(c, 'm'+str(mid)).json()['id']
    assert c.get('/api/admin/comments').json()['items'][0]['url'] == f'/members.html?id={mid}&comment={cid}'
    feed = ET.fromstring(c.get('/rss.xml').content)
    assert feed.findtext('./channel/item/link') == f'https://testserver/members.html?id={mid}'
    with m.db() as db:
        for i in range(60):
            db.execute('INSERT INTO release_notes(author,day,title,body,request_key,created) VALUES(?,?,?,?,?,?)',
                       (uid, '2026-01-01', 'note '+str(i), 'body', secrets.token_hex(16), time.time()+i))
    assert len(ET.fromstring(c.get('/rss.xml').content).findall('./channel/item')) == 50
