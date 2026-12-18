"""One-time, explicitly invoked release-note copy edit. Never import on startup."""
import argparse
import json
import sqlite3
import time
from pathlib import Path

p=argparse.ArgumentParser();p.add_argument('database',type=Path);p.add_argument('--publish',action='store_true');args=p.parse_args()
assert args.database.is_file()
notes=json.loads((Path(__file__).resolve().parents[1]/'backend/release-history.json').read_text())
c=sqlite3.connect(args.database,timeout=30)
try:
    c.execute('BEGIN IMMEDIATE')
    changed=0
    for note in notes:
        changed+=c.execute('UPDATE release_notes SET title=?,body=?,version=version+1,edited=? WHERE request_key=? AND (title!=? OR body!=?)',(note['title'],note['body'],time.time(),note['key'],note['title'],note['body'])).rowcount
    if args.publish:
        c.execute('INSERT OR IGNORE INTO release_notes(author,day,title,body,request_key,created) VALUES(0,?,?,?,?,?)',('2026-10-15','首页和管理后台优化','调整首页按钮布局，统一页面样式和成员风采入口。\n新增随机热搜、合集数量和播放量，悬停视频卡片可看时长。\n管理后台增加图表和账号管理，精简页面提示。\n回收站满30天自动清理；每天自动备份，保留最近3份。','release-20261015-ux-v1',time.time()))
    c.commit();print('Updated historical notes:',changed)
finally:c.close()
