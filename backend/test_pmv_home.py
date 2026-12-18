from urllib.parse import urlsplit, parse_qs
from backend.test_large_upload import site, account
from backend.test_content import create, add, update, guest, WEBM
from backend.test_pmv import fields


def test_pmv_catalog_filters_pagination_and_privacy(site):
    m, c, _ = site
    uid = account(c)
    other = guest(m); other_id = account(other, 'private-player')
    (m.FB.files/'游戏素材').mkdir()
    for i in range(13):
        v = create(c, 'pmv', **fields(uid), title=f'比赛{i:02}')
        rid = add(m, c, v, WEBM, 'game.webm')
        assert update(c, v, [rid], **fields(uid)).status_code == 200
    hidden = create(other, 'game_source', **fields(other_id), title='不可公开')
    rid = add(m, other, hidden, WEBM, 'secret.webm')
    private_fields = fields(other_id); private_fields['game_map'] = '私密地图'
    assert update(other, hidden, [rid], **private_fields).status_code == 200
    draft = create(other, 'pmv', **private_fields)
    unrelated = create(c, 'video', category='PMV专区')
    rid = add(m, c, unrelated, WEBM, 'normal.webm')
    assert update(c, unrelated, [rid]).status_code == 200
    public = guest(m)
    params = dict(category='PMV专区', date='2026-10-16', map='亚海悬城', mode='竞技模式', player=str(uid))
    first = public.get('/api/catalog', params=params).json()
    assert first['total'] == 13 and len(first['items']) == 12
    assert all(v['kind']=='pmv' for v in first['items'])
    assert len(public.get('/api/catalog', params={**params, 'page':2}).json()['items']) == 1
    assert first['pmvOptions']['players'] == {str(uid):'owner'}
    assert '私密地图' not in first['pmvOptions']['maps']
    for key, value in [('date','2026-10-15'),('map','不存在'),('mode','不存在'),('player',str(other_id))]:
        assert public.get('/api/catalog', params={**params,key:value}).json()['total'] == 0
    assert public.get('/api/catalog', params={**params,'q':'比赛00'}).json()['total'] == 1
    assert public.get('/api/catalog', params={**params,'date':'2026-02-30'}).status_code == 400
    assert public.get('/api/catalog', params={**params,'map':'x'*51}).status_code == 400
    assert public.get('/api/catalog', params={'category':'PMV专区','page':0}).status_code == 400
    # PMV controls must not affect ordinary catalog browsing.
    assert public.get('/api/catalog', params={'map':'不存在'}).json()['total'] == 14


def test_old_pmv_page_redirects_to_home_filters(site):
    _, c, _ = site
    response = c.get('/pmv.html?map=亚海悬城&mode=极速&player=42', follow_redirects=False)
    assert response.status_code == 308
    target = urlsplit(response.headers['location'])
    assert target.path == '/' and target.fragment == 'sections'
    assert parse_qs(target.query) == {'category':['PMV专区'],'map':['亚海悬城'],'mode':['极速'],'player':['42']}
