# Local runtime measurements

Nodeloom keeps Node.js, TypeScript, Express, and SQLite. The three language probes spent more than 99% of their time appending and syncing records. With four clients, PostgreSQL saved about one millisecond at p95 for an Express receipt. A separate database service would add another startup dependency and a new backup procedure for a single user.

Measurements were taken on December 19, 2026 on an Apple M5 Pro with 15 CPU cores, 48 GiB of RAM and macOS 26.7.3. The Docker Engine 29.10.2 Linux ARM64 VM had 15 cores and 7.75 GiB. The Mac also ran other development tools. All times are milliseconds unless stated otherwise. Each p95 uses the nearest rank.

## Canvas and library

[The fixture](../tools/perf/seed.mjs) produces one legacy SQLite workspace with 25 independent branches of four nodes each. Each branch connects an image, a prompt, a generator, and an output. The library contains 10,000 distinct PNG originals with individual asset records and 640 × 320 WebP thumbnails. Half the originals are 2048 × 1024 and half are 4096 × 2048. Each image has a unique solid color. The fixture checks collisions and decodes representative original and thumbnail pairs. The entire library uses only 85 MiB on disk. Photographs, noisy textures and much larger compressed files need separate tests.

[The browser driver](../tools/perf/browser.mjs) uses a fresh 1440 × 900 Chrome 159.0.8154.108 context per navigation and excludes one warm-up per condition. It opens the library and searches for the Korean tag `강` and the English folder `Series 12`. The searches match 5,000 and 100 images respectively. The driver then clears search and selects the 100 favorites. The driver checks the first visible match and counts mounted cards. It also checks filtered counts on the new runtime. Controls are activated by DOM events. Library timings start at the input event and require two animation frames and the expected first result. Edit time starts at navigation and ends when an on-screen prompt can receive focus. Thumbnails can finish loading later.

[The test server](../tools/perf/server.mjs) uses the production application and frontend with an injected subscription. The simulated catalog responds after 1,100 ms. The mock generator checks the reference, model, and effort. It waits 200 ms and uses Sharp 0.35.6 to produce a distinct 1024 × 1024 WebP. No account, API key or live generation is used. Each trial saves a fresh 100-node version by HTTP and compares the full reloaded document with the saved canvas.

### Browser timings

The old UI at `5023f79` ran seven measured trials as a baseline. Each trial on the new runtime repeats these interactions and forces a fresh generation on `g-0`. The driver starts the receipt timer just before clicking approval. It stops the timer after the browser parses the run ID in the HTTP 202 response. Plan preparation, model discovery and any subsequent generation are outside that interval. Each trial waits for a successful run, verifies exactly one mock generation and closes the page before the next trial. The library grows by one asset per run.

| Browser operation        |      Old median (min–max) | Idle median / p95 | Background median / p95 |
| ------------------------ | ------------------------: | ----------------: | ----------------------: |
| Editable                 | 1,273.5 (1,232.2–1,279.4) |   157.80 / 175.50 |         154.25 / 172.90 |
| Open library             |       621.0 (619.1–625.0) |     57.85 / 84.60 |           53.25 / 75.60 |
| Korean tag               |       153.4 (151.4–154.8) |     33.20 / 34.10 |           32.95 / 34.50 |
| English folder           |          58.7 (57.0–61.4) |     33.30 / 34.50 |           33.20 / 34.60 |
| Clear search             |       435.6 (432.1–447.3) |     33.20 / 34.00 |           33.30 / 34.80 |
| Favorites                |          76.4 (68.1–84.4) |     33.50 / 34.30 |           33.40 / 35.10 |
| Approval through receipt |                         — |     77.05 / 85.50 |           76.20 / 86.00 |
| Save version             |          2.97 (2.57–3.44) |       2.71 / 5.13 |             3.52 / 8.75 |
| Restore version          |          1.31 (0.87–2.19) |       1.05 / 1.80 |             1.06 / 2.73 |

| Execution phase                   | Idle median / p95 | Background median / p95 |
| --------------------------------- | ----------------: | ----------------------: |
| Server receipt to mock invocation |      3.51 / 13.42 |             2.93 / 9.61 |
| Mock generation                   |   216.48 / 224.83 |         211.35 / 214.91 |
| Mock return to observed success   |     43.92 / 73.15 |           49.60 / 77.01 |
| Approval to observed success      |   288.80 / 324.60 |         287.90 / 321.80 |

Dispatch includes queueing, validating inputs and reading the reference. Success is polled every 25 ms plus request latency. The interval after generation therefore gives an upper bound on result persistence. The server and browser clocks differ. Measure the entire operation with the last row.

The first candidate `a132d0822678` completed 100 measured trials per condition with zero observed HTTP error responses, page exceptions, failed checks or timeouts. Every restored generation was downloaded and checked against the expected pixel. The new UI mounted 25 cards per initial view compared with 10,000 before. Both conditions met p95 targets of 2,000 ms to edit and 300 ms for search, filtering and receipt.

The two background loops completed 5,642 additional transforms during measured intervals at a median 36.1 transforms/s. Peak server memory reached 426 MiB at idle and 668 MiB under load.

### Repeat after recovery fixes

After hardening stale saves, dependency recovery and memory admission, we repeated both conditions on `0b64be3dde45`. Each condition passed 100 trials with zero timeouts, incorrect outputs or browser errors. Other verification processes ran on the host during part of the repeat. Small differences between the conditions should be treated as run-to-run variation. The images and generator are synthetic. The timings below exclude the initial warm-up and use milliseconds.

| Metric | Idle p95 | Two background loops p95 |
| --- | ---: | ---: |
| Editable | 176.50 | 159.70 |
| Open library | 83.40 | 68.10 |
| Korean tag | 34.10 | 34.10 |
| English folder | 34.10 | 34.20 |
| Favorites | 34.40 | 34.20 |
| Clear search | 34.10 | 34.10 |
| Approval through receipt | 84.10 | 77.80 |
| Receipt to dispatch | 4.75 | 10.81 |
| Mock generation | 222.39 | 213.98 |
| Mock return to observed success | 67.48 | 65.96 |
| Save version | 5.68 | 9.01 |
| Restore version | 2.01 | 1.40 |

The second run processed 5,875 background image transforms. The deployed image includes a subsequent layout adjustment for the reference optimization checkbox. The complete Chrome suite and three additional trials per condition passed on that revision (`71946a8dac31`).

### Background image work

An initial sweep used seven trials per setting on the old image and on runtime candidate `ac5452ba0d5f`. Each independent Sharp loop repeatedly decodes a rotating set of 16 fixture originals, resizes to 640 × 320, encodes WebP and pauses 30 ms. The loop runs inside the server process throughout navigation, library actions and mock generation. These transforms add concurrent work without consuming the generation slot. They do not approximate a neural upscaler's memory use or assess visual fidelity.

| Image     | Loops | Transforms/s | Server CPU cores | Peak MiB |    Edit | Clear search | Receipt |
| --------- | ----: | -----------: | ---------------: | -------: | ------: | -----------: | ------: |
| Old       |     1 |        17.57 |             0.82 |      344 | 1,267.9 |        436.3 |       — |
| Old       |     2 |        35.85 |             1.11 |      417 | 1,264.6 |        430.3 |       — |
| Old       |     4 |        71.96 |             1.75 |      544 | 1,263.5 |        434.0 |       — |
| Candidate |     1 |        19.02 |             0.45 |      558 |   141.8 |         33.1 |    71.9 |
| Candidate |     2 |        35.79 |             0.70 |      553 |   149.8 |         33.6 |    75.1 |
| Candidate |     4 |        68.69 |             1.41 |      537 |   151.9 |         33.1 |    76.4 |

Values are medians except peak process memory. CPU cores equal server CPU time divided by wall time for each trial and exclude Chrome. The workloads differ across builds because the old UI ends after filtering and version checks. On the candidate, two loops nearly doubled throughput over one, while four loops doubled CPU use over two and increased median approval-to-success time from 283 to 304 ms. We used two loops as the sustained background condition.

### Local 2× upscale

The [upscale probe](../tools/perf/upscale.mjs) ran the same ESRGAN Slim worker in a fresh Node process on a solid 2,048 × 1,024 PNG inside the ARM64 Docker image. The worker used two TensorFlow.js WebAssembly threads. One warm-up and three timed outputs had identical SHA-256 values and measured 4,096 × 2,048. The three timed runs took 23.63, 22.08 and 22.14 seconds. Synchronous model prediction accounted for 96.9–97.0% of wall time. The median run spent 21.49 seconds on prediction, 464 ms on tile processing outside prediction, 39 ms assembling pixels and 13 ms encoding PNG. Process launch, imports and data transfer account for additional time. Use a new inference backend as the next comparison point for upscale speed. A different HTTP language would leave this worker unchanged.

To reproduce with a local PNG of up to 4,194,304 input pixels, run the following after building the benchmark image.

```sh
docker run --rm -v "$PWD/tools/perf/upscale.mjs:/app/upscale.mjs:ro" \
  -v "$PWD/example.png:/tmp/example.png:ro" nodeloom-perf node upscale.mjs /tmp/example.png
```

## Language and storage probes

[The host driver](../tools/perf/compare.mjs) generates identical 2,048-byte commands for all five probes. Each round accepts 512 requests. It checks 512 duplicate keys and 512 conflicting revisions, then leaves 128 items in each of four states. The states represent waiting, cancelled, sent with an unknown outcome and completed. Each state change appends a record. The driver checks all 896 records byte for byte, both refusal counts and the state recovered for every ID after closing and reopening storage. All 50 measured rounds passed.

Node.js 24.15.0 runs the TypeScript probe with native type stripping. Go 1.27.4 and Rust 1.99.1 use optimized builds. Candidates rotate through all five positions twice after one excluded warm-up each. The clock starts with the commands loaded and the store open and ends after rebuilding state. Compiling, launch, opening the initial store and reporting results are excluded. Peak resident memory covers the whole standalone process via macOS `/usr/bin/time -l`. The table gives medians of ten rounds, with observed minima and maxima in parentheses. Receipt and cancel columns summarize each round's p95.

| Host probe                           |         Receipt p95 | Cancel p95 |         Round total | Close and replay | Time writing | Peak MiB |
| ------------------------------------ | ------------------: | ---------: | ------------------: | ---------------: | -----------: | -------: |
| TypeScript file                      |    4.20 (4.05–7.02) |       4.19 | 3,162 (2,885–4,436) |             0.51 |       99.77% |     74.1 |
| Go file                              |    4.96 (4.14–6.10) |       4.91 | 3,200 (2,964–3,631) |             0.63 |       99.93% |     11.3 |
| Rust file                            |    4.56 (4.12–6.76) |       4.61 | 3,221 (2,994–4,140) |             0.36 |       99.96% |      7.3 |
| TypeScript SQLite WAL                | 0.075 (0.064–0.089) |      0.070 |          46 (41–91) |             3.73 |       89.15% |     79.5 |
| TypeScript SQLite WAL with fullfsync |    4.69 (4.16–6.06) |       4.89 | 3,374 (3,184–3,950) |            13.60 |       99.41% |     79.5 |

Each file probe calls its standard library sync method after every append. SQLite commits one row per transaction with `synchronous=FULL`. Explicit `fullfsync=ON` on macOS changes the observed timing substantially. These APIs can use different storage barriers. The exercise covers logical replay after close. It cannot establish behavior on power loss, across machines or under real concurrent scheduler failures. Go and Rust used less memory in the small file probes. The elapsed ranges overlap, and both ports would need to share or duplicate the graph rules already used by the TypeScript client.

[The benchmark-only Rust check](../tools/perf/lang/probe.rs) checks that every 32-bit little-endian ID survives decoding in a 2,048-byte record with free state and revision bytes and zero padding. Kani 0.68.0 passed 62 checks at unwind 8, reaching 0, 511 and the largest unsigned 32-bit ID. Both wrong-offset and wrong-endianness mutations were detected. This check excludes the filesystem, command sequence and application runtime.

## HTTP and database candidates

[The Docker probe](../tools/perf/http.mjs) sends JSON over loopback with one or four clients. Each client submits an ID and a 2 KiB plan. It repeats the request, tries a conflicting plan, and cancels odd IDs. It checks HTTP status and echoed ID, closes the store connection, reopens it and verifies every ID, plan and cancellation. Each pairing uses its own Node process with an in-process HTTP client and a fresh table. SQLite uses WAL with `synchronous=FULL`. PostgreSQL 18.6 runs with default durability settings and a pool capped at four. PostgreSQL shares a private network namespace with the client.

After a 96-item warm-up, each pairing processes six batches of 256 new IDs in client order 1, 4, 4, 1, 1, 4. The latency columns show the median p95 over three batches at each concurrency. All four pairings recovered 1,632 of 1,632 expected rows. Reopen is a single measurement per pairing. Initial and peak resident memory include the HTTP client. The PostgreSQL service consumed a further 109.4 MiB in a Docker stats sample after the runs.

| Framework and store        | Receipt p95, 1 / 4 | Cancel p95, 1 / 4 | Reopen and read | Initial / peak MiB |
| -------------------------- | -----------------: | ----------------: | --------------: | -----------------: |
| Express 5.3.0, SQLite      |      1.207 / 1.880 |     1.090 / 1.608 |            3.46 |       62.0 / 261.6 |
| Fastify 5.12.8, SQLite     |      1.403 / 2.319 |     1.658 / 2.567 |            4.82 |       68.8 / 274.2 |
| Express 5.3.0, PostgreSQL  |      0.271 / 0.761 |     0.271 / 0.801 |            5.50 |       63.4 / 265.4 |
| Fastify 5.12.8, PostgreSQL |      0.390 / 0.880 |     0.388 / 0.876 |            4.73 |       68.0 / 265.9 |

The HTTP probe uses a single-row state machine. Graph validation, event publication, asset writes and browser rendering are outside its scope. The three short batches show no clear benefit from replacing Express. The Docker and macOS tables use different I/O paths and workloads and should be interpreted separately.

## Reproduction

Run from a clean checkout with Docker, Node.js 24.15 or compatible, npm and Chrome. `CHROMIUM_PATH` overrides the Mac Chrome executable. The driver falls back to Playwright's Chromium installation when that path is absent. The language test also needs `go` and `rustc`.

```sh
npm ci
docker build -t nodeloom-perf .
node tools/perf/compare.mjs
sh tools/perf/http.sh nodeloom-perf
mkdir -p tools/perf/.work
sh tools/perf/browser.sh nodeloom-perf 0 100 > tools/perf/.work/idle.jsonl
sh tools/perf/browser.sh nodeloom-perf 2 100 > tools/perf/.work/background.jsonl
```

The browser arguments are image, background loop count, sample count and optional mode. Each run binds a random loopback port and creates a disposable copy of the fixture. The browser script writes one JSON object per measured trial to standard output and reports minimum, median, p95 and maximum on standard error. A timeout, HTTP error response, browser exception, failed result or incorrect count terminates the run. A partial file does not qualify for comparison. Both scripts use test-only containers and leave the running Compose stack untouched. The HTTP script installs its optional pg and Fastify dependencies under `tools/perf/.work` with lifecycle scripts disabled. The browser fixture is cached in that ignored directory. To make an independent copy, run `node tools/perf/seed.mjs NEW_DIRECTORY` with an unused path.

To repeat the comparison against the previous UI, build its image from the old commit and use the current driver. The following commands also repeat the short background load tests.

```sh
git archive 5023f79 | docker build -t nodeloom-perf-base -
sh tools/perf/browser.sh nodeloom-perf-base 0 7 baseline
for loops in 1 2 4; do
  sh tools/perf/browser.sh nodeloom-perf-base "$loops" 7 baseline
  sh tools/perf/browser.sh nodeloom-perf "$loops" 7
done
```

The optional Rust check uses the `formal-verify` skill's Kani 0.68.0 helpers. Replace `<skill-dir>` with that skill's path.

```sh
skill_dir='<skill-dir>'
bash "$skill_dir/scripts/setup.sh" rust
python3 "$skill_dir/scripts/complete.py" "$PWD/tools/perf/lang/probe.rs" --new --no-fixes \
  --no-contract 'New benchmark decoder checked independently by compare.mjs'
```
