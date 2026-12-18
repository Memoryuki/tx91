"""Only root files and the dedicated game-source folder are managed paths."""
from pathlib import Path

GAME_FOLDER = '游戏素材'


def safe_file(base, name):
    if not isinstance(name, str) or not name or '\\' in name:
        raise ValueError('文件路径无效')
    parts = name.split('/')
    if any(p in ('', '.', '..') for p in parts) or (len(parts) != 1 and not (len(parts) == 2 and parts[0] == GAME_FOLDER)):
        raise ValueError('文件路径无效')
    path = Path(base)
    for part in parts:
        path = path / part
        if path.is_symlink():
            raise ValueError('文件路径无效')
    return path


def upload_name(c, typ, cid, name):
    if typ:
        row = c.execute('SELECT kind FROM contents WHERE domain=? AND id=?', (typ, cid)).fetchone()
        if row and row['kind'] == 'game_source':
            return GAME_FOLDER + '/' + name
    return name
