import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit
from backend.filebrowser import FileBrowser
from backend.test_large_upload import site, account
from backend.test_content import create, add, update, guest, WEBM
from backend.test_community import admin
from backend.test_pmv import fields


def test_source_download_uses_filebrowser_auth_range_and_private_acl(site, monkeypatch):
    m,c,_=site;uid=account(c);admin(m,c);(m.FB.files/'游戏素材').mkdir()
    v=create(c,'game_source',**fields(uid));rid=add(m,c,v,WEBM,'游戏.webm')
    assert update(c,v,[rid],**fields(uid)).status_code==200
    calls=[]
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):pass
        def do_GET(self):
            calls.append((self.path,dict(self.headers)))
            if self.headers.get('Authorization')!='Bearer internal-test-token':
                self.send_error(403);return
            data=WEBM;status=200
            if self.headers.get('Range')=='bytes=0-3':data=WEBM[:4];status=206
            if self.headers.get('Range')=='bytes=999-':
                self.send_response(416);self.send_header('Content-Range',f'bytes */{len(WEBM)}');self.end_headers();return
            self.send_response(status);self.send_header('Content-Length',str(len(data)));self.send_header('Accept-Ranges','bytes')
            self.send_header('X-Private-Upstream','not-for-browser')
            if status==206:self.send_header('Content-Range',f'bytes 0-3/{len(WEBM)}')
            self.end_headers();self.wfile.write(data)
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler);worker=threading.Thread(target=server.serve_forever,daemon=True);worker.start()
    monkeypatch.setattr(m.FB,'base',f'http://127.0.0.1:{server.server_port}')
    monkeypatch.setattr(m.FB,'token','internal-test-token');monkeypatch.setattr(m.FB,'token_until',time.monotonic()+1000)
    monkeypatch.setattr(m.FB,'open_download',FileBrowser.open_download.__get__(m.FB))
    try:
        url=f'/api/download/{rid}'
        assert guest(m).get(url).status_code==404 and not calls
        assert c.head(url).status_code==200
        assert c.get('/api/admin/pmv/sources').json()[0]['assets'][0]['adminDownloaded'] is False
        bad=c.get(url,headers={'Range':'bytes=999-'})
        assert bad.status_code==416 and bad.headers['content-range']==f'bytes */{len(WEBM)}'
        assert c.get('/api/admin/pmv/sources').json()[0]['assets'][0]['adminDownloaded'] is False
        partial=c.get(url,headers={'Range':'bytes=0-3','If-Range':'etag'})
        assert partial.status_code==206 and partial.content==WEBM[:4]
        response=c.get(url);assert response.status_code==200 and response.content==WEBM
        assert response.headers['content-type']=='application/octet-stream'
        assert 'filename*=' in response.headers['content-disposition']
        assert 'x-private-upstream' not in response.headers
        for path,headers in calls:
            parsed=urlsplit(path);assert parsed.path=='/api/resources/download'
            assert parse_qs(parsed.query)['file'][0].startswith('/游戏素材/')
            assert headers['Authorization']=='Bearer internal-test-token'
            assert 'Cookie' not in headers
        assert calls[-2][1]['Range']=='bytes=0-3'
        assert c.get('/api/admin/pmv/sources').json()[0]['assets'][0]['adminDownloaded'] is True
    finally:
        server.shutdown();server.server_close();worker.join()
