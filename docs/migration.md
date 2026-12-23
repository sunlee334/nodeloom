# Move a local Nodeloom library

Use the migration tool on your Mac before starting the new server on the destination. It copies a stopped Nodeloom store into a separate directory. Keep the old data path, server image, and Compose settings until you have tested the new library.

## Prepare

Install the repository dependencies with `npm ci` using Node.js 24.15 or later. Save your edits, close other tabs, and let active work finish. Keep a record of unfinished ChatGPT requests. Stop every writer to the old store, including any native server. For the Compose app, record the current image ID before stopping it.

```sh
docker inspect --format '{{.Image}}' "$(docker compose ps -q app)"
docker compose stop app
```

Choose the existing data directory and a fresh sibling directory. Substitute your own paths if you customized `NODELOOM_DATA`. The destination's parent must already exist. Use an ordinary local filesystem with hard link support, such as APFS. The tool rejects symlinks in the dataset and nested stores.

```sh
old="$HOME/Library/Application Support/Nodeloom"
new="$HOME/Library/Application Support/Nodeloom-runtime"
node server/migrate.ts --check "$old" "$new"
```

The check reports source row counts, the number of distinct files, and an estimate of the free space required. Leave room for filesystem overhead and future data. For a large store, time a trial copy to a separate path before scheduling downtime.

## Copy and verify

Run these in order. Stop on any error. Keep the source offline until verification finishes.

```sh
node server/migrate.ts "$old" "$new"
node server/migrate.ts --verify "$old" "$new"
```

The tool reads the SQLite database and its write-ahead log into private scratch space and uses SQLite backup there. It checks integrity and foreign keys, validates asset, version, job, and graph references, and compares a fingerprint of the schema and every database row. This preserves prompts, settings, templates, versions, snapshots, and incomplete requests without executing a job.

It checks original SHA-256 hashes against their filenames, decodes thumbnails and compares all copied files by digest. Multiple assets may reference one file. Connection tickets, Codex credentials, logs and unrelated files stay out of the copy.

The tool also copies the MP4 and M4A files registered in `reel_media` from `reels/`. It checks the references in generation history and rejects missing files, symbolic links, hard links to source files and altered copies. It skips temporary render directories and unregistered media. Older image-only libraries can migrate without a `reels/` directory. Fetch pending results before moving the library if possible. A remote job that has yet to finish still needs the original provider configuration after the move.

The new directory appears only after the staged copy passes verification. An interrupted copy can resume with the same command while the source remains unchanged. The tool rechecks existing files in the sibling `.nodeloom-transfer` directory. If the destination already exists, the command verifies it without replacing files. If the source changed or a file differs, keep both directories intact and use a fresh destination after investigating. A forced process exit can leave a private `.nodeloom-snapshot-*` or `.nodeloom-transfer.init-*` directory beside the target. Treat it as sensitive data.

## Cut over and roll back

The first launch creates separate canvas documents, a versioned workspace header, a searchable asset index and durable run tables. ChatGPT and native API mode read and write the same canvas documents. If only the legacy workspace exists, the server imports it once. If both formats exist, the versioned workspace opens first. Under **Manage canvases**, use **Show previous canvases** to open a copy of an older canvas or **Download previous document** to save the legacy JSON. The JSON references images in the library, so keep the image files too.

Older builds read the legacy workspace row and cannot see new changes. Always point an older build at the preserved original. The migration command targets the previous schema. Back up a running-version library by stopping its writers and copying the entire data directory.

The first launch upgrades the destination schema, so finish `--verify` **before** that launch. Start a trial instance on a temporary port and keep the old app stopped. Configure ChatGPT separately. The copy contains no login material.

```sh
NODELOOM_DATA="$new" PORT=54173 docker compose up --build -d --wait app
```

Open [the trial instance](http://127.0.0.1:54173). Click the canvas name and search for a former project name. Check that the matching canvases appear. Verify canvas and template counts, roles, mentions, model settings, the order of results, and saved versions. Download an original and compare its checksum with the source. Use a disposable trial copy for a restore that writes data. Avoid sending new generation requests during verification.

Before enabling edits, rehearse stopping the trial and restarting the previous image with its original Compose configuration and original data directory. Confirm the old workspace opens. Then stop the previous server, persist the verified new `NODELOOM_DATA` path in your local configuration and start the new app at its usual port. A one-time environment override lasts only for that command.

If checks fail before new edits, stop the trial and return to the previous image and data directory. If users have already made changes in the new store, stop writes and preserve both stores. Reconcile the additional edits and outputs before switching back. The migration tool does not merge divergent histories or downgrade a database. Keep the old data and backup until recovery has been verified.
