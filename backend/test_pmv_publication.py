from backend.test_large_upload import site, account
from backend.test_content import create, add, update, guest, endpoint, WEBM
from backend.test_community import admin
from backend.test_pmv import fields


def test_member_publication_choices_and_admin_promote(site):
    m, c, _ = site
    uid = account(c)
    manager = guest(m); account(manager, 'manager'); admin(m, manager)
    other = guest(m); account(other, 'other')
    public = guest(m)
    (m.FB.files/'游戏素材').mkdir()
    v = create(c, 'pmv', **fields(uid), publication='admin')
    rid = add(m, c, v, WEBM, 'source.webm')
    v = update(c, v, [rid], **fields(uid), publication='admin').json()
    assert (v['kind'], v['status']) == ('game_source', 'submitted')
    assert public.get(endpoint(v)).status_code == 404
    url = f'/api/admin/pmv/sources/{v["workId"]}/publish'
    assert public.post(url, json={'version':v['version']}).status_code == 401
    assert other.post(url, json={'version':v['version']}).status_code == 403
    assert manager.post(url, json={'version':True}).status_code == 400
    assert manager.post(url, json={'version':v['version']-1}).status_code == 409
    with m.db() as db:
        before = dict(db.execute('SELECT * FROM resources WHERE id=?', (rid,)).fetchone())
    result = manager.post(url, json={'version':v['version']})
    assert result.status_code == 200, result.text
    published = result.json()
    assert (published['kind'], published['status'], published['owner']) == ('pmv', 'published', uid)
    assert published['assets'][0]['id'] == rid
    assert manager.post(url, json={'version':v['version']}).status_code == 200
    assert update(c, v, [rid], **fields(uid), publication='admin').status_code == 409
    assert public.get(f'/api/media/{rid}').content == WEBM
    assert len(public.get('/api/pmv').json()['items']) == 1
    assert '<item>' in public.get('/rss.xml').text
    assert manager.get('/api/admin/pmv/sources').json() == []
    with m.db() as db:
        assert dict(db.execute('SELECT * FROM resources WHERE id=?', (rid,)).fetchone()) == before
        assert db.execute("SELECT count(*) FROM audit WHERE action='pmv-publish'").fetchone()[0] == 1
    assert c.delete(endpoint(published)).status_code == 200
    assert manager.post(url, json={'version':v['version']}).status_code == 404


def test_member_direct_publication_and_draft_choice(site):
    m, c, _ = site
    uid = account(c)
    other = guest(m); oid = account(other, 'other')
    (m.FB.files/'游戏素材').mkdir()
    v = create(c, 'game_source', **fields(uid), publication='direct')
    rid = add(m, c, v, WEBM, 'direct.webm')
    v = update(c, v, [rid], publish=False, **fields(uid), publication='direct').json()
    assert v['status'] == 'draft' and v['publication'] == 'direct'
    assert guest(m).get(endpoint(v)).status_code == 404
    assert update(c, v, [rid], **fields(uid), publication='invalid').status_code == 400
    data = fields(oid)
    result = update(c, v, [rid], **data, publication='direct')
    assert result.status_code == 200, result.text
    published = result.json()
    assert published['status'] == 'published' and published['kind'] == 'pmv'
    assert published['player_id'] == str(uid)
    assert guest(m).get(f'/api/media/{rid}').content == WEBM
    assert len(guest(m).get('/api/pmv').json()['items']) == 1
