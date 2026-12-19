# Nodeloom

Nodeloom is a local web app for Apple Silicon Macs. Connect reference images and prompts on a canvas, compare variations, and use any result as the starting point for another image.

The interface is in Korean. You can try the sample project, compare images, upscale them, and restore previous work without an API key. Image generation and AI text tools use the OpenAI API.

![The sample canvas connects a portrait and a mountain scene to a shared prompt and an Image Generator with two results.](docs/preview.png)

## Run Nodeloom

Install Node.js 24.15 or later. Run these commands in the repository root.

```sh
npm ci
npm run build
npm start
```

Open [Nodeloom at 127.0.0.1:4173](http://127.0.0.1:4173). On later launches, run `npm start`. Rebuild after you change the frontend. For development, use `npm run dev`. Both servers use the same port and data directory by default. Press `Ctrl+C` to stop the server.

## Try the sample without an API key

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

Restoring a result never runs a job or overwrites the original. Each new generation or upscale records its inputs and upstream nodes automatically. All images in one response share the same request and cost. Sample images and imports have no generation record.

## Generate with OpenAI

1. If `.env` does not exist, copy [`.env.example`](.env.example) to `.env` in the repository root.
2. Set `OPENAI_API_KEY` in `.env`. Restart the server and reload the page. The server reads the key. The settings panel shows whether a key is present.
3. Drop reference images onto the canvas. Double-click each node title to rename it. Give each reference a role, such as subject, outfit, or background.
4. Type `@` in **Prompt** or **Image Generator** to connect a reference. You can also drag between ports.
5. Connect a shared **Prompt** to **Image Generator**. Add instructions for this variation inside the generator. Inspect the final prompt and input order in the node settings.
6. Choose the model, aspect ratio, quality, and image count. Review the estimated requests and cost before you approve the run. If the inputs change, review the new estimate.

The [server](server/jobs.ts) uses `gpt-image-2.6-flare` by default and also accepts `gpt-image-2.6-sunburst`. **AI Assistant** and **Image Analyzer** use `gpt-5.4-mini`. These nodes send the prompt and applicable images to OpenAI. The saved graph stays on your Mac.

Nodeloom estimates costs with [local rates](shared/price.ts) and reported usage. The settings panel shows totals for the current canvas and the current month. Requests with unknown usage are excluded. Check your API account for actual charges.

### Control which images move to the next step

Ordinary references go into one request. Nodeloom attaches each asset ID once. Choose a mode on **Image Generator** to control the next step.

| Mode | Behavior |
| --- | --- |
| **Auto** | Pass the first result by default. Select another thumbnail to change the result. |
| **Select** | Pause until you confirm a choice. Preview a candidate in the gallery or use a numbered button to confirm it immediately. |
| **All** | Run the next generation or upscale once for each image in the latest batch. Use **Compare** to choose one image before combining multiple batches. |

A restored step can pin the one batch image used for that request. Release the pin on the node to process the whole batch again.

Right-click a node to run it alone, run up to it, or run the steps after it. The run menu also supports a selection or the entire canvas. A normal run reuses matching results and resumes an interrupted batch at the first unfinished request. The circular arrow forces a new run.

Stopping a run prevents later steps and keeps late responses off the canvas. A request already sent can still finish and incur a charge. Check the usage history before you retry.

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

Use one browser tab for editing. Nodeloom autosaves changes but does not merge concurrent edits. Check the cloud icon before closing the page. If a save fails, click the icon to retry. Reopening the app does not resend unfinished requests.

### Storage and limits

The server listens on `127.0.0.1`. Set `PORT` or `NODELOOM_DATA` in `.env` to change the port or data directory. The default directory is `~/Library/Application Support/Nodeloom/`.

Stop the server before you back up the entire directory. It contains `nodeloom.sqlite`, `originals/`, and `thumbnails/`. Versions and results reference existing files. Identical image bytes share a file on disk.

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
| [`src/canvas/`](src/canvas/) | Node components, graph operations, prompt mentions, and execution |
| [`src/studio/`](src/studio/) | Result Studio, request history, and canvas restoration |
| [`shared/`](shared/) | Data types and pricing shared by the browser and server |
| [`server/`](server/) | Local HTTP API, generation jobs, upscaler, and storage |
| [`tests/`](tests/) | Unit, API, browser, and upscaler checks |

## Run the tests

```sh
npm test
npm run e2e
npm audit --omit=dev
```

The browser tests use Chrome on macOS. Set `CHROMIUM_PATH` to another executable or install Chromium with `npx playwright install chromium`. Tests use temporary data directories and mock OpenAI responses. The upscaler runs locally.

See [verification results and commands](docs/verification.md) for test coverage, model checks, and the tile boundary proof.
