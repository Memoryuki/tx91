import time
from backend.test_app import site,register  # noqa: F401
from backend.test_content import create,update
from backend.test_community import admin


def test_today_uses_publication_not_draft_creation(site):
    m,c=site;register(c);v=create(c,'article',body='正文')
    with m.db() as db:db.execute('UPDATE contents SET created=? WHERE id=?',(time.time()-3*86400,v['workId']))
    assert c.get('/api/catalog').json()['today']==0
    published=update(c,v,[]);assert published.status_code==200
    assert c.get('/api/catalog').json()['today']==1
    assert c.delete('/api/works/'+str(v['workId'])).status_code==200
    assert c.get('/api/catalog').json()['today']==0


def test_admin_resource_body_and_conflict(site):
    m,c=site;register(c);v=create(c,'article',body='原正文');v=update(c,v,[]).json()
    assert c.patch('/api/admin/resources/'+v['id'],json={}).status_code==403
    admin(m,c);rows=c.get('/api/admin/resources').json()['items'];r=rows[0]
    assert r['body']=='原正文' and r['owner']==v['owner']
    payload={'title':v['title'],'category':v['category'],'desc':v['desc'],'body':'更新正文'*3000,'version':r['version']}
    response=c.patch('/api/admin/resources/'+v['id'],json=payload);assert response.status_code==200,response.text
    assert c.get('/api/works/'+str(v['workId'])).json()['body']==payload['body']
    assert c.patch('/api/admin/resources/'+v['id'],json=payload).status_code==409
    c.delete('/api/works/'+str(v['workId']))
    assert c.get('/api/admin/resources').json()['total']==0
