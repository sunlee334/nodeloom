#!/bin/sh
set -eu

# Start PostgreSQL in a private network namespace, unreachable from the host.
image=${1:?Pass a Nodeloom Docker image}
p="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$p/.work"
npm install --prefix "$p/.work" --ignore-scripts --no-save --no-fund --no-audit fastify@5.12.8 pg@8.23.0 >/dev/null
password=$(node -p 'crypto.randomUUID()')
database=$(docker run --rm -d --network none -e "POSTGRES_PASSWORD=$password" postgres:18.6)
trap 'docker stop -t 5 "$database" >/dev/null' EXIT
for attempt in $(seq 1 30); do
  if docker exec "$database" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
for store in sqlite postgres; do
  for framework in express fastify; do
    docker run --rm --network "container:$database" -e "PERF_DB_PASSWORD=$password" \
      --mount "type=bind,src=$p/.work/node_modules,dst=/app/tools/perf/node_modules,readonly" \
      --mount "type=bind,src=$p/http.mjs,dst=/app/tools/perf/http.mjs,readonly" \
      "$image" node tools/perf/http.mjs "$framework" "$store"
  done
done
docker stats --no-stream --format '{{.MemUsage}}' "$database" >&2
