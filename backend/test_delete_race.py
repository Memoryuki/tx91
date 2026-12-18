"""Deleting a stale resource must never delete a newly reused integer ID."""
from backend.test_large_upload import site, account, begin, chunk, finish  # noqa: F401


def test_delete_compare_and_swap_protects_reused_id(site, monkeypatch):
    m, c, _ = site
    owner = account(c)
    uid = begin(c, 3).json()['id']
    assert chunk(c, uid, b'old').status_code == 200
    rid = finish(m, c, uid)
    real_remove = m.FB.remove

    def concurrent_replacement(name):
        real_remove(name)
        with m.db() as conn:
            old = dict(conn.execute('SELECT * FROM resources WHERE id=?', (rid,)).fetchone())
            conn.execute('DELETE FROM resources WHERE id=?', (rid,))
            old.update(owner=owner+1, filename='replacement.txt', title='other owner')
            keys = list(old)
            conn.execute('INSERT INTO resources('+','.join(keys)+') VALUES('+','.join('?' for _ in keys)+')',
                         tuple(old[k] for k in keys))
        (m.FB.files/'replacement.txt').write_bytes(b'new')

    monkeypatch.setattr(m.FB, 'remove', concurrent_replacement)
    # Public deletion is now recoverable; exercise the retained low-level cleanup CAS.
    m.content_remove_asset(m.get_resource(rid)[0])
    with m.db() as conn:
        row = conn.execute('SELECT * FROM resources WHERE id=?', (rid,)).fetchone()
        assert row['owner'] == owner+1 and row['filename'] == 'replacement.txt'
    assert (m.FB.files/'replacement.txt').read_bytes() == b'new'
    assert c.get('/api/uploads/'+uid).json()['status'] == 'cancelled'
