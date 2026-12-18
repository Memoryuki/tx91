# Default smooth video playback — 2026-10-14

The user explicitly approved lossy streaming previews as the default and requested that originals remain downloadable. This supersedes the previous no-lossy-preview policy. There is no original-quality playback toggle: the main UI plays the smooth copy and labels its unchanged download action “下载原视频”. Existing direct-original and legacy fast-start endpoints remain permission-checked for compatibility.

## Encoding and generation
- Uses the already installed project-local Pillow/imageio-ffmpeg runtime; no new global/system dependencies or services.
- Independent additive `previews` table and DATA_DIR/previews/ cache. The former `playback` table/files/endpoints are retained for old clients and rollback, but its background remux worker is disabled.
- One background worker, low process priority, two decoder/encoder threads and one filter thread. Scans every five seconds; only missing/stale/eligible failed derivatives are encoded.
- First video and optional first audio track -> MP4, H.264 Main level 3.1, YUV420p, 30fps, CRF25, 1800kbit/s VBV maximum with 3600kbit buffer, AAC stereo 48kHz/96kbit/s, front-loaded MP4 index. Fits landscape 1280×720 / portrait 720×1280 without spatial upscaling. Very short clips may average above the VBV ceiling due to permitted buffer bursts.
- HDR (HLG/PQ) is detected from decoded-frame transfer metadata and tone-mapped to BT.709 SDR, not simply relabeled. SDR uses limited-range BT.709 output. Playback copies drop private container metadata and auxiliary data/subtitle streams; originals retain all uploaded bytes/tracks/metadata.
- Probe decodes one frame; output verifies front index, duration and unchanged source stat/signature. Atomic rename prevents serving partial files. Encoding is bounded by a duration-based timeout (120–7200s), has cancellation on shutdown, and checks disk budget plus pending uploads/2GiB floor before and periodically during encoding.
- Identity includes source ID, immutable storage filename, original SHA256 and encoding profile. Failures retry at >=300s intervals up to three attempts; internal error/path diagnostics stay server-only. New uploads need no user action to enqueue.
- Orphaned preview rows are removed; only signature-named files in the NEW preview directory with no matching source are pruned after a 24h grace period. The legacy fast-start directory is not pruned.

## UI/API and privacy
- Video assets expose `playbackStatus`, `playbackUrl` (empty until ready), and `previewStatusUrl`. Images/audio retain their existing behavior. Work responses also expose the first asset's fields.
- GET `/api/previews/{rid}` is a read-only current-status response, private/no-store. GET/HEAD `/api/previews/{rid}/{signature}.mp4` supports byte ranges and private ETag revalidation.
- Source existence and current content visibility/ownership are checked before full, range, status and 304 responses. Drafts, staged or removed publication assets cannot leak through derivative routes.
- Only the selected track is buffered. Pending videos display their small poster and poll until ready. Failed processing offers original download, NOT an automatic large-original stream. Close/track switching aborts requests and timers; delayed responses cannot remount a closed player.
- `/api/download/{rid}` still serves exactly the uploaded file; download hashes are checked independently of preview generation. No shared-CDN cache or routing policy changes.

## Validation
- Isolated read-only-source generation: 17/17 previews ready in about 66s; 185155587 original bytes -> 33645785 preview bytes (~81.8% smaller overall). Some already-low-bitrate HEVC clips grow when converted to the more widely compatible H.264, but stay within the low streaming bitrate profile.
- Sample 6.51s original: 24108199 -> 1282231 bytes. Sample 4K60 5.16s original: 30886241 -> 1373579 bytes. Two HDR samples were tone-mapped; all 17 outputs fully decoded, with H.264 Main / BT.709 / 30fps and AAC audio confirmed. Representative SDR/HDR frames inspected locally.
- `python -m pytest backend -q`: 28 passed, with framework lifespan deprecation warnings. Covers legacy uploads/content/profile isolation plus preview codecs, original-byte retention, pending/failure no-original fallback, bounded retries, revoked publication, Range/416, HEAD and ETag privacy.
- `node tools/smooth-preview-test.cjs`: Chromium/Firefox at mobile size, actual homepage selection and original-download label, selected smooth playback/seek, processing-to-ready transition, close cancellation, error handling, zero original/lossless playback requests. Public mode is read-only with only synthetic status polling intercepted in the browser.
- An isolated test verifies a newly uploaded video is picked up automatically by the background worker, without manually calling its batch function.
- Public Chromium/Firefox acceptance passed after deployment. Three fresh-context full plays per sample: id2 starts at 521/625/680ms (median 625ms), id59 at 331/335/708ms (median 335ms); all six complete with zero mid-play waits. A separate 600KiB/s + 200ms latency test starts id2 at 590ms and finishes 6.5s of video at 7134ms, with zero mid-play waits. These are test-vantage results, not guarantees on every user network/device.
- Original download HEAD lengths match original file sizes. All 59 pre-deploy source SHA256 values remain identical after deployment; 17/17 previews ready, live DB integrity passes, no failure restarts or startup errors.
- Deployment: 2026-10-14 15:03:07 CST, PID304225; backup `/home/aooster/homelab/backup/local/tx91-smooth-20261014-150224/`. Pre-seeded only 17 validated matching derivatives; no staging user/content data copied. Staging listener 8795 stopped after acceptance. Viewer/main cache key: `20261014-smooth1`.
- Evidence, before/after metrics and scripts: `output/smooth-preview/`, `tools/smooth-preview-test.cjs` and `tools/smooth-preview-benchmark.cjs`.

## Deployment and rollback
Before deployment: verified source/SQLite backup and original SHA256 manifest, confirm no active upload. Pre-seed only tested derivative files/preview rows whose source signature still matches live resources; NEVER copy the staging account/content DB onto production. Restart only TX91. New or changed resources not in the pre-seed are handled by its worker.

Rollback source only, keeping new uploads, profiles, preview rows/cache and legacy fast-start material. Do not restore a pre-deploy DB over newer user writes. No systemd/tunnel/FileBrowser change is necessary. Recurring/off-host original-media backup is a pre-existing separate gap.
