import json
import sqlite3
import time
from backend.test_app import site, register, upload  # noqa: F401
from backend.test_content import create, update
from backend.retention import expire, DAYS


def test_expiry_boundary_and_shared_backup_bytes(site):
    m,c=site;register(c)
    one=upload(c,b'same-content').json()['id'];two=upload(c,b'same-content').json()['id']
    row,path=m.get_resource(one);_,kept=m.get_resource(two);store=m.backup_store
    store.run();assert c.delete('/api/resources/'+str(one)).status_code==200
    with m.db() as db:deleted=db.execute('SELECT deleted_at FROM resources WHERE id=?',(one,)).fetchone()[0]
    assert expire(store,deleted+DAYS-0.01)==0 and path.exists()
    assert expire(store,deleted+DAYS)==1 and not path.exists() and kept.exists()
    store.run()
    assert (store.root/'objects'/row['sha256']).read_bytes()==b'same-content'
    for item in store.items():
        manifest=json.loads((store.name(item['id'])/'manifest.json').read_text())
        assert 'data/files/'+row['filename'] not in manifest['files']
        assert any(k.startswith('data/files/') for k in manifest['files'])
        store.verify(item['id'])


def test_expired_article_removed_from_all_retained_databases(site):
    m,c=site;register(c);marker='expired-body-unique-marker-294810'
    v=create(c,'article',body=marker);v=update(c,v,[]).json();store=m.backup_store
    store.run();assert c.delete('/api/works/'+str(v['workId'])).status_code==200
    with m.db() as db:db.execute('UPDATE contents SET deleted_at=? WHERE id=?',(time.time()-DAYS-1,v['workId']))
    store.run()
    for item in store.items():
        path=store.name(item['id'])/'data.db';db=sqlite3.connect(path)
        assert not db.execute('SELECT 1 FROM contents WHERE id=?',(v['workId'],)).fetchone()
        db.close();assert marker.encode() not in path.read_bytes()
        store.verify(item['id'])
