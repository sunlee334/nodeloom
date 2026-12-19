# Nodeloom

Nodeloom is a local web app for Apple Silicon Macs. Connect reference images and prompts on a canvas, compare variations, and use any result as the starting point for another image.

Choose **English** or **Korean** from the globe menu in the top bar. Nodeloom starts in Korean and remembers your choice in this browser. Switching languages keeps your project names, prompts, image roles, and generated text intact.

Nodeloom uses your ChatGPT subscription through Codex for image generation, analysis, and writing. You can try the sample, edit, compare, upscale, and restore previous work offline.

![The sample canvas connects a portrait and a mountain scene to a shared prompt and an Image Generator with two results.](docs/preview.png)

## Run Nodeloom

**Upgrading an existing library?** Follow the [offline migration guide](docs/migration.md) before starting this version. It keeps your previous database and originals available for rollback. Reload older tabs after switching.

### Docker Desktop with ChatGPT

Run the web app and Codex helper together on your Mac. For a fresh installation, add this line to the repository's local `.env` file.

```dotenv
COMPOSE_FILE=compose.yaml:compose.chatgpt.yaml
```

```sh
docker compose up -d --build --wait
docker compose exec chatgpt codex login --device-auth
docker compose exec chatgpt codex login status
```

Approve the device sign-in in your browser. Then open [Nodeloom on your Mac](http://127.0.0.1:4173) and refresh the models in **ChatGPT settings**. The helper keeps the login in its own Docker volume. The web app sees a temporary connection ticket. Subsequent launches only need `docker compose up -d --wait`. See [Docker sign-in and recovery](docs/docker-chatgpt.md) for details.

The following alternative uses a Mac helper with the base Compose file or a native Node.js server. Run only one web server per data directory.

### Connect ChatGPT on your Mac

Install Node.js 24.15 or later and the [Codex CLI](https://learn.chatgpt.com/docs/cli). This version was checked with Codex CLI 0.179.0. In the repository root, run the following commands. Skip the login step if Codex already uses your ChatGPT account.

```sh
npm ci
codex login
npm run chatgpt
```

Keep this terminal open. Start the web server in another terminal. On later launches, start the helper again with `npm run chatgpt`. If you start it after the web server, open **ChatGPT settings** and click **Refresh models**.

The [helper](bridge/) listens on `127.0.0.1:44173` and checks your [Codex login](https://learn.chatgpt.com/docs/auth). A private, temporary connection file in the data directory lets the web server contact it. Keep that file private. The container never needs your Codex login files or an OpenAI API key. The default configuration stops AI jobs when ChatGPT is unavailable and never switches to API billing automatically.

### Docker web app with the Mac helper

Start the Mac helper and use the base Compose file. Omit the `COMPOSE_FILE` line above when using this configuration.

```sh
docker compose up --build -d --wait
```

Open [Nodeloom at 127.0.0.1:4173](http://127.0.0.1:4173). Compose mounts your Mac's Nodeloom data directory at `/data`. Your work remains on the Mac when you run `docker compose down`.

Use `docker compose ps` to check the server and `docker compose logs -f app` to read its logs. Run `docker compose up -d --wait` to apply changes to [local settings](.env.example). If you change the data directory, restart the Mac helper to use the same path.

### Node.js

Install Node.js 24.15 or later. Run these commands in the repository root. Skip `npm ci` if you just installed the dependencies for the helper.

```sh
npm ci
npm run build
npm start
```

Open [Nodeloom at 127.0.0.1:4173](http://127.0.0.1:4173). On later launches, run `npm start`. Rebuild after you change the frontend. For development, use `npm run dev`. Press `Ctrl+C` to stop the server.

## Try the sample offline

The first launch loads the [Alpine Lookbook images](public/examples/) from disk. Follow these steps to double the resolution of one sample and restore its workflow.

1. Select a thumbnail in **Image Generator**. The large preview changes to that image.
2. Drag the output port on the right into empty space. Choose **Upscaler**.
3. Click the play button inside **Upscaler**. ESRGAN Slim runs on your Mac. The image size changes from 625 × 625 to 1250 × 1250.
4. Open **Result Studio** in the top bar. Select the enlarged image. The thumbnail below it links back to the original.
5. Click the purple restore button at the bottom right. A copy of the connected nodes appears in the current canvas. Press `⌘Z` to remove the copy.

To save the image to a file, use the download icon in **Result Studio** or connect an **Output** node. Downloads start only when you request them.

## Find and reuse a result

The gallery inside a node lets you preview and select images. Open **Result Studio** from the top bar or the image toolbar to search by name, tag, model, canvas, or prompt. Follow the reference and derived image thumbnails to see how an image changed.

![Result Studio shows the upscaled image, its source, the five connected nodes, and the restore options.](docs/result-studio.png)

| Goal | What to do |
| --- | --- |
| Compare variations | Click the split-view icon below the image. Choose side by side, slider, or grid view. |
| Keep one result as a reference | Click the arrow leaving a square. The new **Image** node keeps that image even if you change the original selection. |
| Reuse the prompt | Copy the final prompt from the details panel. |
| Rebuild a workflow | Restore the related nodes and connections. By default, Nodeloom uses the inputs recorded for that result and places the copy to the right of the current canvas. |
| Try a different input | Choose the latest values if the original nodes, groups, and input order still match. If the connections changed, use the recorded inputs. You can also restore to a new canvas. |
| Reuse only the settings | Restore the request settings, final prompt, and ordered references. Older results without a saved graph support this option when a request record exists. |
| Save the entire canvas | Open the second tab in **Result Studio**, enter a version name, and save. Opening a version creates a new canvas with the saved layout, connections, selections, and viewport. |

Restoring a result never runs a job or overwrites the original. Each new generation or upscale records its inputs and upstream nodes automatically. Images from the same request share a record of the effective model and reasoning effort. Sample images and imports have no generation record.

## Generate with ChatGPT

1. Click **ChatGPT** in the top bar. Choose a GPT model and reasoning effort separately for images and text. Nodeloom reads the available models and supported effort levels from Codex. These defaults apply across the workspace.
2. Drop reference images onto the canvas. Give each reference a role, such as subject, outfit, or background. Type `@` in a prompt to connect a reference, or drag between ports.
3. Connect a **Prompt** to **Image Generator**. Add instructions for this variation inside the generator. Choose the aspect ratio, quality, and image count.
4. Override the model or effort on **Image Generator**, **AI Assistant**, or **Image Analyzer** as needed. Choose **Default** for both fields to follow the workspace again. A model change resets unsupported effort levels. Higher effort can take longer.
5. Review the request count and confirm the run. Check the effective settings in the node history or Result Studio. Restoring a generation keeps the settings used for that result.

![ChatGPT settings with separate model and reasoning effort selectors for image and text tasks.](docs/chatgpt-settings.png)

The selected GPT directs the [built-in image tool](https://learn.chatgpt.com/docs/image-generation). The tool controls the underlying image model. Aspect ratio and quality are requests and may differ in the output. Your prompt and connected images go to OpenAI when you run the node. The graph stays on the Mac. ChatGPT usage limits apply. Check your account for remaining usage.

By default, reference files go to ChatGPT in their original format. **Optimize references** sends a WebP copy at quality 90, with the long edge capped at 1,536 pixels. Leave it off to preserve fine details. It never changes the original or your downloads.

### Run in the background

Open **Run queue** in the top bar to check progress across canvases, choose a result, stop work, or review a retry. After the server accepts a run, closing a tab leaves it running. Keep Docker running and the Mac awake. You can edit the graph while the server uses the approved inputs. Open **Result Studio** to restore an image produced with older settings.

Independent branches can proceed while one branch waits for your choice. The server sends one ChatGPT request at a time. It allows up to two local workers and limits new work during edits or memory pressure. After a restart it recovers saved results and resumes local and unsent work. If delivery is uncertain, it pauses new GPT requests. Review the prompt, references, results and subscription usage before choosing **Review and retry** or **Stop**.

See the [performance measurements](docs/runtime-benchmarks.md) for the 100-node canvas and 10,000-image library.

### Control which images move to the next step

Ordinary references go into one request. Nodeloom attaches each asset ID once. Choose a mode on **Image Generator** to control the next step.

| Mode | Behavior |
| --- | --- |
| **Auto** | Pass the first result by default. Select another thumbnail to change the result. |
| **Select** | Pause until you confirm a choice. Preview a candidate in the gallery or use a numbered button to confirm it immediately. |
| **All** | Run the next generation or upscale once for each image in the latest batch. Use **Compare** to choose one image before combining multiple batches. |

A restored step can pin the one batch image used for that request. Release the pin on the node to process the whole batch again.

Right-click a node to run it alone, run up to it, or run the steps after it. The run menu also supports a selection or the entire canvas. A normal run reuses matching results. Use the queue to retry an interrupted batch with its original inputs and skip completed requests. The circular arrow forces a new run.

Stopping a run prevents later steps and keeps late responses off the canvas. A request already sent can still count toward your subscription usage. Check the usage history before you retry.

## Edit and save

Double-click empty space to search the 11 node types. Double-click a connection to remove it. Drag with the space bar held down to pan. Use a pinch gesture or the mouse wheel to zoom.

| Action | Mac shortcut |
| --- | --- |
| Fit the canvas | `F` |
| Run the selection | `⌘Enter` |
| Copy or paste | `⌘C` or `⌘V` |
| Duplicate | `⌘D` or Option-drag |
| Group | `⌘G` |
| Undo or redo | `⌘Z` or `⇧⌘Z` |
| Save now | `⌘S` |

Use the project menu to create or duplicate a canvas. The save icon in the bottom toolbar creates a reusable template from the selection or the whole canvas. Templates can include references and omit run history. The asset library supports folders, tags, and favorites.

Use one browser tab for editing. Nodeloom autosaves changes but does not merge concurrent edits. Check the cloud icon before closing the page. If a save fails, click the icon to retry. A conflicting save from an older tab is rejected. Preserve your local changes before reloading.

### Storage and limits

Nodeloom is available on your Mac at `127.0.0.1`. Set `PORT` or `NODELOOM_DATA` in `.env` to change the host port or the absolute path to the data directory. The default directory is `~/Library/Application Support/Nodeloom/`.

Stop the server and the helper before you back up the directory. Exclude any leftover `.nodeloom-chatgpt.json` connection file. The data directory contains `nodeloom.sqlite`, `originals/`, and `thumbnails/`. Versions and results reference existing files. Identical image bytes share a file on disk.

| Input | Limit |
| --- | --- |
| Still images | PNG, JPEG, or WebP. Up to 32 MiB and 32 million pixels per file |
| References | Up to 16 images and 36 MiB total per request |
| Generated images | 1 to 10 per request. Aspect ratios of 1:1, 3:2, or 2:3 |
| Local 2× upscale | Up to 4,194,304 input pixels |

## Project layout

| Directory | Contents |
| --- | --- |
| [`src/app/`](src/app/) | App shell, dialogs, and workspace autosave |
| [`src/canvas/`](src/canvas/) | Nodes, editing and layout |
| [`src/runs/`](src/runs/) | Approval, progress, reconnects and queue controls |
| [`src/studio/`](src/studio/) | Result Studio, request history, and canvas restoration |
| [`shared/`](shared/) | Shared data types, model choices, and request formats |
| [`shared/graph/`](shared/graph/) | Input order, prompt compilation, estimates and execution rules |
| [`bridge/`](bridge/) | Docker and Mac connections to Codex |
| [`server/`](server/) | Local HTTP API, generation jobs, upscaler, and storage |
| [`server/runtime/`](server/runtime/) | Run plans, scheduler, resource limits and queue endpoints |
| [`server/storage/`](server/storage/) | SQLite documents, image index, attempts, recovery and migration |
| [`tools/perf/`](tools/perf/) | Isolated workload generators and benchmark drivers |
| [`tests/`](tests/) | Unit, API, browser, and upscaler checks |

## Run the tests

```sh
npm test
npm run e2e
npm audit --omit=dev
```

The browser tests use Chrome on macOS. Set `CHROMIUM_PATH` to another executable or install Chromium with `npx playwright install chromium`. Tests use temporary data directories and mock OpenAI responses. The upscaler runs locally.

See [verification results and commands](docs/verification.md) for test coverage, model checks, and the tile boundary proof.
