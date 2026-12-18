"""SQLite-consistent snapshots with content-addressed original files; no live restore."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import threading
import time

from fastapi import HTTPException, Request


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda:f.read(1024*1024),b''):
            h.update(block)
    return h.hexdigest()


def atomic_json(path, data):
    tmp = path.with_suffix('.tmp-'+secrets.token_hex(4))
    with tmp.open('x') as f:
        json.dump(data,f,ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp,path)


class Store:
    def __init__(self, data, originals, source):
        self.data, self.originals, self.source = Path(data), Path(originals), Path(source)
        self.root = self.data/'backups'
        self.root.mkdir(mode=0o700,exist_ok=True)
        (self.root/'objects').mkdir(exist_ok=True)
        (self.root/'snapshots').mkdir(exist_ok=True)

    def room(self, amount, destination=None):
        reserved = 0
        if (self.data/'data.db').is_file():
            c = sqlite3.connect('file:'+str(self.data/'data.db')+'?mode=ro',uri=True)
            try:
                if c.execute("SELECT 1 FROM sqlite_master WHERE name='uploads'").fetchone():
                    reserved = c.execute("SELECT coalesce(sum(size-received),0) FROM uploads WHERE status IN ('uploading','finalizing','cleanup')").fetchone()[0]
            finally:
                c.close()
        disk = Path(destination).parent if destination else self.root
        while not disk.exists():
            disk = disk.parent
        if shutil.disk_usage(disk).free < amount + reserved + 2*1024**3:
            raise ValueError('备份空间不足，需保留上传余量和至少2GiB空间')

    def put(self, source):
        if not source.is_file() or source.is_symlink():
            raise ValueError('备份源文件缺失或不是普通文件')
        sha = digest(source)
        dest = self.root/'objects'/sha
        if not dest.exists():
            self.room(source.stat().st_size)
            temp = dest.with_suffix('.tmp-'+secrets.token_hex(4))
            try:
                with source.open('rb') as src, temp.open('xb') as out:
                    shutil.copyfileobj(src,out,1024*1024)
                    out.flush()
                    os.fsync(out.fileno())
                if digest(temp)!=sha:
                    raise ValueError('备份期间原文件发生改变，请重试')
                os.replace(temp,dest)
            finally:
                temp.unlink(missing_ok=True)
        if dest.is_symlink() or digest(dest)!=sha:
            raise ValueError('备份对象校验失败')
        return {'sha256':sha,'size':source.stat().st_size}

    def name(self, name):
        if not re.fullmatch(r'\d{8}-\d{6}-[a-f0-9]{8}',name):
            raise ValueError('备份编号无效')
        return self.root/'snapshots'/name

    def create(self):
        name = time.strftime('%Y%m%d-%H%M%S')+'-'+secrets.token_hex(4)
        snapshot = self.name(name)
        snapshot.mkdir(mode=0o700)
        try:
            source = sqlite3.connect('file:'+str(self.data/'data.db')+'?mode=ro',uri=True)
            dest = sqlite3.connect(snapshot/'data.db')
            try:
                source.backup(dest)
                if dest.execute('PRAGMA integrity_check').fetchone()[0]!='ok':
                    raise ValueError('数据库完整性检查失败')
            finally:
                source.close(); dest.close()
            db = sqlite3.connect(snapshot/'data.db')
            db.row_factory = sqlite3.Row
            files = {}
            try:
                for row in db.execute('SELECT * FROM resources'):
                    filename = row['filename']
                    from backend.storage_paths import safe_file
                    base = self.originals if row['storage']=='filebrowser' else self.data/'files'
                    item = self.put(safe_file(base, filename))
                    if row['sha256'] and row['sha256']!=item['sha256']:
                        raise ValueError('文件与上传时不一致')
                    files[('originals/' if row['storage']=='filebrowser' else 'data/files/')+filename] = item
                # Preserve private service access and non-regenerable custom covers/avatars.
                thumbs={r[0] for r in db.execute('SELECT filename FROM thumbnails WHERE resource_id IN (SELECT id FROM resources)')}
                for folder in ('avatars','thumbnails'):
                    base = self.data/folder
                    if base.exists():
                        for path in base.rglob('*'):
                            if path.is_file() and not path.is_symlink() and (folder!='thumbnails' or path.name in thumbs):
                                files['data/'+str(path.relative_to(self.data))] = self.put(path)
                credential = self.data/'filebrowser-account.json'
                if credential.exists():
                    files['data/filebrowser-account.json'] = self.put(credential)
                for pattern in ('AGENTS.md','README.md','tools/tx91-backup.*','tools/rewrite-release-history.py','*.html','css/*.css','js/*.js','assets/**/*','backend/*.py','backend/*.md','backend/release-history.json','backend/requirements*'):
                    for path in self.source.glob(pattern):
                        if path.is_file():
                            files['source/'+str(path.relative_to(self.source))] = self.put(path)
            finally:
                db.close()
            manifest = {'id':name,'created':time.time(),'files':files,'database':{'sha256':digest(snapshot/'data.db'),'size':(snapshot/'data.db').stat().st_size},'verified':0}
            atomic_json(snapshot/'manifest.json',manifest)
            check = self.root/('restore-check-'+name)
            try:
                self.verify(name,check)
                restored = sqlite3.connect('file:'+str(check/'data/data.db')+'?mode=ro',uri=True)
                try:
                    for filename, storage in restored.execute('SELECT filename,storage FROM resources'):
                        base = check/'originals' if storage=='filebrowser' else check/'data/files'
                        if not (base/filename).is_file():
                            raise ValueError('备份缺少资源文件')
                finally:
                    restored.close()
            finally:
                if check.exists():
                    shutil.rmtree(check)
            return name
        except BaseException:
            # Incomplete snapshots remain visibly incomplete; never touch source data.
            raise

    def verify(self, name, restore=None):
        folder = self.name(name)
        manifest = json.loads((folder/'manifest.json').read_text())
        if digest(folder/'data.db')!=manifest['database']['sha256']:
            raise ValueError('备份数据库校验失败')
        c = sqlite3.connect('file:'+str(folder/'data.db')+'?mode=ro',uri=True)
        try:
            if c.execute('PRAGMA integrity_check').fetchone()[0]!='ok':
                raise ValueError('备份数据库完整性失败')
        finally:
            c.close()
        if restore:
            restore = Path(restore)
            self.room(sum(item['size'] for item in manifest['files'].values())+manifest['database']['size'],restore)
            # Refuse any existing destination; never overwrite a running installation.
            restore.mkdir(mode=0o700,parents=True,exist_ok=False)
            (restore/'data').mkdir()
            shutil.copy2(folder/'data.db',restore/'data/data.db')
        for relative, meta in manifest['files'].items():
            path = Path(relative)
            if path.is_absolute() or '..' in path.parts or path.parts[0] not in ('data','originals','source') or not re.fullmatch('[a-f0-9]{64}',meta['sha256']):
                raise ValueError('备份清单路径无效')
            obj = self.root/'objects'/meta['sha256']
            if obj.is_symlink() or digest(obj)!=meta['sha256'] or obj.stat().st_size!=meta['size']:
                raise ValueError('备份文件校验失败')
            if restore:
                output = restore/path
                output.parent.mkdir(parents=True,exist_ok=True)
                shutil.copy2(obj,output)
                if digest(output)!=meta['sha256']:
                    raise ValueError('恢复读回校验失败')
        manifest['verified'] = time.time()
        atomic_json(folder/'manifest.json',manifest)
        return name

    def items(self):
        out = []
        for folder in sorted((self.root/'snapshots').iterdir(),reverse=True):
            try:
                d = json.loads((folder/'manifest.json').read_text())
                out.append({'id':folder.name,'created':d['created'],'verified':d['verified'],'files':len(d['files']),'bytes':sum(f['size'] for f in d['files'].values())+d['database']['size']})
            except (ValueError,OSError,KeyError):
                out.append({'id':folder.name,'error':'备份未完成，请检查后重试'})
        return sorted(out,key=lambda item:(item.get('created',0),item['id']),reverse=True)

    def run(self, action='create', name='', restore=None):
        with (self.root/'job.lock').open('a') as lock:
            try:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            except BlockingIOError:
                raise ValueError('已有备份任务运行中') from None
            atomic_json(self.root/'job.json',{'status':'running','action':action,'started':time.time()})
            try:
                if action=='create':
                    from backend.retention import expire, retain
                    expire(self)
                    result=self.create()
                    retain(self)
                else:
                    result=self.verify(name,restore)
                atomic_json(self.root/'job.json',{'status':'complete','action':action,'id':result,'finished':time.time()})
                return result
            except Exception as e:
                atomic_json(self.root/'job.json',{'status':'error','action':action,'finished':time.time(),'error':'备份未完成，请稍后重试'})
                raise e


def install(app, core):
    store = Store(core.DATA,core.FB.files,core.ROOT)
    core.backup_store = store
    gate = threading.Lock()

    @app.get('/api/admin/backups')
    def backups(request: Request):
        core.require_admin(request)
        state = {}
        for key in ('job','external'):
            try:
                state[key] = json.loads((store.root/(key+'.json')).read_text())
            except (ValueError,OSError):
                state[key] = {'status':'unknown'}
        # A previous process may have stopped mid-job. The OS lock is authoritative.
        with (store.root/'job.lock').open('a') as lock:
            try:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                if state['job'].get('status')=='running' and not gate.locked():
                    state['job']['status']='interrupted'
            except BlockingIOError:
                state['job']['status']='running'
        return {'items':store.items(),**state,'policy':'每天21:48自动备份，保留最近3份。'}

    @app.post('/api/admin/backups')
    async def start(request: Request):
        u = core.require_admin(request)
        try:
            data = await request.json()
        except ValueError:
            raise HTTPException(400,'请求格式错误') from None
        if not isinstance(data,dict) or data.get('action') not in ('create','verify'):
            raise HTTPException(400,'操作无效')
        action, name = data['action'],data.get('id','')
        if action=='verify':
            try:
                store.name(name)
            except (ValueError,TypeError):
                raise HTTPException(400,'备份编号无效') from None
        if not gate.acquire(False):
            raise HTTPException(409,'已有任务运行中')
        def worker():
            try:
                store.run(action,name)
            except Exception:
                pass  # Durable job.json reports bounded errors without exposing paths/secrets.
            finally:
                gate.release()
        with core.db() as c:
            core.audit(c,u['id'],'backup-'+action,name)
        threading.Thread(target=worker,daemon=True).start()
        return {'ok':True,'status':'queued'}

    @app.delete('/api/admin/backups/{name}')
    def remove(name: str, request: Request):
        u = core.require_admin(request)
        try:
            folder = store.name(name)
        except ValueError:
            raise HTTPException(400,'备份编号无效') from None
        if gate.locked():
            raise HTTPException(409,'任务运行中，不能删除')
        with (store.root/'job.lock').open('a') as lock:
            try:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            except BlockingIOError:
                raise HTTPException(409,'任务运行中，不能删除') from None
            if len([x for x in store.items() if x.get('verified') and x['id']!=name])<1:
                raise HTTPException(409,'至少保留一份已校验备份')
            if folder.is_dir() and not folder.is_symlink():
                shutil.rmtree(folder)
                from backend.retention import collect
                collect(store)
            with core.db() as c:
                core.audit(c,u['id'],'backup-delete',name)
        return {'ok':True}


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action',choices=['create','verify','restore'])
    parser.add_argument('--id',default='')
    parser.add_argument('--destination')
    args = parser.parse_args()
    if args.action=='restore' and not args.destination:
        parser.error('restore requires a new --destination')
    data = Path(os.environ['TX91_DATA_DIR'])
    store = Store(data,os.environ['TX91_FILEBROWSER_FILES'],Path(__file__).resolve().parent.parent)
    print(store.run('create' if args.action=='create' else 'verify',args.id,args.destination if args.action=='restore' else None))
