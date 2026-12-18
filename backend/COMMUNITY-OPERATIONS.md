# Community, catalogue, recoverable deletion and backups

Read [../AGENTS.md](../AGENTS.md) before changes. Policy below supersedes the
initial community release, as explicitly requested on 2026-10-15.

## Contract

- Keep the original visual style. Homepage uses a single, non-duplicated wall,
  12 items per server-side page, literal title/description/username search,
  category/type filters and stable newest/oldest/title ordering. Existing
  `/?work=` links remain supported; no separate detail-page architecture.
- Upload input is not autosaved. Explicit Save Draft saves to the server;
  successful publication clears the form for the next resource. Only an explicitly
  started upload/save retains account-scoped recovery state for interrupted tasks. Leaving with
  changes/unuploaded files warns. Pending previews refresh every five seconds;
  owners and admins can retry failed previews. Originals remain unchanged.
- Plain-text comments: signed-in posting, two-level replies, paginated threads
  and replies, edit/delete own comments, idempotent submission, account rate
  limit, like/unlike, reports and admin moderation. Deleted parents are
  tombstones so replies survive. No third-party widget, HTML rendering,
  attachments, private messaging, or new dependencies.
- Roles are stored by immutable user ID, not display name. The approved admin
  is user **5**, verified as **麻豆速射长** at deployment. Grant once with an
  explicit transaction; no persistent auto-promotion configuration. New empty
  databases have no administrator, regardless of claimed usernames/IDs.
- Admin UI: `/admin.html`. All privileged APIs enforce roles independently
  of the page. Storage/queue/audit overview; member resource metadata editing,
  trash/restore; comments/reports; simple backup status and creation. Charts show
  storage, file types, recent uploads and contributor counts. Account management
  supports rename, password reset, disable and enable; protected admins cannot
  be disabled. Disable/reset revokes sessions, and every authenticated request
  checks the disabled flag. APIs never expose service credentials.

## Recycle bin

`resources` and `contents` gain additive `deleted_at` and `purging` columns.
Normal delete hides a publication and all attached originals atomically. Original
files and derivatives stay on disk. Listing, public profile, related links,
comments, media/thumbnail/preview GET/HEAD/Range/304 all respect current state.
Active uploads must finish/cancel before moving a publication into trash.
Restoration is owner/admin only and increments publication version.

The daily backup job **automatically expires trash aged at least 30 days** before
creating its snapshot; no administrator review or backup prerequisite. Manual
purge is retired. The OS backup lock serializes expiry, creation, retention and
external copying. An immediate SQLite transaction marks the whole publication
and all assets `purging` before filesystem removal; restoration then rejects it.
Failures remain marked and retry on the next run. Filename predicates protect
reused resource IDs. Original files, video caches and related comments are
removed. Unreferenced thumbnail files may remain as inaccessible cache to avoid
racing a concurrent shared-cover writer, but are excluded from backups.
Unpublished staging-file removal keeps its explicit permanent-delete contract.

## Backup layout and schedule

- Local: `TX91_DATA_DIR/backups/{objects,snapshots}` plus `job.json`,
  `external.json`, and `job.lock`; private directory, service UMask 0077.
- Objects are SHA-256 addressed, copied (not hardlinked) from originals.
  Snapshots contain online SQLite backup and a file/hash/size manifest.
- Includes every DB-referenced original, legacy originals, avatars, thumbnails
  including custom covers, private FileBrowser service credential if present,
  and application source/assets. Previews/lossless caches, incomplete uploads,
  virtual environments and output/test artifacts are excluded.
- Each creation checks SQLite integrity, verifies objects, reconstructs all
  snapshot files in a new temporary directory and verifies every restored file
  plus DB references. It removes only that temporary validation directory.
- Existing object hashes are rechecked before reuse. Free-space checks reserve
  active upload capacity and at least 2GiB; restoration checks destination disk.
- `tx91-backup.timer`: daily **21:48 Asia/Shanghai**, persistent missed-run
  catch-up. `tx91-backup.service` runs
  `/home/aooster/scripts/backup/tx91-backup.sh` at low CPU/IO priority.
- The script mounts/verifies the existing UUID-pinned removable backup filesystem
  through UDisks, then incrementally copies to
  `/mnt/server-backup/backups/aooster-server/current/tx91/backups/`.
  It verifies all referenced objects on that medium, including skipped files.
  Missing disk, wrong filesystem, local or external verification failure is an
  error, not a successful backup. It never writes a fallback copy under the
  unmounted directory.
- UI “立即备份” creates/verifies locally; next scheduled job copies retained
  snapshots externally. External status/time is displayed separately, so a local
  success is not presented as an external success.
- Keep the **latest three successful snapshots**, ordered by actual creation time.
  Retained snapshots are rechecked before older snapshots and unreferenced objects
  are removed. Failed creation never prunes older successful snapshots.
- `expired_files` and `expired_contents` are durable purge journals. Retained
  offline databases and manifests are scrubbed of expired publications/files,
  VACUUMed, rehashed and verified; their unreferenced objects are then collected.
  Identical bytes still referenced by another resource are retained. Never modify
  the live database from a backup snapshot. Repeat runs recover interrupted work.
- After a UUID-checked external copy, verify all retained external snapshots,
  remove external snapshots absent locally, and collect unreferenced external
  objects. A disconnected disk can only be caught up when connected; errors remain
  visible. Only the dedicated TX91 backup tree is pruned, never other services or
  independent deployment rollback archives.
- The UI exposes neither manual validation nor snapshot-index deletion. Integrity
  verification remains automatic; offline verification/restore CLI remains available.
- An attached removable disk is **not geographically off-site**. No cloud target
  or private-data third-party transfer has been configured. A genuinely remote
  destination requires the owner's selection/credentials and separate approval.

## Recovery: always isolated first

Use the deployed venv and `python -m backend.backups` from the application root.
Set `TX91_DATA_DIR` and `TX91_FILEBROWSER_FILES` explicitly. For an external
snapshot set DATA_DIR to the external `.../current/tx91` directory.

```sh
.venv/bin/python -m backend.backups verify --id YYYYMMDD-HHMMSS-xxxxxxxx
.venv/bin/python -m backend.backups restore --id YYYYMMDD-HHMMSS-xxxxxxxx \
  --destination /path/to/a/NEW/private-recovery-directory
```

The destination must not exist. Restored files are organized under `data/`,
`originals/`, `source/`; verify SHA-256 and SQLite integrity before planning a
cutover. A live restore is intentionally not offered through the web UI.
Do not start the recovered app with credentials/routes pointing to the live
FileBrowser: first configure separate isolated storage and a disabled/isolated
FileBrowser integration. Before a real approved recovery, revoke restored
sessions; clear disposable `previews`/`playback` rows to regenerate absent
caches, and reconcile/cancel snapshot-era incomplete upload tasks. Reinstall
locked requirements into a new venv; do not blindly restore active uploads.
Do not overlay an old DB onto newer user writes.

## Deployment / rollback boundary

Back up deployed source, online DB and all original hashes before rollout;
only copy source and assets, never staging data/accounts. Grant the approved
administrator by verified ID in a transaction. Restart only TX91; install only
its new backup service/timer/script. No ingress, FileBrowser, global shutdown,
or unrelated-service changes.

**Old pre-community source does not understand trash visibility.** Once any
trash/comments/admin writes exist, blindly rolling back that source would
resurface deleted resources. Prefer a forward fix or retain the community
schema/auth/visibility integration when reverting UI code. Never drop additive
tables or restore an old database over later uploads/comments/profile changes.

## Evidence

`output/community/pytest.txt`, `browser.json`, mobile screenshots, deployment
snapshot manifest and post-deploy verification. Backend tests include role
rename/impersonation, pagination, literal search, comment authorization and
idempotence, reports, tombstones, retention/purge safety, corruption rejection,
actual isolated restore, and trashed media HEAD/Range/ETag revalidation.
The updated policy and UI are tested in `backend/test_experience.py`,
`backend/test_retention.py`, `backend/test_community.py`, and `tools/ux-test.cjs`;
evidence lives in `output/ux/`. Public browser checks intercept all counter writes.
`tools/community-test.cjs` mutates isolated 8795 only; never point it at production.
