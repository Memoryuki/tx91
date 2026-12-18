"""30-day trash expiry and three-snapshot retention. Caller holds job.lock."""
import json
import re
import shutil
import sqlite3
import time
from pathlib import Path
from backend.storage_paths import safe_file

DAYS = 30 * 86400


def connect(path):
    c = sqlite3.connect(path, timeout=30)
    c.row_factory = sqlite3.Row
    return c


def forget(c, key):
    for table in ('comment_likes','comment_reports'):
        c.execute('DELETE FROM '+table+' WHERE comment_id IN (SELECT id FROM comments WHERE target=?)',(key,))
    c.execute('DELETE FROM comments WHERE target=?',(key,))
    ident=key[1:].split(':',1)[0]
    c.execute('DELETE FROM publication_events WHERE entity=? AND target=? AND signature=?',(key[0],int(ident),key.split(':',1)[1] if ':' in key else ''))


def expire(store, now=None):
    now = time.time() if now is None else now
    c = connect(store.data/'data.db')
    try:
        c.executescript('''CREATE TABLE IF NOT EXISTS expired_files(filename TEXT PRIMARY KEY,storage TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS expired_contents(id INTEGER PRIMARY KEY,created REAL NOT NULL);''')
        c.execute('BEGIN IMMEDIATE')
        # The same transaction blocks restoration before any filesystem deletion.
        c.execute('UPDATE contents SET purging=1 WHERE deleted_at>0 AND deleted_at<=?',(now-DAYS,))
        c.execute('UPDATE resources SET purging=1 WHERE (deleted_at>0 AND deleted_at<=?) OR EXISTS(SELECT 1 FROM contents c WHERE c.id=resources.parent_id AND c.domain=resources.parent_kind AND c.purging=1)',(now-DAYS,))
        rows=c.execute('SELECT * FROM resources WHERE purging=1').fetchall()
        contents=c.execute('SELECT * FROM contents WHERE purging=1').fetchall()
        c.executemany('INSERT OR IGNORE INTO expired_files VALUES(?,?)',[(r['filename'],r['storage']) for r in rows])
        c.executemany('INSERT OR IGNORE INTO expired_contents VALUES(?,?)',[(r['id'],r['created']) for r in contents])
        c.commit()
        for r in rows:
            base=store.originals if r['storage']=='filebrowser' else store.data/'files'
            safe_file(base,r['filename']).unlink(missing_ok=True)
            if not r['parent_kind']:forget(c,'r'+str(r['id'])+':'+r['filename'])
            c.execute('DELETE FROM resources WHERE id=? AND filename=? AND purging=1',(r['id'],r['filename']))
            c.execute("UPDATE uploads SET status='cancelled',resource_id=NULL WHERE filename=? AND status='completed'",(r['filename'],))
            for table in ('previews','playback','thumbnails'):
                old=c.execute('SELECT filename FROM '+table+' WHERE resource_id=?',(r['id'],)).fetchone()
                c.execute('DELETE FROM '+table+' WHERE resource_id=?',(r['id'],))
                # Thumbnail filenames may be shared and a new cover writes its file before
                # inserting the DB reference. Do not race that writer; snapshots exclude orphans.
                if table!='thumbnails' and old and old['filename'] and not c.execute('SELECT 1 FROM '+table+' WHERE filename=?',(old['filename'],)).fetchone():
                    safe_file(store.data/table,old['filename']).unlink(missing_ok=True)
            c.commit()
        for r in contents:
            forget(c,('w' if r['domain']=='work' else 'm')+str(r['id']))
            c.execute('DELETE FROM contents WHERE id=? AND purging=1',(r['id'],))
        if rows or contents:
            c.execute("INSERT INTO audit(actor,action,target,created) VALUES(0,'trash-expired',?,?)",(str(len(rows))+' files / '+str(len(contents))+' contents',now))
        c.commit()
        return len(rows)
    finally:
        c.close()


def scrub(store, folder, expired_files, expired_contents):
    """Rewrite only an offline snapshot; interrupted rewrites are recoverable on next run."""
    from backend.backups import atomic_json, digest
    manifest=json.loads((folder/'manifest.json').read_text())
    c=connect(folder/'data.db')
    try:
        rows=c.execute('SELECT id,filename,storage,parent_kind FROM resources').fetchall()
        removed=[r for r in rows if (r['filename'],r['storage']) in expired_files]
        for r in removed:
            if not r['parent_kind']:forget(c,'r'+str(r['id'])+':'+r['filename'])
            c.execute('DELETE FROM resources WHERE id=? AND filename=?',(r['id'],r['filename']))
            c.execute("UPDATE uploads SET status='cancelled',resource_id=NULL WHERE filename=?",(r['filename'],))
            for table in ('previews','playback','thumbnails'):
                c.execute('DELETE FROM '+table+' WHERE resource_id=?',(r['id'],))
        for ident,created in expired_contents:
            row=c.execute('SELECT domain FROM contents WHERE id=? AND created=?',(ident,created)).fetchone()
            if row:forget(c,('w' if row['domain']=='work' else 'm')+str(ident))
            c.execute('DELETE FROM contents WHERE id=? AND created=?',(ident,created))
        thumbs={r[0] for r in c.execute('SELECT filename FROM thumbnails WHERE resource_id IN (SELECT id FROM resources)')}
        c.commit()
        c.execute('VACUUM')
        if c.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('备份数据损坏')
    finally:c.close()
    for name in list(manifest['files']):
        match=(name.removeprefix('originals/'),'filebrowser') if name.startswith('originals/') else (name.removeprefix('data/files/'),'local') if name.startswith('data/files/') else None
        # Local storage has historically used both empty and local storage labels.
        expired=match and any(f==match[0] and (s=='filebrowser')==(match[1]=='filebrowser') for f,s in expired_files)
        if expired or (name.startswith('data/thumbnails/') and Path(name).name not in thumbs):del manifest['files'][name]
    manifest['database']={'sha256':digest(folder/'data.db'),'size':(folder/'data.db').stat().st_size}
    manifest['verified']=0
    atomic_json(folder/'manifest.json',manifest)
    store.verify(folder.name)


def retain(store, count=3):
    c=connect(store.data/'data.db')
    try:
        tables={r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        files={(r[0],r[1]) for r in c.execute('SELECT * FROM expired_files')} if 'expired_files' in tables else set()
        contents=[tuple(r) for r in c.execute('SELECT * FROM expired_contents')] if 'expired_contents' in tables else []
    finally:c.close()
    items=[x for x in store.items() if x.get('verified')]
    keep={x['id'] for x in items[:count]}
    if not keep:raise ValueError('没有可用备份，停止清理')
    # Verify retained copies before discarding any old recovery point.
    for name in keep:
        if files or contents:scrub(store,store.name(name),files,contents)
        else:store.verify(name)
    for folder in (store.root/'snapshots').iterdir():
        if folder.name not in keep and re.fullmatch(r'\d{8}-\d{6}-[a-f0-9]{8}',folder.name) and not folder.is_symlink():shutil.rmtree(folder)
    collect(store)


def collect(store):
    referenced=set()
    for folder in (store.root/'snapshots').iterdir():
        manifest=json.loads((folder/'manifest.json').read_text())
        referenced.update(v['sha256'] for v in manifest['files'].values())
    for obj in (store.root/'objects').iterdir():
        if re.fullmatch('[a-f0-9]{64}',obj.name) and obj.name not in referenced and not obj.is_symlink():obj.unlink()


def mirror_prune(local, external):
    """Called only after UUID validation, full copy, and external read-back verification."""
    for folder in (external/'snapshots').iterdir():
        if re.fullmatch(r'\d{8}-\d{6}-[a-f0-9]{8}',folder.name) and not (local/'snapshots'/folder.name).exists() and not folder.is_symlink():shutil.rmtree(folder)
    class Remote:root=external
    collect(Remote())
