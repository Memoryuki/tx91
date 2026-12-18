# Profile and thumbnail refinement — 2026-10-13

User approved A–E with two refinements: resource cards display linked usernames without an 上传者 prefix; the initial HTML title keeps the original descriptive suffix.

## Interface
- Upload/editor is separate from `/profile.html` (private account management).
- `/profile.html?id=<immutable user id>` is a read-only public profile. Existing member encyclopedia content stays independent.
- Profile updates target the authenticated user, never a client-supplied owner ID. Public responses allowlist username, avatar, signature, explicitly public phone/email/student fields, explicitly public custom fields, and published resources only.
- Phone/email/student/custom fields default private; there is no claim of verification or account recovery support.
- Password change verifies the current password, checks confirmation, compare-and-swaps the hash, revokes old sessions and issues a fresh cookie. No password/hash appears in profiles.
- My resources combines works, encyclopedia and legacy single files. Legacy metadata editing is owner-scoped. Existing work editing retains version conflict protection and staging semantics.
- Download counters remain stored for backwards-compatible ranking but are not displayed on resource cards/rankings. Cards/details link the current username to stable user IDs.
- Mobile navigation now has separate upload and personal-center entries. Original CSS, colors and layout vocabulary are reused.

## Media
This supersedes the old documentation's **browser-only posters/no FFmpeg** rule: originals are still never transcoded or compressed, but derived thumbnails are now allowed.

- Project-local pinned `Pillow==12.3.0` and `imageio-ffmpeg==0.6.0` (bundled FFmpeg); no global/system package installation.
- A single daemon worker scans at startup and every 15 seconds, at low subprocess priority, one decoder thread, a 25-second timeout per video attempt, up to four frame positions. Processing is asynchronous and not triggered by list requests.
- Poster longest edge is 320px, WebP quality 65; GIF uses a static frame. No full-size media is fetched by list cards or gallery thumbnails.
- Additive SQLite `profiles` and `thumbnails` tables. Derived files live only under TX91_DATA_DIR `avatars/` and `thumbnails/`; originals stay read-only in the existing independent storage.
- Thumbnail identity includes resource ID, storage filename, checksum and generator version to avoid stale-ID collisions. Errors and bounded retries are recorded (three attempts, >=300 seconds apart). Manual covers override automatic extraction.
- Authenticated owner avatar/cover uploads are limited to 2MiB, decoded and re-encoded, with bounded source dimensions and stripped metadata. Manual resource covers are available from My resources for entries with files.
- Every thumbnail request re-checks original existence and publication/ownership before serving or returning 304. `private, no-cache` + ETag allows browser revalidation without caching private media on shared CDNs. Public avatar responses use bounded public caching.
- No full video playback compatibility/transcoding guarantee is added. Audio/documents use type placeholders unless a manual cover is selected.

## Verification
- `python -m pytest backend -q`: 23 tests (includes privacy/ownership, password-session revocation, avatar rejection, thumbnail visibility/304, legacy editing, prior upload/content tests).
- `node tools/profile-test.cjs`: isolated Chromium desktop/mobile owner workflows and Firefox mobile public profile. Covers new publishing/re-edit, old resource edit, public privacy, filters, avatar, password and card links; asserts zero original-media requests from resource lists.
- Isolated copy of actual resource metadata with read-only original files: 56/56 thumbnails generated (42 JPEG, 14 MP4), total 449510 bytes, max 15458 bytes, no failures; originals were not modified. These sizes are artifact measurements, not end-to-end network timing claims.
- Initial browser run completed Chromium but could not find the default Firefox revision; rerun passed with existing cached Firefox 1539. No browser install required.
- Tests and screenshots: `output/refinement/`. Production accounts/uploads must not be mutated by acceptance tests.

## Deployment / rollback
Backup live source and SQLite before copying reviewed source and restarting only tx91.service. No FileBrowser, ingress or systemd changes are required. Install the two pinned packages only in TX91's own venv.

Rollback source only, retaining additive tables, newly entered profile data and generated files. Never overwrite a live database with the pre-deploy snapshot after new writes. Original media is not modified. Source-only rollback disables the new UI but preserves data for forward recovery. Recurring/off-host media/account backup remains a separate pre-existing gap.
