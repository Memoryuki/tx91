# Lossless playback start optimization — 2026-10-14

## Diagnosis
- Site originals include 6.51s/24.1MB/~29.6Mbps HEVC and 5.16s/30.9MB/~47.9Mbps 4K60 HEVC recordings. Short duration does not imply a small stream.
- Several MP4 files store `moov` after `mdat`. Browser capture confirmed a start-range, a tail-range, then another start-range before playing.
- `/api/media` Range support is correct (206, exact Content-Range, HEAD); localhost 1MiB read took ~3ms. Host-to-public-domain probes were ~0.6–0.8MB/s. Both environment-proxy and no-proxy probes were recorded; neither is a measurement of the user's device/path.
- Chromium sample id2 started at ~58ms locally and ~3310ms via the public domain in one diagnostic run. The user's reported 15s was not reproduced on that host/browser, so no exact end-user latency guarantee is made.
- A local-only lossy H.264 trial reduced the 24.1MB sample to 1.22MB, but the user has NOT approved changing default playback quality. This trial is not deployed, not served by the site, and no original was changed.

## Approved no-quality-loss changes
- Additive `playback` SQLite table and DATA_DIR/playback/ disposable cache.
- Every ~15 seconds a single low-priority worker examines MP4 atom order. Already-front-indexed files use original media directly, with no second copy.
- Tail-indexed files get `ffmpeg -c copy -movflags +faststart` derivatives. Video/audio/subtitle packets are copied, not decoded/re-encoded. Unknown camera telemetry/data tracks are not mapped into the playback container; the untouched downloadable original retains them.
- All checked affected real recordings had identical audiovisual stream SHA256 hashes before/after remux. Source file bytes/downloads remain unchanged.
- Work/asset JSON adds `playbackUrl`; when a derivative is not ready, unsupported or failed, it falls back to existing `mediaUrl`. `downloadUrl` always points to the original.
- Viewer buffers only the selected track (`preload=auto`), uses its small poster, and tears down the old track on switch/close. No background list decoding or preloading other playlist tracks.
- The new GET/HEAD `/api/playback/{rid}/{signature}.mp4` endpoint validates current resource/publication/ownership BEFORE full, Range or conditional responses. Uses private/no-cache + ETag; no public CDN caching or routing changes.
- Signature covers ID, source storage filename, SHA256 and processing version. Remux uses an atomic destination rename and verifies source stat/signature did not change mid-job. Three attempts max with >=300s retry intervals. Original remains playable on errors.
- Disk admission reserves the source-sized derivative plus pending-upload bytes and a 2GiB floor. Subprocess timeout 300s, cancellation polls every 200ms and terminates/kills on shutdown. Source files are read-only; only derived caches older than 24h with no matching source signature are pruned.

## Validation
- Backend tests include lossless payload hashes, private/public/revoked asset access including ETag, GET/HEAD, byte ranges/416, untouched original downloads, no duplicate for front-indexed MP4, unsupported input fallback.
- Isolated real metadata-copy audit: 17 videos, 8 lossless derivatives ready and 9 already fast-start; audiovisual hashes match for all 8. Counts may grow as the user uploads more videos.
- Initial map-all remux rejected two phone metadata tracks (`codec none`); fixed by explicitly copying audiovisual/subtitle streams. Those files now succeed without changing their audio/video.
- `tools/playback-test.cjs` verifies Chromium/Firefox mobile-sized selected-only buffering, poster, actual playback/seek, close cleanup and zero list media requests. Production mode is read-only.
- Live public A/B (three cold browser contexts per variant): id2 original start median 1769ms vs fast-start 1006ms; id59 original 1877ms vs fast-start 1184ms. This is a server-vantage result, not an end-user guarantee.
- Important remaining limitation: one full optimized id2 run started at 1222ms but had four subsequent waiting intervals and took 13622ms to finish 6.51s of video. Lossless container optimization does NOT solve insufficient sustained throughput. Lossy/adaptive streaming remains pending user agreement.
- Live public Chromium/Firefox selected-only buffer/play/seek/close tests passed. 25 backend tests passed; only existing/framework lifespan deprecation warnings remain.
- Deployment at 2026-10-14 12:14:35 CST, PID178324, zero failure restarts; SQLite integrity passed, all 59 pre-deploy original hashes unchanged. Backup: `/home/aooster/homelab/backup/local/tx91-faststart-20261014-121412/`. Staging listener 8795 was stopped after acceptance.

## Deploy/rollback
No dependency, service-unit, network, FileBrowser or original-directory change required. Back up source and live SQLite, preserve original SHA256 manifest, deploy reviewed modules/UI, restart only TX91 after confirming no active uploads.
Rollback source only; retain additive tables/caches and later uploads/profile edits. Do not blindly restore an old live DB. Lossy previews, HLS and Cloudflare route/cache-policy changes remain outside this fix and require separate agreement.
