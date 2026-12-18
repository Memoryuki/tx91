"""Game highlights and the private editing inbox; files use existing upload/retention."""
import time
import json
from fastapi import Request, HTTPException
from fastapi.responses import RedirectResponse, Response, StreamingResponse
from starlette.background import BackgroundTask
from urllib.parse import quote, urlencode


def install(app, core):
    with core.db() as c:
        if 'admin_downloaded_at' not in {r['name'] for r in c.execute('PRAGMA table_info(resources)')}:
            c.execute('ALTER TABLE resources ADD COLUMN admin_downloaded_at REAL NOT NULL DEFAULT 0')

    def record_download(row, request):
        if not row['parent_kind']:
            return
        u = core.user(request)
        if not u or not core.is_admin(u['id']):
            return
        with core.db() as c:
            c.execute("UPDATE resources SET admin_downloaded_at=? WHERE id=? AND EXISTS(SELECT 1 FROM contents WHERE id=resources.parent_id AND domain=resources.parent_kind AND kind='game_source')", (time.time(), row['id']))
    core.pmv_record_download = record_download

    def source_download(row, request):
        if row['storage'] != 'filebrowser' or not row['parent_kind']:
            return None
        with core.db() as c:
            parent = c.execute('SELECT kind FROM contents WHERE id=? AND domain=?', (row['parent_id'], row['parent_kind'])).fetchone()
        if not parent or parent['kind'] != 'game_source':
            return None
        # The ordinary download route has already applied the owner/admin ACL.
        upstream = core.FB.open_download(row['filename'], {key: request.headers[key] for key in ('Range', 'If-Range') if key in request.headers})
        status = upstream.status if hasattr(upstream, 'status') else upstream.code
        headers = {key: upstream.headers[key] for key in ('Content-Length','Content-Range','Accept-Ranges','ETag','Last-Modified') if key in upstream.headers}
        headers.update({'Content-Disposition': "attachment; filename*=UTF-8''" + quote(row['orig_name'], safe=''), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'})
        if status == 416:
            upstream.close()
            headers.pop('Content-Length', None)
            return Response(status_code=416, headers=headers)
        if status not in (200, 206):
            upstream.close()
            raise HTTPException(502, 'FileBrowser下载失败，请稍后重试')
        if request.method == 'HEAD':
            upstream.close()
            return Response(status_code=status, headers=headers, media_type='application/octet-stream')
        def chunks():
            try:
                while block := upstream.read(256*1024):
                    yield block
            finally:
                upstream.close()
        return StreamingResponse(chunks(), status_code=status, headers=headers, media_type='application/octet-stream', background=BackgroundTask(upstream.close))
    core.pmv_source_download = source_download

    @app.get('/pmv.html')
    def page(request: Request):
        query = {'category':'PMV专区'}
        for key in ('date','map','mode','player'):
            value = request.query_params.get(key, '')
            if value: query[key] = value[:50]
        return RedirectResponse('/?' + urlencode(query) + '#sections', status_code=308)

    @app.get('/api/pmv/players')
    def players(request: Request):
        core.require_admin(request)
        with core.db() as c:
            return [dict(r) for r in c.execute('SELECT id,username FROM users WHERE disabled=0 ORDER BY username')]

    @app.get('/api/pmv')
    def highlights(date: str='', map: str='', mode: str='', player: str=''):
        with core.db() as c:
            rows = c.execute("SELECT * FROM contents WHERE kind='pmv' AND status='published' AND deleted_at=0 ORDER BY created DESC,id DESC").fetchall()
            options = {key: sorted({r[key] for r in rows if r[key]}) for key in ('game_map','game_mode')}
            players = {r['player_id']: c.execute('SELECT username FROM users WHERE id=?',(r['player_id'],)).fetchone()[0] for r in rows}
            rows = [r for r in rows if all(not value or r[key]==value for key,value in (('game_date',date),('game_map',map),('game_mode',mode),('player_id',player))) ]
            return {'items':[core.content_view(c,r) for r in rows], 'options':options, 'players':players}

    @app.post('/api/admin/pmv/sources/{cid}/publish')
    def publish_source(cid: int, request: Request, data: dict):
        u = core.require_admin(request)
        version = data.get('version')
        if not isinstance(version, int) or isinstance(version, bool):
            raise HTTPException(400, '请重新载入素材后发布')
        with core.content_lock(cid), core.db() as c:
            c.execute('BEGIN IMMEDIATE')
            row = c.execute("SELECT * FROM contents WHERE id=? AND domain='work' AND deleted_at=0", (cid,)).fetchone()
            if not row:
                raise HTTPException(404, '素材不存在或已删除')
            # A lost reply may be retried, but never publishes a later revision.
            if row['kind']=='pmv' and row['status']=='published' and row['version']==version+1:
                return core.content_view(c, row)
            if row['kind']!='game_source' or row['status']!='submitted' or row['version']!=version:
                raise HTTPException(409, '素材已更新，请重新载入后发布')
            ids = json.loads(row['assets'])
            assets = c.execute("SELECT id FROM resources WHERE parent_kind='work' AND parent_id=? AND deleted_at=0 AND media_type LIKE 'video/%'", (cid,)).fetchall()
            if not ids or not set(ids).issubset({a['id'] for a in assets}):
                raise HTTPException(409, '素材文件不完整，请重新上传')
            now = time.time()
            c.execute("UPDATE contents SET kind='pmv',status='published',category='PMV专区',publication='direct',version=version+1,updated=? WHERE id=?", (now,cid))
            c.execute('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)', (u['id'],'pmv-publish','w'+str(cid),now))
            return core.content_view(c, c.execute('SELECT * FROM contents WHERE id=?', (cid,)).fetchone())

    @app.get('/api/admin/pmv/sources')
    def sources(request: Request):
        core.require_admin(request)
        with core.db() as c:
            rows = c.execute("SELECT * FROM contents WHERE kind='game_source' AND status='submitted' AND deleted_at=0 ORDER BY created DESC,id DESC").fetchall()
            result = []
            for row in rows:
                item = core.content_view(c, row)
                downloaded = {str(r['id']) for r in c.execute('SELECT id FROM resources WHERE parent_kind=? AND parent_id=? AND admin_downloaded_at>0', (row['domain'], row['id']))}
                for asset in item['assets']:
                    asset['adminDownloaded'] = str(asset['id']) in downloaded
                result.append(item)
            return result
