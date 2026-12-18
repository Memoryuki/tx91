# PMV and game source storage

## Homepage browsing (2026-10-19)

PMV browsing uses the existing homepage catalog and cards. The single PMV专区 navigation shortcut selects category PMV专区; category's visible option remains PMV. While selected, date/map/mode/player replace the normal kind/sort controls, and ordering is newest first. `/api/catalog` accepts these exact filters with normal search, 12-item pagination and visibility checks; PMV category excludes ordinary videos merely labelled with that category. `pmvOptions` contains only currently public PMV map/mode/player data, independent of filters. Private sources, drafts and trash never contribute options. Date defaults to all dates; reset clears game filters without leaving PMV. Query parameters survive reload, sharing and back/forward. Switching back to ordinary browsing omits all game filters.

`/pmv.html` is a308 redirect to the homepage with PMV selected and supported legacy query filters preserved; the source HTML is only a fallback redirect. The old `js/pmv.js` is retired/unreferenced. Existing PMV APIs remain compatible. Private preview/download/publish/cleanup now lives in the administrator dashboard's PMV素材 tab (`admin.html#pmv`) via `js/pmv-inbox.js`; it preserves the existing ACLs and persistent download marks.

## Paths and access

- Published PMV videos remain normal `work` containers of kind `pmv`. Signed-in members can publish their own videos or submit privately; non-admin player identity is enforced as the uploader. Submitted raw videos use kind `game_source`, status `submitted`; only owners and administrators see them.
- New FileBrowser game uploads use a server-generated relative filename `游戏素材/<random hex>.<extension>`. Configure the folder once under `TX91_FILEBROWSER_FILES`, owned/readable/writable consistently with its parent. FileBrowser owns all production chunk writes; the TX91 service keeps its original-directory read-only sandbox.
- No uploaded URL, source name or filename is accepted from the browser. `storage_paths.safe_file` permits only root-level files or one leaf inside `游戏素材`, rejects traversal and symlink parents/leaves. Old root-level resources are still supported. Do not relocate live files without a reviewed DB/upload-row migration and checkpoint. There were no existing game-source containers at this rollout.
- Local multipart fallback uses the same subfolder within local `files/`, for isolated installations without FileBrowser. Production uses native FileBrowser chunks.
- Partial names include the entire container path in their MD5 suffix, matching the existing FileBrowser protocol. Cancellation, retry, media access, backup/restore and 30-day cleanup use the nested path consistently.

## Publication choices

`contents.publication` additively stores `direct` / `admin` (legacy rows default to empty, interpreted by existing kind). Game-source drafts default to `admin`; PMV drafts default to `direct`. Only a successful publish commit converts between `game_source/submitted` and `pmv/published`; saving a draft never exposes files. Version checks prevent stale owner edits from undoing administrator publication. Existing storage paths, asset IDs, bytes and uploader identity stay unchanged. Ordinary members cannot impersonate another player.

Administrator `POST /api/admin/pmv/sources/{id}/publish` takes `{version}` and transactionally promotes submitted content using the existing content lock. It rejects deleted/stale/incomplete sources and audits once; retry of the same completed revision is safe. First-publication history/RSS uses the existing status trigger. No copying, downloading or re-uploading occurs. The browser preserves the publication selection across explicit draft saves and reconciles lost commit replies.

## Downloads

The existing `/api/download/{id}` route performs owner/admin visibility checks first. For FileBrowser game sources it opens native `/api/resources/download?source=TX91资源&file=/游戏素材/...` with the protected service-account Bearer token and streams bounded chunks to the browser. Range/If-Range and 206/416 are preserved. HEAD obtains upstream headers and closes without marking a download. Response metadata is allowlisted; browser cookies, upstream tokens and private headers are never forwarded. Failed upstream calls return a brief retry message, not a redirect or a silent direct-file fallback.

The dedicated FileBrowser account needs create/delete/download permission, **not** administrator/API/share/modify permission. It must be scoped only to TX91资源, not Downloads. Verify live scope behavior before enabling download; frontend account listings are not sufficient evidence. Admin credentials are used only for deployment-time scope/permission updates and are not available to the runtime TX91 adapter.

`resources.admin_downloaded_at` records an administrator-initiated successful GET/Range response. This is a download-start mark, not proof that a browser finished saving all bytes. The private administrator inbox uses it for deep-blue links across browsers; ordinary owners' downloads, HEAD requests and failures do not set it. No download audit field is included in ordinary resource responses.

## Verification and rollback

Backend tests cover private access, nested chunk resume/cancellation, hashes, backup/restore/expiry and symlink/traversal rejection. Native proxy tests use a loopback HTTP server to verify internal credentials, header allowlisting, HEAD and Range/416. `tools/pmv-test.cjs` exercises member/admin uploads, draft/reload and lost-reply reconciliation, private inbox downloads and persistent marks, in-place publication, all homepage PMV filters, reset, reload/back, search/paging, old-page redirect, navigation and responsive UI against isolated8795, then stops it.

Before deployment take an online SQLite backup, original hashes and source checkpoint; retain the service account's previous scope/permissions privately. These migrations are additive (download timestamp and publication-choice columns). After allowing member PMVs or promoting sources, old admin-only code is not behavior-compatible; review existing rows before code rollback. Code rollback after nested uploads requires preserving the nested-path and backup/retention support; never overwrite the live database with an older copy. No extra untracked FileBrowser copies are made, so existing retention and backup scrubbing continue to apply. Upload controls stay disabled while the existing editor/draft is loading, so an early click cannot publish with temporary default fields.
