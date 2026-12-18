import json
import time
import pytest
from backend.test_large_upload import site, account, begin, chunk
from backend.test_content import create, add, update, WEBM, endpoint
from backend.test_pmv import fields
from backend.storage_paths import safe_file
from backend.retention import DAYS
from backend.large_upload import CHUNK_BYTES


def test_game_folder_resume_cancel_backup_restore_and_expiry(site, tmp_path):
    m,c,_=site;uid=account(c)
    (m.FB.files/'游戏素材').mkdir()
    v=create(c,'game_source',**fields(uid))
    pending=begin(c,CHUNK_BYTES+1,'game.webm',targetType='work',targetId=v['workId']).json()
    assert chunk(c,pending['id'],WEBM+b'x'*(CHUNK_BYTES-len(WEBM))).status_code==200
    assert c.get('/api/uploads/'+pending['id']).json()['received']==CHUNK_BYTES
    assert list((m.FB.files/'游戏素材').glob('*.uploading.tmp'))
    assert c.delete('/api/uploads/'+pending['id']).status_code==200
    assert not list((m.FB.files/'游戏素材').iterdir())
    rid=add(m,c,v,WEBM,'video.webm')
    assert update(c,v,[rid],**fields(uid)).status_code==200
    row,path=m.get_resource(rid);store=m.backup_store
    assert path.parent.name=='游戏素材'
    name=store.run();restored=tmp_path/'restored';store.verify(name,restored)
    assert (restored/'originals'/row['filename']).read_bytes()==WEBM
    assert c.delete(endpoint(v)).status_code==200
    with m.db() as db:db.execute('UPDATE contents SET deleted_at=? WHERE id=?',(time.time()-DAYS-1,v['workId']))
    store.run()
    assert not path.exists()
    for item in store.items():
        store.verify(item['id'])
        manifest=json.loads((store.name(item['id'])/'manifest.json').read_text())
        assert 'originals/'+row['filename'] not in manifest['files']


def test_only_game_subdirectory_and_no_symlinks(tmp_path):
    root=tmp_path/'root';root.mkdir()
    for name in ('../x','/x','other/x','游戏素材/../x','游戏素材/sub/x','游戏素材//x','游戏素材\\x'):
        with pytest.raises(ValueError):safe_file(root,name)
    assert safe_file(root,'游戏素材/file.webm')==root/'游戏素材/file.webm'
    outside=tmp_path/'outside';outside.mkdir();(root/'游戏素材').symlink_to(outside,target_is_directory=True)
    with pytest.raises(ValueError):safe_file(root,'游戏素材/file.webm')
