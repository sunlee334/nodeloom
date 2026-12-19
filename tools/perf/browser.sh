#!/bin/sh
set -eu

image=${1:?Pass a Nodeloom Docker image}
workers=${2:-0}
samples=${3:-100}
mode=${4:-runtime}
p="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$p/.work"
if [ ! -d "$p/.work/seed" ]; then node "$p/seed.mjs" "$p/.work/seed" >&2; fi
trial=$(mktemp -d "$p/.work/browser.XXXXXXXX")
cp -R "$p/.work/seed" "$trial/data"
container=$(docker run --rm -d -p 127.0.0.1::4173 --env "PERF_WORKERS=$workers" \
  --mount "type=bind,src=$trial/data,dst=/data" \
  --mount "type=bind,src=$p/server.mjs,dst=/app/tools/perf/server.mjs,readonly" \
  "$image" node tools/perf/server.mjs)
cleanup() {
  docker stop -t 2 "$container" >/dev/null || return
  rm -rf "$trial"
}
trap cleanup EXIT
url="http://$(docker port "$container" 4173/tcp)"
for attempt in $(seq 1 60); do
  if curl -fs "$url/perf" >/dev/null; then break; fi
  sleep 1
done
node "$p/browser.mjs" "$url" "$samples" "$mode"
