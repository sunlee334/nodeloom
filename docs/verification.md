# Nodeloom verification

## Application tests

Run these commands in the repository root after `npm ci`.

```sh
npm test
npm run e2e
npm audit --omit=dev
```

The last local run passed 86 Node tests and 34 Chrome browser tests. The browser suite builds the production frontend and starts the server with temporary SQLite databases. The [history tests](../tests/e2e/history.spec.ts) cover restore, undo, source selection, comparisons, version branches, duplicate saves, and delayed responses. The [API tests](../tests/api/api.test.ts) open a database created before history support and simulate a failed snapshot insert.

The tests run ESRGAN Slim on a 625 × 625 sample and check the 1250 × 1250 download. All generation responses are simulated. [Codex protocol tests](../tests/unit/codex.test.ts) cover account checks, model discovery, unsupported combinations, tool restrictions, errors, and cancellation. [Subscription integration tests](../tests/api/subscription.test.ts) verify image and text requests, request deduplication, restoration, and refusal to use API billing when disconnected. [Browser tests](../tests/e2e/gpt.spec.ts) check defaults and per-node overrides, persistence, English and Korean labels, and a switch with storage disabled.

The Docker smoke check compared workspace, asset, and history responses before and after replacement. They matched. The app reached the Mac helper with no API key in the container. With Codex CLI 0.179.0 the account returned nine models. A separate local check stopped immediately before sending any turn. Both text and image session setup passed. Live generation, billing, and image quality remain unverified.

## Reproduced problems and fixes

| How to reproduce | What went wrong | What the regression test checks |
| --- | --- | --- |
| Change the order of reference inputs after generating an image. Restore it with the latest inputs. | Matching node IDs hid changes in the connections. | [Restoration](../src/studio/recipes.ts#L28) checks the original input order and groups. [The test](../tests/unit/recipes.test.ts#L260) also verifies that a replacement image on the same input still works. |
| Restore settings from a final prompt containing `@[Spring]` and copy the nodes. | The editor treated the literal text as a node reference. | [Restoration](../src/studio/recipes.ts#L14) records literal tokens. [The tests](../tests/unit/literal.test.ts) preserve the text and reject newly disconnected mentions. |
| Filter the gallery to a single result with no related images. | A request record enabled comparison with no second image. | [Result Studio](../src/studio/ResultStudio.tsx#L252) uses the same distinct, available images for the button and the viewer. [The browser tests](../tests/e2e/history.spec.ts#L132) also cover a related image outside the filter. |
| Select a different image in full-screen comparison and press Escape once. | The cancel event closed both dialogs. | [The comparison dialog](../src/canvas/blocks/Compare.tsx#L258) handles cancellation locally. [The browser test](../tests/e2e/history.spec.ts#L205) checks the selection and the second Escape. |

The node catalog refactor preserved the initial data, connection rules, and wire colors for all 121 ordered pairs of node types. Of those pairs, 40 allow a connection between two distinct nodes in an empty graph.

## Protocol checks

TLC 2.19 explored every ordering of the modeled steps at the sizes below. It found no violations. The state counts measure the search space. Reach checks verify that the model can reach specific situations, such as a late reply. Each mutation changes a copy of the model to introduce a specific defect. The last column counts the defects the checks detected.

| Model and bounds | Guarantee and assumptions | Runs | Reach checks | States | Mutations |
| --- | --- | ---: | ---: | ---: | ---: |
| [CanvasRun](../tla/CanvasRun.tla) · 1 to 3 starts, 0, 1, 2, 3, or 5 steps | A canvas rejects overlapping runs. Cancellation blocks later requests and patches. Synchronous hooks neither throw nor reenter. | 22/22 | 12/12 | 445 | 11/11 |
| [LocalJobs](../tla/LocalJobs.tla) · up to 5 requests, 2 IDs, and 2 restarts | The server dispatches and accounts for a job ID at most once. One process reserves jobs with durable SQLite transactions. | 20/20 | 10/10 | 5,260 | 14/14 |
| [WorkspaceSave](../tla/WorkspaceSave.tla) · 0, 1, 2, 3, or 5 edits | One tab sends one save at a time. Older replies cannot clear newer edits. Each change has a distinct object identity. | 8/8 | 4/4 | 425 | 8/8 |
| [WorkspaceInit](../tla/WorkspaceInit.tla) · 1 to 3 tabs | Read failures and competing initializations preserve the existing workspace. The parser recognizes invalid responses. SQLite inserts are atomic. | 27/27 | 10/10 | 2,712 | 14/14 |
| [RunApproval](../tla/RunApproval.tla) · up to 3 approvals, 2 inputs, 1, 2, 3, 5, or 10 candidates | Changed inputs invalidate approval. A preview cannot authorize the next request. The input comparison detects changes. | 14/14 | 6/6 | 804 | 11/11 |
| [BatchRetry](../tla/BatchRetry.tla) · 1, 2, 3, or 5 inputs, 1, 2, or 10 outputs, up to 3 runs | A normal retry skips completed requests. Changed settings or a forced run process every input. Requests run in order at a fixed rate and return the requested count on success. | 15/15 | 7/7 | 434 | 11/11 |
| [UploadTarget](../tla/UploadTarget.tla) · 1 file and 2 canvases | An upload only attaches to a valid destination. Deleting the target still allows a library update. IDs stay unique. | 12/12 | 6/6 | 42 | 9/9 |
| [VersionHistory](../tla/VersionHistory.tla) · 0, 1, 2, 3, or 5 calls, one duplicate and one restart | Identical retries preserve one version. Conflicting writes fail. A late reply cannot open a branch after dismissal. One dialog has a stable source, unchanged retries, and fresh branch IDs. | 20/20 | 7/7 | 3,365 | 20/20 |
| [AssetPublish](../tla/AssetPublish.tla) · 0, 1, 2, 3, or 5 writers, up to 2 for termination | Concurrent writes share one complete file without replacing it. Each writer owns its temporary file. Links are atomic, prior files are valid, and no external process removes them. Cleanup failure can leave a temporary file. | 23/23 | 5/5 | 677 | 10/10 |
| [CodexTurn](../tla/CodexTurn.tla) · 1 child, up to 2 early events, 1 dropped event, and 2 duplicates | Only a validated session can start a turn. Cancellation blocks late results. The model assumes ordered stdio, correct message parsing, stable tool configuration, and eventual local I/O. It abstracts each batch as one output. | 32/32 | 12/12 | 6,623 | 22/22 |

All 193 runs and 79 reach checks passed across 20,787 states summed over the runs. The checks detected all 130 deliberate protocol defects. Progress checks assume that pending operations settle and runnable callbacks eventually run. The models abstract away the browser, actual provider calls, concurrent edits across tabs, abrupt power loss, and storage corruption.

## Upscaler boundaries

[TileCrop](../lean/Model/TileCrop.lean) proves that the output tiles cover an axis of length `2L` without gaps or overlap. The input length `L` is between 1 and 4,194,304. The starting offset is between 0 and `L + 127`. Each tile doubles in size. Lean uses signed mathematical integers. The intermediate values stay below 2⁵³ in absolute value, so JavaScript can represent them exactly.

Lean proved the result for all inputs under these assumptions. The kernel rechecked 43 declarations with no unfinished proofs or new assumptions. A concrete example satisfied all hypotheses together. All 10 mutations broke the proof or its checks. The [differential test](../tests/tiles/tile-vectors.test.mjs) compared the actual JavaScript implementation with Lean on 274 inputs.

For each of the nine existing protocols and the tile proof, the previous sync was `7e39e31`. The source review covered the intervening commit `34144de` and local changes. All ten baseline comparisons were unchanged. Source references were refreshed for the eight protocols with affected files. CodexTurn is new. It does not check termination of actual OS processes, catalog pagination, or provider usage. The 22 injected faults were authored with the model. There were no independent reviewer mutations or reports. Baseline comparison detects changes to recorded specifications. A process with the same filesystem access could modify those records. The formal properties did not receive a separate independent review. These checks cover the models under the assumptions above. They do not establish correctness of the entire application.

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
python3 "$F/scripts/mutate.py" "$PWD/lean/Model/TileCrop.mutations"
npm run tiles
```
