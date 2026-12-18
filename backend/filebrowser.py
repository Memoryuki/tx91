"""Server-only adapter for the FileBrowser Quantum 2.1 session-bound upload API."""
import hashlib
import json
import os
import threading
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, build_opener, ProxyHandler, HTTPRedirectHandler

from fastapi import HTTPException
from backend.storage_paths import safe_file


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class FileBrowser:
    def __init__(self, secret_path, files):
        self.secret_path = secret_path
        self.files = Path(files)
        self.enabled = bool(secret_path)
        self.source = 'TX91资源'
        self.container_root = '/tx91'
        self.base = 'http://127.0.0.1:8080'
        self.token = ''
        self.token_until = 0
        self.login_retry_after = 0
        self.lock = threading.RLock()
        # Never send credentials/chunks through an ambient outbound proxy.
        self.opener = build_opener(ProxyHandler({}), NoRedirect())

    def _login(self):
        if time.monotonic() < self.login_retry_after:
            raise HTTPException(502, '文件存储服务暂时不可用，请稍后重试')
        self.login_retry_after = time.monotonic() + 30
        secret = json.loads(Path(self.secret_path).read_text())
        request = Request(self.base + '/api/auth/login?' + urlencode({'username': secret['username']}),
                          method='POST', data=b'', headers={'X-Password': quote(secret['password'], safe='')})
        with self.opener.open(request, timeout=15) as response:
            self.token = response.read(16384).decode().strip().strip('"')
        self.token_until = time.monotonic() + 3600
        self.login_retry_after = 0

    def call(self, method, name, data=None, headers=None):
        if not self.enabled:
            raise HTTPException(503, '分片上传暂不可用')
        with self.lock:
            try:
                for attempt in range(2):
                    if not self.token or time.monotonic() >= self.token_until:
                        self._login()
                    auth_headers = {'Authorization': 'Bearer ' + self.token, **(headers or {})}
                    request = Request(self.base + '/api/resources?' + urlencode({'source': self.source, 'path': '/' + name}),
                                      data=data, method=method, headers=auth_headers)
                    try:
                        with self.opener.open(request, timeout=60) as response:
                            response.read(16384)
                        return
                    except HTTPError as exc:
                        status = exc.code
                        exc.close()
                        if status == 401 and attempt == 0:
                            self.token = ''
                            continue
                        if method == 'DELETE' and status == 404:
                            return
                        raise HTTPException(502, '文件存储服务暂时不可用，请保留文件后重试') from None
            except (HTTPError, URLError, OSError, ValueError, KeyError):
                # Do not echo upstream messages/URLs/credentials into public responses or logs.
                raise HTTPException(502, '文件存储服务暂时不可用，请保留文件后重试') from None

    def open_download(self, name, headers=None):
        """Open a server-authenticated native download; caller must close the stream."""
        self.path(name)
        if not self.enabled:
            raise HTTPException(503, '文件存储服务暂不可用')
        forwarded = {k: v for k, v in (headers or {}).items() if k in ('Range', 'If-Range')}
        with self.lock:
            try:
                for attempt in range(2):
                    if not self.token or time.monotonic() >= self.token_until:
                        self._login()
                    url = self.base + '/api/resources/download?' + urlencode({'source': self.source, 'file': '/' + name})
                    request = Request(url, headers={'Authorization': 'Bearer ' + self.token, **forwarded})
                    try:
                        return self.opener.open(request, timeout=60)
                    except HTTPError as exc:
                        if exc.code == 416:
                            return exc
                        status = exc.code
                        exc.close()
                        if status == 401 and attempt == 0:
                            self.token = ''
                            continue
                        raise HTTPException(502, 'FileBrowser下载失败，请稍后重试') from None
            except (HTTPError, URLError, OSError, ValueError, KeyError):
                raise HTTPException(502, 'FileBrowser暂时无法下载，请稍后重试') from None

    def upload_session(self, name):
        # Resource names are server-generated and unique. A deterministic session
        # survives TX91/FB restarts and lost replies without exposing credentials.
        return hashlib.sha256((self.container_root + '/' + name).encode()).hexdigest()

    def partial_name(self, name):
        real_path = self.container_root + '/' + name
        bound_path = real_path.encode() + b'\x00' + self.upload_session(name).encode()
        suffix = hashlib.md5(bound_path, usedforsecurity=False).hexdigest()
        return name + '.' + suffix + '.uploading.tmp'

    def path(self, name):
        try:
            return safe_file(self.files, name)
        except ValueError:
            raise HTTPException(410, '资源文件不可访问') from None

    def write(self, name, offset, total, content):
        target = self.path(name)
        if not target.parent.is_dir():
            raise HTTPException(503, '素材目录尚未配置，请联系管理员')
        # The final FB reply may be lost after rename. Reconcile only identical bytes.
        if target.is_symlink():
            raise HTTPException(409, '资源文件不可访问')
        if target.is_file():
            with target.open('rb') as stream:
                stream.seek(offset)
                matches = target.stat().st_size == total and stream.read(len(content)) == content
                os.fsync(stream.fileno())
            if not matches:
                raise HTTPException(409, '原片状态不一致，请取消后重新上传')
            self._sync_directory(target.parent)
            return
        self.call('POST', name, content, {'Content-Type': 'application/octet-stream',
                  'X-File-Chunk-Offset': str(offset), 'X-File-Total-Size': str(total),
                  'X-File-Upload-Session': self.upload_session(name)})
        # Confirm persisted bytes before advancing TX91's durable offset. A retry safely
        # rewrites the same FB offset, including after either service restarts.
        persisted = target if target.is_file() else self.path(self.partial_name(name))
        try:
            if persisted.is_symlink():
                raise OSError('invalid path')
            with persisted.open('rb') as stream:
                stream.seek(offset)
                matches = stream.read(len(content)) == content
                os.fsync(stream.fileno())
            if target.is_file():
                self._sync_directory(target.parent)
            if not matches:
                raise OSError('chunk mismatch')
        except OSError:
            raise HTTPException(502, '分片尚未完整保存，请重试') from None

    def _sync_directory(self, parent=None):
        directory_fd = os.open(parent or self.files, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)

    def remove(self, name):
        path = self.path(name)
        self.call('DELETE', name)
        if path.exists() or path.is_symlink():
            raise HTTPException(502, '文件清理尚未完成，请稍后重试')
        self._sync_directory(path.parent)

    def discard(self, name):
        # Temporary names are computed by this adapter, never supplied by the browser.
        for candidate in (name, self.partial_name(name)):
            if self.path(candidate).exists():
                self.remove(candidate)
