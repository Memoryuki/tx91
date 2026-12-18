"""Compatibility checks for FileBrowser Quantum v2 session-bound chunks."""
import hashlib

from backend.filebrowser import FileBrowser


def test_session_and_partial_name_are_stable_across_adapter_restarts(tmp_path):
    first = FileBrowser(None, tmp_path)
    second = FileBrowser(None, tmp_path)
    name = '游戏素材/resource.bin'
    session = first.upload_session(name)
    assert len(session) == 64
    assert session == second.upload_session(name)
    assert session != first.upload_session('other.bin')
    suffix = hashlib.md5(('/tx91/' + name).encode() + b'\0' + session.encode(),
                         usedforsecurity=False).hexdigest()
    assert first.partial_name(name) == name + '.' + suffix + '.uploading.tmp'


def test_chunk_header_and_persistence_use_the_same_session(tmp_path, monkeypatch):
    adapter = FileBrowser(None, tmp_path)
    seen = []

    def native_chunk(method, name, data, headers):
        assert method == 'POST'
        seen.append(headers['X-File-Upload-Session'])
        adapter.path(adapter.partial_name(name)).write_bytes(data)

    monkeypatch.setattr(adapter, 'call', native_chunk)
    adapter.write('fixture.bin', 0, 100, b'first chunk')
    adapter.write('fixture.bin', 0, 100, b'first chunk')
    assert seen == [adapter.upload_session('fixture.bin')] * 2
