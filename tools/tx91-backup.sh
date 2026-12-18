#!/bin/bash
# TX91 only: verified local snapshot, UUID-pinned external incremental copy.
set -Eeuo pipefail
umask 077
export TX91_DATA_DIR=/home/aooster/homelab/apps/tx91-data
export TX91_FILEBROWSER_FILES=/home/aooster/homelab/apps/tx91-resources
readonly APP=/home/aooster/homelab/apps/tx91
readonly PYTHON="$APP/.venv/bin/python"
readonly MOUNT=/mnt/server-backup
readonly EXPECTED_UUID=6fb26c73-3ed8-4dc1-9c52-211b12daceff
readonly EXTERNAL="$MOUNT/backups/aooster-server/current/tx91"
cd "$APP"
state() {
  "$PYTHON" - "$1" "${2:-}" <<'PY'
import os,sys,time
from pathlib import Path
from backend.backups import atomic_json
root=Path(os.environ['TX91_DATA_DIR'])/'backups'
root.mkdir(mode=0o700,exist_ok=True)
atomic_json(root/'external.json',{'status':sys.argv[1],'snapshot':sys.argv[2],'finished':time.time()})
PY
}
trap 'state error; exit 1' ERR
snapshot=$("$PYTHON" -m backend.backups create)
# Serialize with interactive create/verify/purge so copied snapshots cannot change.
exec 9>"$TX91_DATA_DIR/backups/job.lock"
/usr/bin/flock -w 1800 9
state running "$snapshot"
if ! mountpoint -q "$MOUNT"; then
  /usr/bin/udisksctl mount --block-device "/dev/disk/by-uuid/$EXPECTED_UUID" --no-user-interaction >/dev/null
fi
[[ $(findmnt -n -o UUID "$MOUNT") == "$EXPECTED_UUID" ]] || { echo 'Unexpected backup filesystem; refusing copy.' >&2; state error; exit 1; }
mkdir -p "$EXTERNAL"
chmod 700 "$EXTERNAL"
mkdir -p "$EXTERNAL/backups/objects" "$EXTERNAL/backups/snapshots"
exec 8>"$EXTERNAL/backups/job.lock"
/usr/bin/flock -w 1800 8
# Lock files and job state are not copied: replacing a locked inode breaks exclusion.
python3 /home/aooster/scripts/backup/verified_tree_update.py "$TX91_DATA_DIR/backups/objects" "$EXTERNAL/backups/objects"
python3 /home/aooster/scripts/backup/verified_tree_update.py "$TX91_DATA_DIR/backups/snapshots" "$EXTERNAL/backups/snapshots"
# Verify ALL referenced objects again on the external medium (including skipped copies).
"$PYTHON" - "$EXTERNAL" <<'PY'
import os,sys
from pathlib import Path
from backend.backups import Store
from backend.retention import mirror_prune
local=Path(os.environ['TX91_DATA_DIR'])/'backups'
remote=Store(sys.argv[1],os.environ['TX91_FILEBROWSER_FILES'],Path.cwd())
for folder in (local/'snapshots').iterdir():
    remote.verify(folder.name)
mirror_prune(local,remote.root)
PY
sync -f "$EXTERNAL/backups"
state complete "$snapshot"
printf 'TX91 snapshot %s verified locally and on the external disk.\n' "$snapshot"
