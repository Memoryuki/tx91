import secrets
from backend.test_large_upload import site, account, begin
from backend.test_content import create, add, update, guest, endpoint, WEBM
from backend.test_community import admin


def fields(uid, **changes):
    return dict(game_date='2026-10-16', game_map='亚海悬城', game_mode='竞技模式', player_id=str(uid), **changes)


def test_private_sources_admin_download_and_manual_cleanup(site):
    m,c,_=site
    uid=account(c)
    (m.FB.files/'游戏素材').mkdir()
    other=guest(m); account(other,'other')
    manager=guest(m); account(manager,'manager'); admin(m,manager)
    public=guest(m)
    v=create(c,'game_source',**fields(uid))
    assert begin(c,40,'image.png',targetType='work',targetId=v['workId']).status_code==400
    rid=add(m,c,v,WEBM,'game.webm')
    r=update(c,v,[rid],**fields(uid)); assert r.status_code==200,r.text
    v=r.json(); assert v['status']=='submitted'
    for client in (public,other):
        assert client.get(endpoint(v)).status_code==404
        for path in (f'/api/media/{rid}',f'/api/download/{rid}',f'/api/previews/{rid}'):
            assert client.get(path).status_code==404
        assert client.get('/api/pmv').json()['items']==[]
        assert client.get('/api/resources').json()==[]
        assert '<item>' not in client.get('/rss.xml').text
        assert client.get('/api/hot-titles').json()['titles']==[]
    assert other.get('/api/admin/pmv/sources').status_code==403
    assert manager.get('/api/admin/pmv/sources').json()[0]['workId']==v['workId']
    assert manager.get('/api/admin/pmv/sources').json()[0]['assets'][0]['adminDownloaded'] is False
    assert c.get(f'/api/download/{rid}').status_code==200
    assert manager.head(f'/api/download/{rid}').status_code==200
    assert manager.get('/api/admin/pmv/sources').json()[0]['assets'][0]['adminDownloaded'] is False
    assert manager.get(f'/api/download/{rid}').status_code==200
    assert manager.get('/api/admin/pmv/sources').json()[0]['assets'][0]['adminDownloaded'] is True
    with m.db() as db:
        filename = db.execute('SELECT filename FROM resources WHERE id=?',(rid,)).fetchone()[0]
    assert filename.startswith('游戏素材/')
    assert (m.FB.files/filename).read_bytes()==WEBM
    assert manager.get(endpoint(v)).status_code==200
    assert other.delete(endpoint(v)).status_code==404
    assert manager.delete(endpoint(v)).status_code==200
    assert manager.get('/api/admin/pmv/sources').json()==[]
    assert manager.get(f'/api/media/{rid}').status_code==404


def test_pmv_filters_and_validation(site):
    m,c,_=site; uid=account(c)
    payload={'requestId':secrets.token_hex(16),'kind':'pmv','title':'高光'}
    assert c.post('/api/works',json=payload).status_code==200
    admin(m,c)
    a=create(c,'pmv',**fields(uid)); rid=add(m,c,a,WEBM,'highlight.webm')
    assert update(c,a,[rid]).status_code==400
    bad=fields(uid);bad['game_date']='2026-02-30'
    assert update(c,a,[rid],**bad).status_code==400
    r=update(c,a,[rid],**fields(uid));assert r.status_code==200,r.text
    a=r.json();assert a['badge']=='' and a['category']=='PMV专区'
    b=create(c,'pmv',**fields(uid)); bid=add(m,c,b,WEBM,'next.webm')
    second=fields(uid);second.update(game_map='隐世修所',game_mode='极速模式',game_date='2026-10-15')
    assert update(c,b,[bid],**second).status_code==200
    g=guest(m)
    assert [v['workId'] for v in g.get('/api/pmv').json()['items']]==[b['workId'],a['workId']]
    for params in ({'date':'2026-10-16'},{'map':'亚海悬城'},{'mode':'竞技模式'},{'player':str(uid),'map':'亚海悬城'}):
        assert [v['workId'] for v in g.get('/api/pmv',params=params).json()['items']]==[a['workId']]
    assert g.get('/api/pmv?map=不存在').json()['items']==[]
    assert g.get(f'/api/media/{rid}').status_code==200
    catalog=g.get('/api/catalog',params={'category':'PMV专区','kind':'video'}).json()
    assert catalog['total']==2 and 'PMV专区' in catalog['categories']
    assert c.get('/rss.xml').text.count('<item>')==2
    assert c.delete(endpoint(a)).status_code==200
    assert c.get('/rss.xml').text.count('<item>')==1
    assert len(g.get('/api/pmv').json()['items'])==1
