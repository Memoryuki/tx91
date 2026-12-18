from io import BytesIO
from PIL import Image
from fastapi.testclient import TestClient
from backend.test_large_upload import site, account
from backend.test_content import create, add, update, endpoint


def png():
    out=BytesIO(); Image.new('RGB',(1600,1000),'orange').save(out,'PNG'); return out.getvalue()


def test_privacy_ownership_and_password(site):
    m,c,_=site; uid=account(c)
    other=TestClient(m.app,base_url='https://testserver'); account(other,'other')
    data=dict(username='新名字',bio='hello',phone='123456',email='private@example.test',student='s123',visibility=['email'],custom=[dict(label='专业',value='CS',public=True),dict(label='秘密',value='no',public=False)])
    assert c.put('/api/profile',json=data).status_code==200
    public=other.get('/api/users/'+str(uid)).json()['profile']
    assert public['username']=='新名字' and public['email']==data['email']
    assert 'phone' not in public and 'student' not in public and len(public['custom'])==1
    assert 'password_hash' not in public and 'visibility' not in public
    assert c.get('/api/profile').json()['phone']=='123456'
    data['user_id']=uid
    assert other.put('/api/profile',json={**data,'username':'other-new'}).status_code==200
    assert c.get('/api/profile').json()['username']=='新名字'
    assert other.put('/api/users/'+str(uid),json=data).status_code==405
    old=TestClient(m.app,base_url='https://testserver'); assert old.post('/api/auth/login',json={'username':'新名字','password':'x'}).status_code==200
    assert c.post('/api/profile/password',json=dict(current='wrong',password='y',confirm='y')).status_code==400
    assert c.post('/api/profile/password',json=dict(current='x',password='y',confirm='y')).status_code==200
    assert old.get('/api/auth/me').json()['user'] is None
    assert c.get('/api/auth/me').json()['user']['id']==uid
    assert c.post('/api/profile/avatar',content=b'<svg/>').status_code==400
    assert c.post('/api/profile/avatar',content=b'x'*(2*1024*1024+1)).status_code==413
    avatar=c.post('/api/profile/avatar',content=png()).json()['avatarUrl']
    assert other.get(avatar).headers['content-type']=='image/webp'
    assert other.post('/api/profile/avatar',content=png(),headers={'Origin':'https://evil.test'}).status_code==403


def test_thumbnail_visibility_legacy_edit_and_manual_cover(site):
    m,c,_=site; uid=account(c); other=TestClient(m.app,base_url='https://testserver'); account(other,'other')
    v=create(c); rid=add(m,c,v,png()); m.thumbnail_batch()
    detail=c.get(endpoint(v)).json(); asset=detail['allAssets'][0]; url=asset['thumbnailUrl']
    assert url and len(c.get(url).content)<50000
    assert other.get(url).status_code==404
    assert other.get('/api/users/'+str(uid)).json()['resources']==[]
    published=update(c,v,[rid]).json(); assert published['username']=='owner'
    response=other.get(url); assert response.status_code==200 and response.headers['cache-control']=='private, no-cache'
    assert other.get(url,headers={'If-None-Match':response.headers['etag']}).status_code==304
    assert other.post('/api/resources/'+str(rid)+'/cover',content=png()).status_code==404
    assert c.post('/api/resources/'+str(rid)+'/cover',content=png()).status_code==200
    assert other.put('/api/resources/'+str(rid),json=dict(title='hack')).status_code==404
    # Old single-file metadata can be edited only by its owner.
    r=c.post('/api/upload',data={'title':'legacy'},files={'file':('old.png',png(),'image/png')}); assert r.status_code==200
    old=r.json()['id']
    assert other.put('/api/resources/'+str(old),json={'title':'hack'}).status_code==404
    assert c.put('/api/resources/'+str(old),json={'title':'updated','desc':'description','category':'test'}).status_code==200
    assert any(r['title']=='updated' for r in other.get('/api/users/'+str(uid)).json()['resources'])


def test_multiline_profile_roundtrip_and_public_allowlist(site):
    m,c,_=site;uid=account(c)
    payload=dict(username='多行资料',bio='第一行\n第二行',phone='123',email='private@example.test',student='private',visibility=[],custom=[dict(label='介绍',value='项目一\n项目二\n<script>只作文字</script>',public=True),dict(label='私密',value='不公开\n第二行',public=False)])
    response=c.put('/api/profile',json=payload)
    assert response.status_code==200,response.text
    private=c.get('/api/profile').json()
    assert private['bio']==payload['bio'] and private['custom']==payload['custom']
    public=TestClient(m.app,base_url='https://testserver').get('/api/users/'+str(uid)).json()['profile']
    assert public['bio']==payload['bio'] and public['custom']==payload['custom'][:1]
    assert 'phone' not in public and 'email' not in public and 'student' not in public
    assert c.put('/api/profile',json={**payload,'custom':[dict(label='介绍',value='x'*501,public=True)]}).status_code==400
    assert c.get('/api/profile').json()['custom']==payload['custom']
