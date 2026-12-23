# Nodeloom verification

## Application tests

Run these commands in the repository root after `npm ci`.

```sh
npm test
npm run e2e
npm audit --omit=dev
```

The last local run passed 232 Node tests and 201 Chrome browser tests. The browser suite builds the production frontend and starts the server with temporary SQLite databases. The [canvas tests](../tests/e2e/canvas.spec.ts) check that landscape and portrait uploads fit inside the main preview and that the generator uses the same display rule. The [history tests](../tests/e2e/history.spec.ts) cover restore, undo, source selection, comparisons, version branches, duplicate saves, and delayed responses. The [API tests](../tests/api/api.test.ts) open a database created before history support and simulate a failed snapshot insert.

The [canvas deletion tests](../tests/e2e/delete-canvas.spec.ts) check confirmation, duplicate names, undo, delayed saves, and the blank canvas that replaces the last one. They also reopen the workspace and check that saved versions, templates, and original images survive. The [runtime test](../tests/api/runtime.test.ts) lets a run finish after its canvas disappears. It checks that the image stays in history and a copy with matching node IDs stays unchanged.

The [canvas file tests](../tests/api/portable-canvas.test.ts) compare original bytes across independent libraries. They cover missing and corrupted files, conflicting IDs, concurrent imports, and workspace limits. They also check that an absent import header still registers verified originals, while an empty or unknown mode leaves the library and workspace untouched. The [browser tests](../tests/e2e/portable-canvas.spec.ts) open a downloaded file with the picker and by dropping it on the editor. They check selection after reload, count generation requests, and close the dialog before a delayed response arrives.

[Character studio tests](../tests/e2e/characters.spec.ts) create candidates from two photos, save one, reopen the profile and replace the person in a separate shot. They check reference order, explicit approval, partial uploads and closing the dialog during import. They also cover profile changes, conflicting saves, retries after editing, reuploaded photos, cross-canvas framing and late metadata responses. [Queue tests](../tests/api/runtime.test.ts) check that the server stops a guide with duplicate inputs before sending the request. [Graph tests](../tests/unit/character-graph.test.ts) inspect the compiled requests for each mode. [Catalog tests](../tests/unit/character-catalog.test.ts) check the guide codes, aspect ratios and bilingual text. The tests use simulated images, so they cannot measure visual likeness.

[Editor tests](../tests/e2e/editor-ux.spec.ts) exercise keyboard navigation, simulated Korean input composition, connected nodes, and narrow layouts. [Inspection tests](../tests/e2e/inspection.spec.ts) check per-request references, prompt copying, zoom, and keyboard focus after closing a dialog. They also verify that former project names still find the correct canvas after renaming and reloading. [Library and Studio tests](../tests/e2e/assets-ux.spec.ts) check image assignment, replacement and connection in English and Korean. [Paging tests](../tests/e2e/paging.spec.ts) cover unsaved edits, filtering and delayed responses. [Run controls](../tests/e2e/run-ux.spec.ts) cover approval details, cancellation, progress, and queue filters.

The tests run ESRGAN Slim on a 625 × 625 sample and check the 1250 × 1250 download. All generation responses are simulated. [Codex protocol tests](../tests/unit/codex.test.ts) cover account checks, model discovery, unsupported combinations, tool restrictions, errors, and cancellation. [Subscription integration tests](../tests/api/subscription.test.ts) verify image and text requests, request deduplication, restoration, and refusal to use API billing when disconnected. [Browser tests](../tests/e2e/gpt.spec.ts) check defaults and per-node overrides, persistence, English and Korean labels, and a switch with storage disabled.

The [queue API tests](../tests/api/runtime.test.ts) cover duplicate acceptance, stale approvals, cancellation, delayed responses, selection after restart, retry authorization, and recovery from unsent, reserved and answered states. [Browser tests](../tests/e2e/queue.spec.ts) close the original tab during a request and verify that the next tab shows the finished work. They exercise both languages and delayed account discovery. The [image tests](../tests/unit/resources.test.ts) check exact default bytes, the optimized size, and a 30 dB PSNR floor on the bundled portrait and landscape. This pixel metric cannot predict identity retention by a generative model.

[Queue controls](../tests/e2e/queue-controls.spec.ts) check the selected branch, switching canvases while a submission is pending, and stopping before or after acceptance. When the first stop request fails, a second click targets the same pending run even if another tab submits a new run on the same canvas. [Recovery tests](../tests/api/queue-recovery.test.ts) cover interrupted All batches, delayed approval, forced regeneration with existing image history, unsupported models, and the separate limits for input, output and plan data. [Workspace tests](../tests/e2e/workspace-recovery.spec.ts) check lost save replies, undo after a result arrives, copying a previous document and viewing older text. [Image and editor tests](../tests/e2e/asset-recovery.spec.ts) exercise out-of-order uploads, restoration after reopening, source identification and consecutive line breaks.

The [Reels browser tests](../tests/e2e/reels.spec.ts) distinguish a shared post from a direct file, reuse a profile, edit a request after accepting its estimate, reload an accepted job and compare a preview with its download. They also check the empty timeline after deleting the last clip. The [server tests](../tests/reels/routes.test.ts) delay and repeat approvals, restart the service and try concurrent result imports. The [provider tests](../tests/reels/engines.test.ts) intercept network requests. Live generation quality, provider charges, third-party embeds and installed ComfyUI nodes remain unverified.

### Docker checks

With networking disabled, the production Reels image started on Node 24.15, selected the Korean Noto CJK font and imported a synthetic MP4. Two 501 ms clips with a Korean caption rendered as a 1080×1920 video lasting 1 second. Preview and download returned identical bytes.

Separate from the automated suite, three authorized live requests used Codex CLI 0.179.0 with GPT-6.3-Astra and low reasoning effort. The text check took 2.61 s, generation took 16.12 s and reference editing took 18.44 s. The two synthetic 1,254 × 1,254 images retained a white background while the center changed from blue to orange. These single observations establish tool availability. They provide no estimate of sustained provider speed or allowance. Cancellation and rate limits used test doubles. A separate empty volume exercised the logged-out path. The live session remained signed in, so live revocation and token expiry were outside the test.

The release check used a separate application data directory and a dedicated Docker login volume. The app could only read the connection ticket. Replacing the authentication container preserved model discovery. The host helper was stopped. The browser opened the migrated canvas, asset library and queue. The original and migrated workspace, history, asset metadata and all original downloads matched. A trial store retained a new version after a switch to the older app and back. The [migration suite](../tests/api/migration.test.ts) includes WAL rows, duplicate references, missing files, failed validation and process exits. A separate interruption sweep killed a child at each of 28 filesystem operations. All 24 unfinished transfers resumed and the four already published copies verified.

See [runtime measurements](runtime-benchmarks.md) for the timing methodology and workload limits.

## Reproduced problems and fixes

| How to reproduce | What went wrong | What the regression test checks |
| --- | --- | --- |
| Start an image upload, then type a character description or open Save template. | The reply closed the new dialog or changed which nodes the template saved. | [Upload tests](../tests/e2e/upload.spec.ts) check both add and replace, then verify that a template keeps its opening selection while the canvas receives the new image. |
| Import a damaged image between two valid images and open Result Studio. | Import stopped at the damaged file and the error could disappear behind the dialog. | [Upload tests](../tests/e2e/upload.spec.ts) find the failed filename in the dialog and both valid images in order. |
| Delay or reject an Ad director profile save. | A local change appeared as a confirmed save. | [Director tests](../tests/e2e/director.spec.ts) check edits while saving, HTTP 409, and a retry after HTTP 503 that preserves the profile ID. |
| Select an original and an uploaded copy for an ad. | Distinct asset IDs let the same photo fill multiple slots. | [Director tests](../tests/e2e/director.spec.ts) cover sample aliases, reuploaded generated images, an old profile with duplicates and a failed photo check. |
| Inspect an unlinked image in Library, then repeat a Result Studio search. | The results depended on which images had loaded. | [Search tests](../tests/e2e/search.spec.ts) verify the same scope in both execution modes and direct access from the original viewer. |
| Search with decomposed Korean text. | The same name could disappear from results or exceed the paged query limit. | [Search](../tests/e2e/search.spec.ts) and [paging tests](../tests/e2e/paging.spec.ts) cover both Unicode forms and preserve the text in the input. |
| Join eight 501 ms clips. Use blue only for the last one. | Rounding every cut independently delayed the final transition until 3.733 s. | [Media tests](../tests/reels/media.test.ts) sample red at 3.45 s and blue at 3.6 s with and without sound. The [renderer](../server/reels/media.ts#L211) aligns both streams to cumulative frame boundaries. |
| Copy a library after adding a movie and a song. | Migrating the database without the files left unusable media entries. | [Migration tests](../tests/api/migration.test.ts) verify that the [inventory](../server/storage/migration.ts#L230) includes registered files, rejects missing or altered files and skips private staging data. |
| Interrupt a file upload before the generation POST or lose the response after dispatch. | Both paths warned about possible charges. | The [engine](../server/reels/engines.ts#L103) now separates preparation from dispatch. Tests require zero generation POSTs after upload failure. A missing receipt after dispatch remains uncertain across restarts. |
| Refresh two generation receipts simultaneously or fetch an expired result. | The second request bypassed the local processing limit and HTTP 410 left the job pending. | The [refresh tests](../tests/reels/routes.test.ts) check that one import owns the processor, another can retry later and a confirmed expiry ends polling. |
| Clear the start time, delete the last clip or replace both profile photos. | Edits changed an unrelated field, restored a deleted clip or retained an obsolete profile description. | [Editor tests](../tests/reels/editor.test.ts) check independent time fields, selection after removal and preservation of manual descriptions. |
| Load the production server using Node without a TypeScript compiler. | A parameter property in a new error class prevented startup. | [The startup test](../tests/reels/engines.test.ts) imports the complete server with Node's native type stripping. |
| Save a canvas after disconnecting a photo, previewing an image in Select or exceeding the result limit. Open a file while another tab saves. | Old photos leaked into the file, previews changed, oversized files failed to reopen and a rejected copy could appear saved. | [API tests](../tests/api/portable-canvas.test.ts) inspect the archive, both size limits and rollback on disk errors. [Browser tests](../tests/e2e/portable-canvas.spec.ts) check explicit approval, failed saves, undo and reload. |
| Stop a direct request while the server prepares a reference. | The SDK could still start an external request. | [Direct cancellation](../tests/api/direct-abort.test.ts) checks for zero dispatches after a stop and signal propagation during a call. |
| Delay the first run list after acceptance or retry an older run. | A completed run hid the Stop button and the inspector could miss new history. | [Queue controls](../tests/e2e/queue-controls.spec.ts) retain the accepted ID. [Queue tests](../tests/e2e/queue.spec.ts) verify Stop and both history entries. |
| Edit while another tab saves or while a previous oversized save is pending. | A conflict offered a futile retry. An earlier rejection could also block the corrected document. | [Workspace recovery](../tests/e2e/workspace-recovery.spec.ts) reads the downloaded draft and checks the saved document. |
| Run one node on a canvas with a separate 1 MiB note. | Execution records stored the note twice. | [Plan storage](../tests/api/plan-storage.test.ts) checks that one copy remains and that old and new records restore the approved inputs. |
| Change the order of reference inputs after generating an image. Restore it with the latest inputs. | Matching node IDs hid changes in the connections. | [Restoration](../src/studio/recipes.ts#L28) checks the original input order and groups. [The test](../tests/unit/recipes.test.ts#L260) also verifies that a replacement image on the same input still works. |
| Restore settings from a final prompt containing `@[Spring]` and copy the nodes. | The editor treated the literal text as a node reference. | [Restoration](../src/studio/recipes.ts#L14) records literal tokens. [The tests](../tests/unit/literal.test.ts) preserve the text and reject newly disconnected mentions. |
| Filter the gallery to a single result with no related images. | A request record enabled comparison with no second image. | [Result Studio](../src/studio/ResultStudio.tsx#L252) uses the same distinct, available images for the button and the viewer. [The browser tests](../tests/e2e/history.spec.ts#L132) also cover a related image outside the filter. |
| Edit tags, change filters, then return to the same image. | Searching removed the form and its unsaved text. | Each image keeps its own draft until saved or the library closes. A delayed save cannot clear a newer draft. |
| Connect an **All** batch and a fixed reference to a generator. | The inspector numbered the whole batch together. | [Engine tests](../tests/unit/engine.test.ts) compare each preview with the submitted images and prompt, including duplicate and pinned references. |
| Select a different image in full-screen comparison and press Escape once. | The cancel event closed both dialogs. | [The comparison dialog](../src/canvas/blocks/Compare.tsx#L258) handles cancellation locally. [The browser test](../tests/e2e/history.spec.ts#L205) checks the selection and the second Escape. |

The node catalog refactor preserved the initial data, connection rules, and wire colors for all 121 ordered pairs of node types. Of those pairs, 40 allow a connection between two distinct nodes in an empty graph.

## Protocol checks

TLC 2.19 explored every ordering of the modeled steps at the sizes below. It found no violations. The state counts measure the search space. Reach checks verify that the model can reach specific situations, such as a late reply. Each mutation changes a copy of the model to introduce a specific defect. The last column counts the defects the checks detected.

| Model and bounds | Guarantee and assumptions | Runs | Reach checks | States | Mutations |
| --- | --- | ---: | ---: | ---: | ---: |
| [CanvasRun](../tla/CanvasRun.tla) · 1 to 3 starts, 0, 1, 2, 3, or 5 steps | An execution lock rejects overlapping calls. Cancellation blocks later requests and patches. Synchronous hooks neither throw nor reenter. | 22/22 | 12/12 | 445 | 11/11 |
| [LocalJobs](../tla/LocalJobs.tla) · up to 5 requests, 2 IDs, and 2 restarts | The server dispatches and accounts for a job ID at most once. Direct job calls use one SQLite writer with durable reservations. | 20/20 | 10/10 | 5,260 | 14/14 |
| [DirectAbort](../tla/DirectAbort.tla) · 1 request and 1 reference | If the connection closes while the reference loads, the server checks cancellation before invoking the provider. The read eventually settles. | 12/12 | 7/7 | 48 | 8/8 |
| [WorkspaceSave](../tla/WorkspaceSave.tla) · 0, 1, 2, 3, or 5 edits | One tab sends one save at a time. Older replies cannot clear newer edits. Each change has a distinct object identity. | 8/8 | 4/4 | 425 | 8/8 |
| [CanvasDeletion](../tla/CanvasDeletion.tla) · 1, 2, 3, or 5 canvases, up to 1 prior save and 2 results | One tab cancels or confirms a deletion. Only the chosen canvas disappears. Switching resets undo and redo. A late reply or result cannot restore the deleted canvas. IDs are fresh, saves succeed atomically, and callbacks eventually run. | 15/15 | 7/7 | 1,067 | 19/19 |
| [DirectorSave](../tla/DirectorSave.tla) · 1 new profile, 1 save and up to 1 later edit | Only an acknowledgement for the current draft can show a saved profile. The dialog stays open. The model supplies a successful response, a conflict or a transient failure. | 5/5 | 5/5 | 30 | 10/10 |
| [SaveConflict](../tla/SaveConflict.tla) · 1 tab and up to 5 edits | A conflict stops writes and preserves the latest draft. An invalid document waits for another edit. A rejection of an older snapshot allows a corrected one to proceed. | 16/16 | 7/7 | 376 | 12/12 |
| [LostSaveAck](../tla/LostSaveAck.tla) · up to 5 edits, 2 retries, 1 lost acknowledgement and 1 competing write | A newer save by the same tab can recover from an unacknowledged commit. Older requests and writes based on another tab’s superseded revision fail. Each tab has a fresh ID and saves in sequence. | 14/14 | 8/8 | 2,080 | 10/10 |
| [WorkspaceInit](../tla/WorkspaceInit.tla) · 1 to 3 tabs | Read failures and competing initializations preserve the existing workspace. The parser recognizes invalid responses. SQLite inserts are atomic. | 27/27 | 10/10 | 2,712 | 14/14 |
| [RunApproval](../tla/RunApproval.tla) · up to 3 attempts, 2 inputs, 0, 1, 2, 3, 5 or 10 candidates and 1 prior preview | Changed inputs invalidate approval. A saved preview or retry requires confirmation. Only a current candidate can proceed. Assumes one controller and eventual progress of enabled callbacks. | 17/17 | 9/9 | 3,566 | 22/22 |
| [QueueChoice](../tla/QueueChoice.tla) · up to 2 waiting steps with 2 images each, one choice | Only the selected step accepts the chosen image, even when both steps share candidates. One run may encounter cancellation, a lost or repeated request or a restart. | 14/14 | 3/3 | 478 | 7/7 |
| [QueueStop](../tla/QueueStop.tla) · 1 submission, 1 stop, 1 transport retry | Stopping before dispatch prevents submission. Once submitted, the client attempts cancellation by run ID without resending a stopped request. Server delivery and billing are outside the model. | 15/15 | 8/8 | 186 | 15/15 |
| [AckGap](../tla/AckGap.tla) · 1 tab, 1 canvas and 1 accepted run | The pending run keeps its Stop target and blocks another approval until the UI reflects the matching run. A fresh list includes every pending run and can omit older finished runs. | 9/9 | 5/5 | 150 | 11/11 |
| [StopRetry](../tla/StopRetry.tla) · 1 canvas, 2 pending runs, up to 3 attempts | A failed stop can be retried for the same run. While pending, a second click cannot send another cancellation. A late acknowledgement leaves the new submission alone. Assumes browser callbacks settle. | 8/8 | 7/7 | 163 | 15/15 |
| [PartialApproval](../tla/PartialApproval.tla) · 1 to 3 tabs, 1, 2, 3 or 5 inputs, 0 to 2 prior results, 2 duplicate receipts | A regular approval must match the stored partial result. A fresh estimate resumes at the first unfinished input. A forced run starts over. The model checks one analysis node and a single worker. | 11/11 | 6/6 | 3,347 | 15/15 |
| [CanvasStop](../tla/CanvasStop.tla) · 1 tab, 1 or 2 canvases, delayed callbacks | Stop applies only to the visible canvas. A late callback cannot release a newer submission. Acceptance includes a feed update and active cancellation is assumed to reach the server. | 4/4 | 3/3 | 231 | 5/5 |
| [BatchRetry](../tla/BatchRetry.tla) · 1, 2, 3, or 5 inputs, 1, 2, or 10 outputs, up to 3 runs | A normal retry skips completed requests. Changed settings or a forced run process every input. Requests run in order at a fixed rate and return the requested count on success. | 15/15 | 7/7 | 434 | 11/11 |
| [LibraryDraft](../tla/LibraryDraft.tla) · 1 open library, up to 2 images, 5 edits and 3 writes | Saving and favoriting share one pending write per image. A successful save clears only the submitted edit. Closing discards drafts. Assumes separate user events and eventual replies. Server write order is outside this model. | 19/19 | 8/8 | 2,574 | 16/16 |
| [CharacterUpload](../tla/CharacterUpload.tla) · 1 dialog, 0 to 5 files | Files settle in order. Failures leave successful uploads available. Closing stops the next upload and keeps late results out of the dialog. Assumes discrete selections, eventual replies and callbacks that complete. | 8/8 | 6/6 | 2,103 | 10/10 |
| [CharacterPhotos](../tla/CharacterPhotos.tla) · 1 dialog, 0, 1, 2, 3 or 5 photos, up to 3 selections or retries | Only the current selection can return verified photos. Errors, stale replies, incomplete metadata and duplicate content cannot enable the action. Assumes stable asset IDs, typed metadata and eventual completion of callbacks and requests. | 17/17 | 9/9 | 7,372 | 17/17 |
| [UploadDialog](../tla/UploadDialog.tla) · 1 file and 1 later dialog on the same canvas | Adding or replacing an image preserves a character draft or the template source captured at opening. The target stays valid and the user leaves the dialog open. | 11/11 | 5/5 | 99 | 10/10 |
| [UploadTarget](../tla/UploadTarget.tla) · 1 file and 2 canvases | An upload only attaches to a valid destination. Deleting the target still allows a library update. IDs stay unique. | 12/12 | 6/6 | 42 | 9/9 |
| [UploadOrder](../tla/UploadOrder.tla) · up to 5 uploads and 1 library selection | Only the latest selection can replace an image on a stable target. Earlier successful uploads still enter the library. Each upload carries one file and eventually settles. | 15/15 | 7/7 | 591 | 9/9 |
| [VersionHistory](../tla/VersionHistory.tla) · 0, 1, 2, 3, or 5 calls, one duplicate and one restart | Identical retries preserve one version. Conflicting writes fail. A late reply cannot open a branch after dismissal. One dialog has a stable source, unchanged retries, and fresh branch IDs. | 20/20 | 7/7 | 3,365 | 20/20 |
| [AssetPublish](../tla/AssetPublish.tla) · 0, 1, 2, 3, or 5 writers, up to 2 for termination | Concurrent writers share a complete grid preview or a single linked image without replacing it. Each writer owns its temporary file. Links are atomic, prior files are valid, and no external process removes them. Cleanup failure can leave a temporary file. | 23/23 | 5/5 | 677 | 10/10 |
| [PortableCanvas](../tla/PortableCanvas.tla) · 1 import, 0 to 5 originals, up to 2 edits and 1 conflicting writer | Archive validation and the standalone import POST publish all matching image rows together. The older single-request client ignores late responses after dismissal. Assumes a fresh canvas ID, immutable files, isolated SQLite writes and eventual responses. | 28/28 | 6/6 | 3,192 | 13/13 |
| [CanvasCommit](../tla/CanvasCommit.tla) · 1 editor import, 0, 1, 2, 3 or 5 new images, up to 2 edits, 2 replayed requests, 1 competing writer and 1 server crash | A rejected save preserves the editor and undo history. SQLite commits the copy and image rows together. A lost reply cannot authorize a stale overwrite. Assumes serialized writers, durable commits, valid existing files and eventual progress of callbacks and timers. | 33/33 | 17/17 | 60,041 | 28/28 |
| [CodexTurn](../tla/CodexTurn.tla) · 1 child, up to 2 early events, 1 dropped event, and 2 duplicates | Only a validated session can start a turn. Cancellation blocks late results. The model assumes ordered stdio, correct message parsing, stable tool configuration, and eventual local I/O. It abstracts each batch as one output. | 32/32 | 12/12 | 6,623 | 22/22 |
| [RuntimeQueue](../tla/RuntimeQueue.tla) · up to 5 runs, 2 crashes, 2 retries and 2 local slots | One GPT slot. A committed reply is reused. Uncertain delivery requires a new confirmation. One dependent sample follows each request. | 41/41 | 13/13 | 43,146 | 19/19 |
| [PreflightPause](../tla/PreflightPause.tla) · 1 GPT slot and up to 2 independent runs | Local ticket failures and explicit busy refusals let independent work proceed. Unknown outcomes pause GPT dispatch. The bridge, timers and scheduler eventually make progress. | 21/21 | 8/8 | 498 | 14/14 |
| [ResultAttach](../tla/ResultAttach.tla) · 1 node, up to 5 runs, 3 tabs and 2 crashes | Only the owner with matching inputs attaches a result. Stale saves replay changes or fail. The model excludes undo and edits that restore identical input values. | 34/34 | 9/9 | 41,094 | 20/20 |
| [DataTransfer](../tla/DataTransfer.tla) · 0 to 5 files, up to 2 interruptions | One offline migration, atomic links and renames, accurate record and file checks for images and indexed Reels media. An interrupted copy remains private or has fully published. | 36/36 | 6/6 | 1,178 | 18/18 |
| [ReelConsent](../tla/ReelConsent.tla) · 1 browser dialog, up to 5 reviews, 1 active request | Paid approval covers the current review only. Editing, closing, failed replies and duplicate clicks cannot authorize another plan. User events flush between renders and every server review receives a fresh ID. | 17/17 | 6/6 | 2,220 | 11/11 |
| [ReelApproval](../tla/ReelApproval.tla) · 1 reviewed ID, up to 5 approvals, 5 refresh requests and 2 restarts | A single server sends at most one authorized generation POST per ID. Losing the receipt cannot cause replay. A successful result appears once. A crash between rename and commit can leave an unindexed file. | 42/42 | 8/8 | 16,631 | 16/16 |

Across the latest checks for each model, all 641 runs and 256 reach checks passed. The runs explored 212,444 states in total and detected all 469 deliberate protocol defects. Progress checks assume that pending operations settle and runnable callbacks eventually run. SQLite has one writer and successful commits survive process exit. The models abstract away actual browser rendering, provider execution and billing, abrupt power loss and storage corruption.

## Prompt editing

The [editor tests](../tests/e2e/editor-ux.spec.ts) simulate an IME that reports key code 229 after clearing its composition flag. The [prompt tests](../tests/e2e/asset-recovery.spec.ts) check blank lines, paste, and undo across a mention replacement with the legacy editing command disabled. In a separate WebKit check, undo removed both a paste and the text typed immediately before it. Redo restored both. Chrome undid the paste on its own. On WebKit, reopening the saved prompt before pasting kept the prior text intact on undo.

[MentionHistory](../lean/Model/MentionHistory.lean) checks how the editor pairs extra undo events with redo events at a mention. Each skipped undo allows one matching redo to be skipped. Other input or a changed prompt resets the count. The proof assumes sequential, cancelable events and takes the text comparison as an input. The result applies to JavaScript when all counts stay at or below `2^53 - 1`. The check covered starting counts 0 through 4 and detected all eight mutations. The browser tests exercise the selection and stored text.

## Upscaler boundaries

[TileCrop](../lean/Model/TileCrop.lean) proves that the output tiles cover an axis of length `2L` without gaps or overlap. The input length `L` is between 1 and 4,194,304. The starting offset is between 0 and `L + 127`. Each tile doubles in size. Lean uses signed mathematical integers. The intermediate values stay below 2⁵³ in absolute value, so JavaScript can represent them exactly.

Lean proved the result for all inputs under these assumptions. The kernel rechecked 43 declarations with no unfinished proofs or new assumptions. A concrete example satisfied all hypotheses together. All 10 mutations broke the proof or its checks. The [differential test](../tests/tiles/tile-vectors.test.mjs) compared the actual JavaScript implementation with Lean on 274 inputs.

The benchmark-only [Rust record decoder](../tools/perf/lang/probe.rs) passed 62 Kani checks at unwind 8 and detected both byte-order and offset mutations. Production code uses TypeScript. The formal properties did not receive a separate independent review. These checks apply to the models and bounds above.

## Product placement in campaign exports

[ProductPlacement](../lean/Model/ProductPlacement.lean) checks the destination of a product image along each axis. Once the image has been scaled to fit, the integer span is between 1 and the frame length, the frame length is at most 1920 pixels, and the slider is an integer from 0 through 100. The offset rounds down, keeps the entire span in the frame, and reaches both edges at the slider endpoints.

The kernel replayed the proof and checked a concrete witness for its hypotheses. All six mutations were detected. The [differential test](../tests/campaign/placement-vectors.test.mjs) compares 16 boundary cases and 256 fixed-seed inputs against the TypeScript function. The [browser tests](../tests/e2e/campaign-export.spec.ts) separately check transparency, masks, and pixels in the downloaded PNGs. These checks do not assess likeness or the accuracy of generated labels.

## Workspace size

[WorkspaceBudget](../lean/Model/WorkspaceBudget.lean) checks the size rules for saving a workspace. The first ordinary save has a single 16 MiB limit. A versioned edit or prepared canvas import may include up to 16 MiB of input and a separate allowance for output equal to the greater of 16 MiB or the existing output size. The editor can use both allowances when importing into an empty library. The browser sends the event cursor in a header. The server still accepts older requests that include it in the body.

The arithmetic assumes uncompressed UTF-8 JSON, disjoint byte counts, an accurate or absent Content-Length, and sizes within the JavaScript safe integer range. It excludes field selection, conflicts and storage failures. The kernel rechecked 61 declarations and two witnesses. All 15 mutations were detected. The [HTTP tests](../tests/api/runtime.test.ts) exercise the byte boundary, a local merge, a prior cursor and a document without a cursor.

[VersionBudget](../lean/Model/VersionBudget.lean) checks that saving a named version uses the same input and output budgets as an edit. It assumes the same byte constraints and a separate envelope of up to 8 KiB for the validated version name, IDs and JSON syntax. The kernel checked 48 declarations and two witnesses. The checks detected all ten mutations. The [vector test](../tests/api/version-vectors.test.mjs) compares the budget calculation on 13 boundaries and 1,000 fixed-seed inputs. The [HTTP tests](../tests/api/runtime.test.ts) also save and restore a large canvas with real merge output.

## Canvas file limits

[ArchiveBudget](../lean/Model/ArchiveBudget.lean) checks the number of entries and the byte counts for each new ZIP entry. For integer inputs, the model accepts a positive entry exactly when the previous counts are nonnegative, the new entry count is at most 10,001, the total fits in 1 GiB and the entry fits its own limit. The manifest allows 64 MiB and an image allows 128 MiB. The server also checks the size of the entire file including ZIP headers. The proof covers entry sizes only.

The Lean kernel replay passed and all 10 mutations broke checks. The [TypeScript comparison](../tests/api/archive-vectors.test.mjs) matched 24 boundary cases and 1,000 fixed-seed vectors. Separate JavaScript tests rejected fractional and nonfinite inputs.

The editor stages originals before saving. If a link fails, the server removes the links created by that batch while it still holds the SQLite write lock. A failed unlink, process crash or failed SQLite commit can leave unregistered files on disk. The protocol model excludes browser termination and power loss.

## Character reference guides

The [extraction tests](../tests/unit/character-reference.test.ts) check evidence numbers, conflicting observations, selected suggestions, and the ordered input signature. They cover source names and roles that the app adds to the analysis request.

The [browser tests](../tests/e2e/character-reference.spec.ts) run simulated analyses and guide generations. They inspect new scene requests after the user changes photos, edits traits, or clears a suggestion. They also check that manual edits and saved profiles survive those changes. The [contact sheet tests](../tests/e2e/character-sheet.spec.ts) cover page boundaries, stale sources, failed loads, downloads, and PNG pixels. They verify that a new scene keeps the selected shots and literal text and drops links to the previous images.

[CharacterSheet](../lean/Model/CharacterSheet.lean) models the integer page and cell calculations in [sheetLayout.ts](../src/character/sheetLayout.ts). It assumes a nonempty array, a target in that array and a nonnegative integer requested page. The length and requested page are below 2³². Under those bounds, the target page contains its shot, the page stays in range after the list shrinks, and each of up to eight cells maps back to its index in a grid with at most four columns and two rows. The integer calculations fit JavaScript’s exact range. The proof does not cover browser image loading, image content or visual likeness.

Lean checked 56 declarations and four witnesses. The checks detected all 12 mutations. The [differential tests](../tests/character/sheet-vectors.test.mjs) matched all 16 boundaries and 1,000 fixed-seed cases. The [catalog test](../tests/unit/character-sheet.test.ts) also checks each shot for every nonempty guide size up to the catalog size.

## Reels timing and estimates

Lean proved both models for every input under their listed assumptions. It checked concrete examples satisfying each theorem's assumptions and replayed the declarations through its kernel. The [TypeScript comparisons](../tests/reels/) use boundary cases and 1,000 fixed-seed vectors per model. They test how faithfully the models represent the code.

| Model | Guarantee and bounds | Matching vectors | Defects detected |
| --- | --- | ---: | ---: |
| [ReelLimits](../lean/Model/ReelLimits.lean) | For media lasting 500–180,000 integer milliseconds, the selected range satisfies the exact mode limits and the generation estimate uses whole seconds. The model accepts signed integers beyond the JavaScript safe range as test inputs to the rejection guard. Fractional values, non-finite numbers and actual billing are excluded. | 1,021/1,021 | 12/12 |
| [ReelFrames](../lean/Model/ReelFrames.lean) | For clips of at least 500 ms in a timeline up to 90,000 ms, each cumulative endpoint rounds to the nearest 30 fps frame, ties up. Every clip has at least 15 frames and the total is at most 2,700. Integer products fit exactly in JavaScript numbers. The proof includes unreachable positive prefixes shorter than 500 ms and excludes FFmpeg execution. | 1,016/1,016 | 7/7 |

## Reproduce the formal checks

Set `F` to the installation directory of the `formal-verify` skill. Start in the repository root.

```sh
F='<skill-dir>'
export TLC_ENGINE=tlc
bash "$F/scripts/setup.sh" tla
bash "$F/scripts/setup.sh" lean "$PWD/lean"
for matrix in "$PWD"/tla/*.matrix
do
	bash "$F/scripts/tlc-matrix.sh" "$matrix"
	python3 "$F/scripts/mutate.py" "${matrix%.matrix}.mutations"
done
bash "$F/scripts/lean-check.sh" "$PWD/lean"
python3 "$F/scripts/mutate.py" "$PWD/lean/Model/ReelLimits.mutations"
elan run "$(cat lean/lean-toolchain)" lake --dir "$PWD/lean" env lean --run tests/reels/PrintVectors.lean | node tests/reels/reel-vectors.test.mjs
python3 "$F/scripts/mutate.py" "$PWD/lean/Model/ReelFrames.mutations"
elan run "$(cat lean/lean-toolchain)" lake --dir "$PWD/lean" env lean --run tests/reels/PrintFrames.lean | node tests/reels/frames-vectors.test.mjs
python3 "$F/scripts/mutate.py" "$PWD/lean/Model/ArchiveBudget.mutations"
elan run "$(cat lean/lean-toolchain)" lake --dir "$PWD/lean" env lean --run tests/api/PrintArchive.lean | node --import tsx tests/api/archive-vectors.test.mjs
python3 "$F/scripts/mutate.py" "$PWD/lean/Model/CharacterSheet.mutations"
elan run "$(cat lean/lean-toolchain)" lake --dir "$PWD/lean" env lean --run tests/character/PrintVectors.lean | node --import tsx tests/character/sheet-vectors.test.mjs
python3 "$F/scripts/mutate.py" "$PWD/lean/Model/MentionHistory.mutations"
python3 "$F/scripts/mutate.py" "$PWD/lean/Model/TileCrop.mutations"
npm run tiles
python3 "$F/scripts/mutate.py" "$PWD/lean/Model/WorkspaceBudget.mutations"
python3 "$F/scripts/mutate.py" "$PWD/lean/Model/VersionBudget.mutations"
elan run "$(cat lean/lean-toolchain)" lake --dir "$PWD/lean" env lean --run tests/api/PrintVersions.lean | node --import tsx tests/api/version-vectors.test.mjs
python3 "$F/scripts/mutate.py" "$PWD/lean/Model/ProductPlacement.mutations"
elan run "$(cat lean/lean-toolchain)" lake --dir "$PWD/lean" env lean --run tests/campaign/PrintVectors.lean | node --import tsx tests/campaign/placement-vectors.test.mjs
bash "$F/scripts/setup.sh" rust
bash "$F/scripts/kani-check.sh" "$PWD/tools/perf/lang"
python3 "$F/scripts/mutate.py" "$PWD/tools/perf/lang/probe.mutations"
```
