# TX91 maintained backend

Read [../AGENTS.md](../AGENTS.md) before modifying this project, especially its
user-facing wording, layout and retention rules.

The former shared-upload-password and stdlib implementations are retired. Only `backend.app:app` is supported. The application serves the frontend and API on the same origin; never expose the project directory with a general file server.

## Run locally

Create a project `.venv`, install `backend/requirements.txt`, and run from the project root:

```sh
TX91_DATA_DIR="$PWD/output/local-data" \
TX91_SECURE_COOKIE=0 TX91_ORIGIN=http://127.0.0.1:8795 \
.venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 8795 --no-proxy-headers
```

Production requires `TX91_SECURE_COOKIE=1` and `TX91_ORIGIN=https://tx91.memoryuki.cn`. Cloudflare terminates HTTPS and forwards to loopback. Do not bind to all interfaces. `--no-proxy-headers` preserves loopback identity so only local Cloudflare connectors can assert `CF-Connecting-IP` for rate limits.

`TX91_DATA_DIR` holds `data.db` (SQLite WAL) and `files/`. Place `TMPDIR` on `/home`, not the small root filesystem; multipart requests spool there. Protect the data directory with mode 0700 and service umask 0077. Never put it in a public static path.

## Account and upload policy

- Open registration; usernames/passwords have no business-level minimum/maximum character count, but must be nonempty. Username character rules still apply. The existing 16KiB authentication-request body ceiling and IP rate limits remain for abuse protection; unlimited transport/storage allocation is not implied. Long unique passwords are recommended, not enforced.
- TX91 user passwords use per-password scrypt salts, never plaintext; opaque, hashed persistent sessions last seven days. The separate FileBrowser service password is a protected server-only configuration secret.
- Secure/HttpOnly/SameSite cookie, same-origin mutation checks, persistent IP rate limits.
- Signup 5/hour/IP and login 15/10min/IP remain; the upload/day limit is removed.
- Published media are public; ordinary drafts and grouped-but-unpublished originals are owner-only. Game sources additionally allow administrator access for editing/download; members may publish their own PMV videos directly or submit them privately to administrators. Administrators can publish an existing submitted source in place without another upload. Registered users manage only their own records. No implicit first-user administrator.
- Production uses authenticated 8MiB chunks proxied through FileBrowser, without the former 1024MiB single-original limit. File sizes must be positive JSON-safe integers. `MAX_UPLOAD_MB=95` still bounds the backward-compatible multipart `/api/upload` request and standalone installations without FileBrowser configuration.
- No per-user/site business capacity quota or upload/day count. At most two active sessions per account, sixteen site-wide and four in-flight chunk bodies. Disk admission accounts for durable remaining-byte reservations and maintains a 2GiB safety floor. Unfinished sessions expire after 24 hours of inactivity; failed cleanup remains accounted for and is retried.
- `content.py` migrates SQLite additively for ordered works, wiki members and articles. See [CONTENT-CONTRACT.md](CONTENT-CONTRACT.md). Container writes have a 128KiB request ceiling, version checks and bounded process-local locks; user-visible metadata limits are separate from media/account capacity.
- Video playback now defaults to compatible, low-bitrate H.264/AAC streaming previews (`SMOOTH-PREVIEW.md`, explicitly approved 2026-10-14). Originals remain byte-identical and downloadable. Small WebP posters still use project-local Pillow/FFmpeg (`PROFILE-THUMBNAIL.md`); legacy lossless fast-start files/endpoints are retained for compatibility/rollback (`PLAYBACK-FASTSTART.md`). MP4/MOV, WebM and MKV are attempted according to browser codec support; audio: MP3/WAV/FLAC/OGG/M4A; images PNG/JPEG/GIF/WebP. Media signatures must agree with extensions. MP4 H.264/AAC is recommended; unsupported codecs prompt an original download. SVG, documents and archives are attachments only.
- Metadata and stored bytes survive restart; API media responses support HTTP Range/HEAD. Downloads and open counts are separate. `POST /api/views/{key}` counts each viewer open with a per-open retry identifier, current-publication checks, atomic increments and rate limits. Catalog responses carry counts and measured preview duration; switching gallery items does not add opens.
- `/api/hot-titles` exposes only currently public resource titles. Browser word segmentation counts occurrences across titles and samples repeated words; refresh reshuffles and clicks use the real catalog search.
- No email verification or self-service password recovery is configured. Role-protected account management can rename accounts, reset passwords and disable/enable users. Password reset/disable invalidates sessions; admins cannot disable themselves or another administrator. No passwords or private profile fields are returned.

## Tests

Install test dependencies `pytest` and `httpx` in `.venv` (runtime requirements are pinned). Then:

```sh
.venv/bin/python -m pytest backend -q
node --check js/main.js
node --check js/auth.js
node --check js/upload.js
.venv/bin/python tools/browser-fixtures.py
node tools/record-video.cjs
node tools/browser-test.cjs
node tools/mobile-test.cjs
node tools/auth-length-test.cjs
TEST_BASE=http://127.0.0.1:8797 node tools/large-upload-test.cjs
```

`browser-test.cjs` and `large-upload-test.cjs` now delegate to the container-aware suite. Native tests require isolated state on 8795/8797 with the FileBrowser directory/service secret, and are hard-blocked against public origins. Generate fixtures with the commands above; the large-upload entry adds EBML padding for a >100MiB original without transcoding. It tests lost replies, interrupted/reselected uploads, original SHA256, gallery order, video advancement, articles, member data and related links. `TEST_MOCK=1` delegates to `content-public-test.cjs`, which intercepts every API and media request.

Browser acceptance uses the host's existing Playwright installation and cached browsers; paths in the test are environment-specific. Test against isolated data by default. Native account/resource writes are restricted to isolated loopback instances. Use `TEST_MOCK=1` or `content-public-test.cjs` for public acceptance; never create production test accounts/resources. Fixtures and screenshots are under `output/playwright/`, not source control. `mobile-test.cjs` intercepts account/resource/upload requests in the browser and serves local WAV/WebM/PNG fixtures, so its public acceptance does not create production accounts or uploads. It checks touch sizes, no horizontal overflow, long-text/file-name bounds, real media decode/play/seek, modal closure and viewport rotation at nine desktop/tablet/phone sizes. Real upload persistence remains covered by the backend and unmocked isolated browser suite.

## Production deployment (2026-10-12)

- Source workspace: `/home/aooster/workspace/tx91`
- Native release: `/home/aooster/homelab/apps/tx91`
- Persistent state: `/home/aooster/homelab/apps/tx91-data` (DB, sessions, legacy files and server-only credential)
- New original files: `/home/aooster/homelab/apps/tx91-resources`, FileBrowser bind `/tx91`, source `TX91资源`; database/account data are NOT mounted there
- `TX91_FILEBROWSER_FILES` selects that host directory; `TX91_FILEBROWSER_SECRET_PATH` points to the protected JSON containing only service username/password
- FileBrowser account is scoped only to `/tx91`; create/delete/download permissions only, no administrator/share/API-key/modify privileges; cached server-side Bearer login with backoff, never forwarded to clients. Game sources use `游戏素材/`; authenticated native download streaming and rollback requirements are documented in [PMV.md](PMV.md). Scope isolation was rechecked before enabling download on 2026-10-17.
- Explicit `--workers 1`: upload disk/DB transitions use bounded in-process locks; do not scale workers without adding cross-process leases
- User unit: `tx91.service`, loopback port 8796
- Public hostname: `https://tx91.memoryuki.cn`, existing Cloudflare web-edge Tunnel

Update release files deliberately, preserving the separate data path, and restart only `tx91.service`. The former DNS-free/DDNS scripts are not used. The existing upload zip is retained in the deployment rollback directory. Before upgrades, snapshot SQLite with its online backup API and copy media consistently; raw DB copies while WAL writers are active are unsafe. Daily recovery-verified local backups and external-disk copies are configured by the community upgrade; genuinely off-site backup is still pending a selected destination. See [COMMUNITY-OPERATIONS.md](COMMUNITY-OPERATIONS.md) for retention, roles, recycle-bin visibility, restore and rollback boundaries.

Automatic backups run daily, keep the latest three, and remove expired trash from retained local/external snapshots; details and recovery commands are in `COMMUNITY-OPERATIONS.md`. These rules replace the former manual-purge/indefinite-backup policy.

Daily website release notes and public upload history are available at `/updates.html`; see [UPDATES.md](UPDATES.md) for visibility, historical backfill and administrator controls. The picker shows today while the initial listing spans all dates; selecting a date enables that filter. `/api/updates?q=...` searches current-public titles, note bodies and uploader names (literal substring, 120-character bound), combined with date/type filters and chronological pagination. File selection starts private background uploads; per-file progress, ordering/removal and retry stay separate from the final explicit content commit. Pending transfers must all succeed before queued publication. Non-game content ignores the hidden PMV publication-choice field. `/rss.xml` exposes the latest 50 currently visible entries (RSS 2.0, canonical same-site links, stable GUIDs, XML/HTML escaping, ETag revalidation and `Cache-Control: no-cache`). Feed reads use the same current visibility and legacy-file signature checks as update history; no authentication or private profile fields enter the feed.

Admin comment responses expose a public `url` only when the target thread is still current and public. `/api/discussions/{key}/locate/{cid}` returns the root page and reply page after the normal visibility check; the browser opens the resource and highlights the requested comment. Missing, private, recycled and reused-ID threads cannot resolve old comment links. `node tools/navigation-rss-test.cjs` starts/stops isolated8795 and tests both Chromium and Firefox, including real Chromium touch rotation and mobile bounds.

See [LARGE-VIDEO-PROPOSAL.md](LARGE-VIDEO-PROPOSAL.md) for protocol, mixed-storage migration and rollback limitations. `TEST_MOCK=1 TEST_BASE=https://tx91.memoryuki.cn node tools/large-upload-test.cjs` intercepts ALL public account/upload/delete APIs and makes no production writes; its mocked media is a small fixture. Actual >100MiB playback and byte verification run only against isolated TX91 state and the native FileBrowser API.

Initial-site rollback: stop/disable `tx91.service` and remove only the new hostname ingress/DNS mapping, preserving all unrelated mappings and the new data directory. The protected deployment snapshot contains the pre-change web-edge configuration; do not overwrite later unrelated ingress changes blindly.
