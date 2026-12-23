# Nodeloom

Nodeloom is a local, single-user image and video editor for Apple Silicon Macs. Connect reference images and prompts on a canvas, compare variations, and use a result as the starting point for the next image or a short video.

Each generation and upscale saves the inputs and connections behind it. You can reopen a result and restore its workflow without running it again. The interface supports English and Korean.

[Quick start](#quick-start) · [Connect ChatGPT](#connect-chatgpt) · [Node reference](#node-reference) · [Development](#development) · [Contributing](#contributing) · [License](#license)

![A portrait and a mountain reference feed a shared prompt and an Image Generator with two variations.](docs/preview.png)

| What you want to do | What you need |
| --- | --- |
| Explore the sample, import and organize images, compare results, upscale 2×, or restore a workflow | The local app. No account or API key required. |
| [Edit and export a Reel](#make-a-reel) | A local MP4 or MOV, or an accessible video file URL. Editing runs on your machine. |
| Generate a clip from character photos and a reference video | A separately billed fal.ai key or a configured local ComfyUI workflow. |
| Generate or edit images, analyze a reference, or refine a prompt | A ChatGPT account with access to the relevant Codex tools. Approved requests send the compiled prompt and any attached images to OpenAI and use your subscription allowance. |

## Quick start

For a new library, install Git and start Docker Desktop on your Mac. The first build needs an internet connection. Docker supplies Node.js and the local upscaler.

> [!IMPORTANT]
> Upgrading from the previous storage format? Follow the [migration guide](docs/migration.md) **before starting the new server**. Verify the copy before the first launch upgrades its database. Keep the old directory for rollback.

```sh
git clone https://github.com/sunlee334/nodeloom.git
cd nodeloom
docker compose up -d --build --wait
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). The first launch opens the [Alpine Lookbook sample](public/examples/). Use the globe menu in the top bar to switch from Korean to **English**. Your browser remembers the choice. Canvas names, prompts, and generated text stay as you wrote them.

### Upscale a sample without signing in

1. In **Image Generator**, click the second thumbnail. The preview shows a 625 × 625 image.
2. Drag the output port on the right into empty space and choose **Upscaler**.
3. Click **Upscale** on the new node. The preview changes to 1250 × 1250.
4. Drag the Upscaler's output port into empty space. Choose **Output**, then click **Download original** to save the PNG.
5. Hover over the enlarged preview and click **Open in Result Studio**. Click **Restore** to add a copy of its five connected nodes to the canvas. Press `⌘Z` to undo the copy.

Run `docker compose down` to stop the app. Your library stays on the Mac. Start it again with `docker compose up -d --wait`.

## Connect ChatGPT

The default configuration uses ChatGPT through Codex. If the helper is unavailable, AI jobs stop. Nodeloom never switches to API billing automatically. Choose one of the two helpers below.

### Run both services in Docker

In the repository root, create or edit `.env`. Add the following line, or uncomment it in a copy of [`.env.example`](.env.example). Keep your existing data path if you set one.

```dotenv
COMPOSE_FILE=compose.yaml:compose.chatgpt.yaml
```

```sh
docker compose up -d --build --wait
docker compose exec chatgpt codex login --device-auth
```

Approve the device sign-in in your browser. Keep the code private. Run `docker compose exec chatgpt codex login status` to confirm the login. In Nodeloom, open **ChatGPT settings** and click **Refresh models**.

Only the helper mounts the `codex-auth` volume. The web app reads a short-lived connection ticket from a separate, read-only mount. Keep the Compose project name stable and use `docker compose down` without `--volumes` to preserve the login. See [Docker sign-in and recovery](docs/docker-chatgpt.md) for existing volumes, sign-out, and switching helpers.

### Connect ChatGPT on your Mac

To reuse a Mac login, use the base [Compose file](compose.yaml) or the [native Node.js server](#development). Leave `COMPOSE_FILE` unset. Install Node.js 24.15 or later and the [Codex CLI](https://learn.chatgpt.com/docs/cli). The Docker helper pins Codex CLI 0.179.0.

```sh
npm ci
codex login
npm run chatgpt
```

Skip `codex login` if Codex already uses your ChatGPT account. Keep the helper terminal open. It listens on `127.0.0.1:44173` and writes a private connection ticket to the data directory. Use the same `NODELOOM_DATA` for the helper and the web server. Start the app in another terminal and click **Refresh models** in **ChatGPT settings**.

## Generate variations from two references

1. In **ChatGPT settings**, choose a model and reasoning effort for **Default image** and **Default text**. Both use **Extra high** (`xhigh`) when available and the model's own default otherwise. Individual AI nodes can override either setting. Choose **Default** on the node to follow the workspace again.
2. Drop two images onto a new canvas. Double-click their node titles to rename them `Portrait` and `Wardrobe`. Set their **Image role** fields to `Person` and `Outfit`.
3. Double-click empty space and add a **Prompt**. Type `@` and pick each node from the menu to create its connection. Try “Keep the face and expression from `@Portrait`. Use the jacket from `@Wardrobe`.”
4. Connect **Prompt** to **Image Generator**. Add a variation in the generator, such as *Use soft morning light.* Choose the image count, aspect ratio, and quality. Click **Generate image**, review the request count, and confirm.
5. Select a thumbnail and connect the generator to another **Image Generator** to change the pose. To keep a specific reference while you explore other variations, drag its thumbnail onto the canvas as an independent **Image** node.

Open **Node settings** on the generator to check the numbered references and copy the final prompt. Click a reference to inspect its original. If an upstream node sends multiple images with **All**, use **Request** to inspect each set of references and copy its prompt.

New generators start with two independent options enabled. **Face priority** uses the numbered **Person** references to guide facial features and asks the model to ignore faces in pose, outfit, and other references. **Natural photo** asks for realistic light and texture and limits retouching in photos. You can turn either option on for an older node. Restoring a saved result preserves its original prompt.

For a recurring character, connect the same clear face references to a shared **Prompt**. Give the other images roles such as **Pose** or **Outfit**. If a pose photo contains a different face, try a copy with its facial features obscured. Use **Compare** to check each result against the original character. These instructions guide the model and cannot guarantee a match.

Open **Characters** to combine cues from several photos or change the person in an existing shot. Choose **Add nodes**, check the references, and approve the run on the canvas. Pick a result in **Consistency guides** to save a profile and create views of that character. See the [Character studio walkthrough in Korean](docs/character-studio.md).

To make a visual reference guide for an existing character, open **Extract traits** and select 1 to 15 photos of the same person. Add the analysis node, then approve the image analysis on the canvas. Open the result and pick the face angles and full-body views you want. Check each observation against its numbered photos. Suggestions for hidden or conflicting traits stay out of the fixed prompt until you select them. Add the guide nodes and approve image generation separately.

Open **View contact sheet** on a finished guide. Check the views that match the character, then select **Use in new scene**. The studio carries the individual photos and shared traits forward. Describe the new scene and approve the new generator on the canvas. Save a profile to reuse the photos and traits across canvases. The scene description stays separate. To use the original photos directly, choose **Save profile or customize guides** in the review, then **New scene with this character**. Save edits before closing the review. You can also download each original or a PNG of the full page of up to eight views.

The [Korean character guide](docs/character-guide.md) shows how to choose a new character, build her reference set, and check consistency across scenes. Copy the [blank profile](docs/character-profile-template.md) for each character to keep her photos and appearance instructions together.

You can also wire images directly to the generator. Nodeloom combines ordinary references in input order and attaches each asset ID once per request. The selected GPT directs the built-in image tool. Aspect ratio and quality are requests, so the output can vary.

By default, Nodeloom sends the original reference files. **Optimize references** sends WebP copies at quality 90 with the long edge capped at 1,536 pixels. Originals and downloads stay unchanged.

![ChatGPT settings with separate model and reasoning effort controls for images and text.](docs/chatgpt-settings.png)

## Make a product ad

Click the canvas name in the top bar and choose **Insert influencer ad template**. Add a portrait and a different product photo to the two **Image** nodes. Check the numbered references and preservation instructions in **Node settings** before running the lifestyle or studio shot.

Use **Ad director** to create a fictional adult portrait, save a profile, and plan up to five shots with the same product. Each inserted shot is an editable **Image Generator**. Adding nodes does not send a request.

In **Ad review and export**, compare the selected draft with its references. For exact packaging artwork, overlay a transparent product PNG, mask the areas covered by fingers, and download a 1080 × 1350 or 1080 × 1920 PNG. Download your edits before closing the dialog. See the [Korean campaign guide](docs/influencer-campaigns.md) for the full workflow.

## Make a Reel

Open **Reels** in the toolbar. A shared Instagram, YouTube Shorts or TikTok link lets you view the post when the platform permits it. To work with the footage, upload an MP4 or MOV you have permission to use, or enter a direct HTTPS file URL that allows browser access.

1. Select a profile or choose a face and full-body photo from the library. Pick **Motion transfer**, **Replace subject**, or **Match style** and select a range. To edit an existing video directly, choose **Edit this video**.
2. For generation, review the exact references, instructions and price estimate. Set `FAL_KEY` on the server and restart it, or [configure ComfyUI](docs/reels-comfy.md). Approval sends the two photos, a silent clip and the prompt to the selected engine.
3. In **History**, click **Check status** to fetch the completed clip. Anyone with a fal media link can access the file. The app requests [24-hour expiry](https://fal.ai/docs/documentation/model-apis/media-expiration), so retrieve the result promptly.
4. In **Edit & export**, trim and order clips, add timed captions and music, then render and download the same 1080×1920 MP4 you previewed. Save your render before closing the studio. The timeline is temporary.

See the [Korean Reels guide](docs/reels-studio.md) for engine setup, limits and recovery.

## Node reference

Press `A` or double-click empty space to add a node. Drag between ports to connect nodes, or drag a port into empty space to see compatible nodes. Double-click a connection to remove it. The main image preview fits the entire image inside the node and preserves its aspect ratio. Double-click the preview for a full-screen view.

| Node | What it does | Runs on |
| --- | --- | --- |
| **Image** | Import a file or pick a library asset and assign its role. | Mac |
| **Prompt** | Share text and `@` references across generators. | Mac |
| **Image Generator** | Create images from text or edit connected images. | ChatGPT |
| **AI Assistant** | Refine text instructions before generation. | ChatGPT |
| **Image Analyzer** | Turn visual details into text for another step. | ChatGPT |
| **Text Merge** | Join text inputs in connection order. | Mac |
| **Compare** | View images side by side, with a slider, or in a grid. Pass a choice onward. | Mac |
| **Upscaler** | Double width and height with ESRGAN Slim. | Mac |
| **Output** | Download the selected file on demand. | Mac |
| **Note** | Leave instructions on the canvas. | Mac |
| **Group** | Organize and move related nodes together. | Mac |

### Choose what goes to the next node

| Image Generator mode | Downstream behavior |
| --- | --- |
| **Auto** | Send the first result by default. Click another thumbnail to change it. |
| **Select** | Pause the dependent branch until you confirm a choice. Independent branches can continue. |
| **All** | Process each image in the latest batch separately in the next generation, analysis, or upscale step. |

Only one input to a processing step can use **All**. Use **Compare** to narrow another batch to one image. A restored step can pin the exact input used in a previous request. Unpin it to process the full batch again.

### Run and recover work

Right-click a node to run it alone, run up to it, or run the steps after it. Use the run menu for a selection or the entire canvas. A normal run reuses matching results. **Regenerate** requests a fresh result.

Before you approve a run, check the canvas, target nodes, estimated requests and images, and where your inputs will go.

Open **Run queue** to follow work across canvases. **Needs attention** groups image choices, failures and unconfirmed deliveries. **Active** shows other running and queued work. **Finished** includes completed and stopped runs. Once the server accepts a run, you can close the tab. Keep the server running and the Mac awake.

- **During edits**, the run uses the approved inputs. Results from earlier settings remain available in **Result Studio** without replacing newer edits.
- **During a run**, the server sends one ChatGPT request at a time and allows up to two local workers. It limits new local work during editing or memory pressure.
- **After a restart**, the server resumes local and unsent work. If it cannot confirm delivery of a ChatGPT request, it pauses new GPT requests. Check saved results and subscription usage before choosing **Review and retry** or **Stop**. A request already sent can still count toward usage.
- **If an All batch fails or you stop it**, running the same step again with unchanged inputs reuses the completed results. If another tab has completed part of the batch since your estimate, review the updated estimate before running again. **Regenerate** reruns the full batch and keeps earlier images in the node gallery.
- **If Stop fails**, click it again while the run is still active. The toolbar keeps the original run selected while another tab submits work on the same canvas.
- **For an older text response**, open the original node’s details and expand the entry under **Run history**. Responses remain available there after the run leaves the recent queue.

ChatGPT and native API mode share one workspace when you use the same data directory. If the directory contains a document from the previous format, open **Manage canvases** and choose **Show previous canvases** to open a copy. **Download previous document** saves the original JSON.

After upgrading the server, copy any unsaved edits from older tabs before reloading them. If another tab saved first, automatic saving stops in this tab. Choose **Download draft** before reloading. The JSON file preserves your local edits and image references so you can reapply the edits to the latest workspace. The server rejects writes to an existing workspace that omit its revision.

The first ordinary workspace save must fit within 16 MiB. Canvas file imports, later workspace saves and named canvas versions allow 16 MiB of editable data and a separate 16 MiB for run results. If stored results already exceed that allowance, you can keep them while editing.

## Move a canvas to another library

Click the canvas name and choose **Download canvas**. The `.nodeloom` file contains the current layout, prompts, node settings, connections, selected results, and original images. It includes pinned inputs and previous results in node galleries. Images used only by an old Output or Compare connection are left out. Check the prompts and photos before sharing the file.

On the other Mac, click the canvas name and choose **Open canvas file**, or drop one `.nodeloom` file onto the editor. Nodeloom opens an editable copy and keeps the existing canvas. It reads the original images from the file without running any nodes. If an image is missing or damaged, Nodeloom reports the error.

The file captures results available when you start the download. Wait for a running job to finish if you need its output. In Select mode, a preview stays a preview. Choose **Continue with selected image** to send it to the next step. Saved versions, the run queue, billing records, and account settings stay in the source library.

Each file can hold up to 10,000 images and occupy up to 1 GiB. Before downloading, Nodeloom checks that the copy fits in an empty workspace. The destination also needs room for the copy alongside your existing canvases.

You can close the dialog while Nodeloom prepares the file. During the final save, the dialog stays open until the server replies. If you cancel during preparation, another tab saves first, or the copy exceeds the workspace limit, your current canvas and undo history stay available. The library gains no new images or canvas. If the server reply is lost, reopen the workspace and check for the copy before trying again.

## Find and reuse results

The node gallery lets you choose a result in place. In **Library**, search by name, folder, or tag, then use the side panel to inspect the image or add it to your canvas. **Reset filters** returns to the full library. When you import several images, Nodeloom identifies files it cannot read and continues with the rest.

Folder and tag edits stay with each image while you search, change filters, or switch images. Click **Save** for each image you want to update. Closing the library discards unsaved edits.

When you open the library from an **Image** node, choosing an asset fills the empty node or replaces its image. From a node that accepts references, the same action adds a connected **Image** node. Double-clicking an asset performs the action shown in the side panel.

**Result Studio** searches the current canvas, inputs and outputs from generation history, saved version previews, and the image you opened directly. For other originals, search **Library**.

Search results by prompt, model, canvas, name, or tag. Use `←` and `→` outside the search box to step through matches. Follow the reference and derived images to see how a result changed.

Double-click a node preview, choose **View original** in Library, or click the large image in Result Studio. Press `0` to fit the image, `1` for 100%, or `2` for 200%. Drag to pan when zoomed in. Press `Esc` to return to the same selection.

![Result Studio shows an upscaled image, its source, the five connected nodes, and restore options.](docs/result-studio.png)

| What to keep | How to reuse it |
| --- | --- |
| One image | Choose **Extract as an Image node** to keep the current image independently of the source gallery. |
| A generation or upscale | **Restore** copies the recorded inputs and connections to the current canvas or a new one. **Latest inputs** is available when the original nodes, groups, and input order still match. |
| A request | **Settings only** restores the final prompt, ordered references, and settings. Older results need a saved request record. |
| A whole canvas | Save a named version under **Canvas versions**. Opening it creates a new canvas with its layout, connections, selections, and viewport. |
| A reusable flow | **Save template** captures the selection when the dialog opens. With nothing selected, it captures the whole canvas. You can include references. Templates omit run history. Insert them from **Manage canvases**. |

Nodeloom records the inputs, upstream nodes, and effective settings for new generations and upscales. Restoring a result creates a copy without submitting a job. Imports and sample images have no generation record.

### Canvas controls

Click the canvas name in the top bar to open **Manage canvases**. Choose **New canvas**, enter a name, and click **Create**. To rename the current canvas, edit **Canvas name** and click **Save changes**.

Search for a canvas or template by name. If two older canvases have the same name, search by their former project names. Renaming a canvas preserves those search terms.

To delete a canvas, click its trash icon and confirm the name. Wait for any run on that canvas to finish or stop it first. You cannot undo deletion. Library images, run history, and saved versions remain available. Deleting the current canvas opens the first remaining canvas. Deleting the last one opens a blank canvas.

Find a node by name or type with `⌘K` or `Ctrl+K`. In **Add node** and **Find node**, use `↑` and `↓` to move through matches, `Enter` to choose, and `Esc` to close.

Hold Space and drag to pan. Pinch or scroll to zoom. Use **Auto arrange** in the bottom toolbar, or collapse individual nodes to save space.

| Action | Mac shortcut |
| --- | --- |
| Add a node | `A` |
| Find a node | `⌘K` |
| Fit to view | `F` |
| Run the selection | `⌘Enter` |
| Copy or paste | `⌘C` or `⌘V` |
| Duplicate | `⌘D` or Option-drag |
| Group | `⌘G` |
| Undo or redo | `⌘Z` or `⇧⌘Z` |
| Save now | `⌘S` |

## Storage and limits

Use one server per data directory and one browser tab for editing. Check the save indicator before closing the tab. Click **Retry** after a temporary failure. If the document exceeds the size limit, reduce it and edit again to resume saving.

| [Local setting](.env.example) | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4173` | Local web port on `127.0.0.1` |
| `NODELOOM_DATA` | `~/Library/Application Support/Nodeloom` | Library path on the Mac. Use an absolute path for overrides. Docker mounts it at `/data`. |
| `COMPOSE_FILE` | `compose.yaml` | Add `:compose.chatgpt.yaml` to run the Docker helper. |
| `TZ` | `Asia/Seoul` | App container time zone |

New runs store one canvas and the settings that changed for execution. This server can resume older runs. Before downgrading, finish pending work and restore a backup compatible with the older server. Older servers cannot resume runs saved in the new format.

Stop the server and Mac helper before copying the data directory. Include `nodeloom.sqlite`, its companion files, `originals/`, `thumbnails/` and `reels/`. Exclude any leftover `.nodeloom-chatgpt.json` ticket. Results and versions refer to stored images. Identical image bytes share a file.

| Input | Limit |
| --- | --- |
| Still image | PNG, JPEG, or WebP up to 32 MiB and 32 million pixels per file |
| References | Up to 16 images and 36 MiB total per request |
| Compiled prompt | 32,000 characters |
| Generation | 1–10 images per request at 1:1, 3:2, or 2:3 |
| Local 2× upscale | 4,194,304 input pixels per image |
| Reels video or music | 200 MiB per file, 0.5–180 seconds |
| Reels generation | 3–30 whole seconds for motion transfer, 3–15 for subject replacement and style |
| Local video export | 8 clips, 8 timed captions and 90 seconds total at 30 fps |

### Troubleshooting

| Symptom | What to check |
| --- | --- |
| The app does not open | Check `docker compose ps` and `docker compose logs --tail=50 app`. If the port is busy, set `PORT` in `.env` and run `docker compose up -d --wait` again. |
| The model list is empty | Check `docker compose exec chatgpt codex login status` for the Docker helper, or `codex login status` for the Mac helper. Click **Refresh models** after sign-in. |
| The sample appears instead of your library | Stop the app and check `NODELOOM_DATA` against your previous library path. Follow the [migration guide](docs/migration.md) if the old store needs an upgrade. |

## Development

Use Node.js 24.15 or later. To work alongside a running Docker instance, use a separate port and an empty data directory. These settings apply to the current shell.

```sh
npm ci
export NODELOOM_DATA="$(mktemp -d)"
export PORT=54173
npm run dev
```

Open [the development server](http://127.0.0.1:54173). To test a production build, stop the dev server with `Ctrl+C` and run `npm run build` followed by `npm start` in the same shell.

The native server also has an explicit `NODELOOM_PROVIDER=api` mode that reads `OPENAI_API_KEY`. This uses separate API billing and browser-managed execution. The supplied Compose files use the ChatGPT path. Keep test data separate from your main library.

### Where to make changes

| Area | Source |
| --- | --- |
| React app, autosave, and asset library | [`src/app/`](src/app/) |
| Reels studio and generation requests | [`src/reels/`](src/reels/), [`shared/reels.ts`](shared/reels.ts), [`server/reels/`](server/reels/) |
| React Flow nodes, layout, and connections | [`src/canvas/`](src/canvas/) |
| Queue controls, history, and restore | [`src/runs/`](src/runs/), [`src/studio/`](src/studio/) |
| Node definitions, prompt compilation, and execution rules | [`shared/graph/`](shared/graph/) |
| Express routes, image handling, and local upscaling | [`server/`](server/) |
| Run plans, scheduling, and recovery | [`server/runtime/`](server/runtime/), [`server/storage/`](server/storage/) |
| Codex connection and model discovery | [`bridge/`](bridge/) |
| Application tests and benchmark drivers | [`tests/`](tests/), [`tools/perf/`](tools/perf/) |

In the default configuration, the React client submits an approved plan to Express. The server records the run in SQLite before returning its ID. It dispatches local upscales to a worker and sends AI requests through the Codex helper. The client can reconnect and read saved results.

### Run the tests

```sh
npm test
npm run e2e
npm audit --omit=dev
```

The browser suite builds the frontend and uses Chrome on macOS. Set `CHROMIUM_PATH` to another executable or install Chromium with `npx playwright install chromium`. The tests use temporary data directories, simulated AI responses, and the real local upscaler.

See [verification commands and results](docs/verification.md) for the test suites, model checks, and tile boundary proof. The [runtime benchmarks](docs/runtime-benchmarks.md) describe the 100-node canvas and 10,000-image synthetic library.

## Contributing

- [Report a bug](https://github.com/sunlee334/nodeloom/issues/new) with your macOS version, launch method, steps to reproduce, and expected and actual results. A small graph using the bundled sample helps others reproduce it.
- For a behavior change, check the [current specifications](openspec/specs/). Include a focused test and list the checks you ran in the pull request. For UI changes, include both languages using [`t(ko, en)`](shared/i18n.ts).
- Use sample data in screenshots and logs. Keep personal images, prompts, databases, `.env`, device codes, and connection tickets out of issues and commits.

## License

This repository currently has no project-wide license. [`TileCrop.lean`](lean/Model/TileCrop.lean) carries a `GPL-3.0-only` notice for that file. The [bundled sample images](public/examples/) have no separate license listed.
