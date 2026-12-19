# Connect Nodeloom to ChatGPT in Docker

Use this guide to try the Docker helper while keeping the [Mac helper](../README.md#connect-chatgpt-on-your-mac) available. Run all commands from the repository root. Keep the same Compose project name so Docker can find your login on later launches.

## Start the helper and sign in

Build the web app and start only the `chatgpt` service. Your existing web server can keep running.

```sh
docker compose -f compose.yaml -f compose.chatgpt.yaml build app
docker compose -f compose.yaml -f compose.chatgpt.yaml up -d --build --wait chatgpt
docker compose -f compose.yaml -f compose.chatgpt.yaml exec chatgpt codex login --device-auth
```

Complete the sign-in in your browser. Keep the code private. [Codex device code login](https://learn.chatgpt.com/docs/auth) is in beta and may need to be enabled for your account or workspace. If sign-in fails, keep the Mac helper active.

Check that sign-in survives container replacement.

```sh
docker compose -f compose.yaml -f compose.chatgpt.yaml up -d --force-recreate --wait chatgpt
docker compose -f compose.yaml -f compose.chatgpt.yaml exec chatgpt codex login status
```

Confirm that Codex reports a ChatGPT login. Container health only checks whether the helper responds and rejects unauthenticated requests.

## Test in a separate workspace

Run a temporary web server with a new data directory on the Mac. Keep this terminal open.

```sh
trial_data="$(mktemp -d)"
NODELOOM_DATA="$trial_data" docker compose -f compose.yaml -f compose.chatgpt.yaml run --rm --no-deps -p 127.0.0.1:44174:4173 app
```

1. Open [the trial workspace](http://127.0.0.1:44174). In **ChatGPT settings**, click **Refresh models** and check the available models and reasoning effort levels.
2. To test generation, use a nonpersonal sample. Approved text, image, and reference-editing requests [use your ChatGPT allowance](https://learn.chatgpt.com/docs/image-generation). A canceled request may still count.
3. Check the results and model choices in the run history. Stop the trial with `Ctrl+C`. The trial files remain in `$trial_data`.

## Switch the main app or return to the Mac helper

Wait for active runs to finish before switching. Use this command to switch the main app to the Docker helper and for later launches.

```sh
docker compose -f compose.yaml -f compose.chatgpt.yaml up -d --build --wait
```

Open [Nodeloom](http://127.0.0.1:4173) and refresh the models. If the helper is unavailable, local editing remains available. The app never falls back to API billing.

To sign out of the Docker helper, run the following command while it is running.

```sh
docker compose -f compose.yaml -f compose.chatgpt.yaml exec chatgpt codex logout
```

To return to the Mac helper, make sure it is running. Restore the base Compose configuration and stop the Docker helper.

```sh
docker compose -f compose.yaml up -d --wait app
docker compose -f compose.yaml -f compose.chatgpt.yaml stop chatgpt
```

## Keep the two volumes private

Only the `chatgpt` service mounts `codex-auth` at `/home/node/.codex`. It runs as an unprivileged user and publishes no ports. The app reads a separate, short-lived connection ticket from the read-only `chatgpt-ticket` mount. The helper rotates the ticket on startup.

Keep both volumes out of project backups. Do not copy Mac credentials into Docker. Docker [retains named volumes](https://docs.docker.com/reference/cli/docker/compose/down/) across ordinary restarts. Running `docker compose down --volumes` with the overlay removes Compose-managed login volumes. Existing volumes set as external with `NODELOOM_AUTH_EXTERNAL=true` remain outside Compose's lifecycle. Set `NODELOOM_AUTH_VOLUME` to the existing volume name if it differs from the project's default. Keep the original Compose project name on subsequent launches.
