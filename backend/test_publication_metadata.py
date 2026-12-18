"""Hidden PMV controls must never prevent normal resource creation or saving."""
import secrets
import pytest
from backend.test_app import site, register  # noqa: F401


@pytest.mark.parametrize('kind', ['image', 'video', 'article', 'member', 'file'])
def test_non_game_content_ignores_hidden_publication_choice(site, kind):
    _, c = site
    register(c)
    prefix = '/api/members' if kind == 'member' else '/api/works'
    d = {'requestId': secrets.token_hex(16), 'kind': kind, 'title': '普通资源', 'publication': ''}
    r = c.post(prefix, json=d)
    assert r.status_code == 200, r.text
    v = r.json()
    assert v['publication'] == ''
    r = c.put(prefix + '/' + str(v.get('memberId') or v['workId']), json={
        **d, 'version': v['version'], 'assetIds': [], 'publish': False,
    })
    assert r.status_code == 200, r.text
    assert r.json()['publication'] == ''


def test_game_content_still_requires_a_valid_publication_choice(site):
    _, c = site
    register(c)
    for kind in ('pmv', 'game_source'):
        r = c.post('/api/works', json={'requestId':secrets.token_hex(16), 'kind':kind,
                                     'title':'游戏资源', 'publication':''})
        assert r.status_code == 400
        assert '发布方式' in r.json()['detail']
