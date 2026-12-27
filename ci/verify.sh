#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1

docker build --target api -t karizmi-api:ci .
docker build --target web -t karizmi-web:ci .

# Each run owns its network, database and credentials. No host ports or .env.
run="karizmi-ci-$(openssl rand -hex 6)"
admin=$(openssl rand -hex 24)
app=$(openssl rand -hex 24)
docker network create "$run" >/dev/null
cleanup() {
  docker rm -fv "$run-web" "$run-api" "$run-db" >/dev/null 2>&1 || true
  docker network rm "$run" >/dev/null
}
trap cleanup EXIT
docker run -d --name "$run-db" --network "$run" --network-alias db \
  -e POSTGRES_USER=postgres -e POSTGRES_DB=karizmi -e POSTGRES_PASSWORD="$admin" \
  -e KARIZMI_APP_PASSWORD="$app" postgres:17-alpine >/dev/null
for i in {1..60}; do
  if docker exec "$run-db" pg_isready -h 127.0.0.1 -U postgres -d karizmi -q; then break; fi
  sleep 1
done
tr -d '\r' < apps/api/migrations/000_create_app_role.sh | docker exec -i "$run-db" sh
api=(--network "$run" -e "DATABASE_URL=postgres://karizmi_app:$app@db/karizmi"
  -e "SESSION_SECRET=$(openssl rand -hex 32)" -e "CSRF_SECRET=$(openssl rand -hex 32)"
  -e "MFA_ENCRYPTION_KEY=$(openssl rand -hex 32)" -e COOKIE_SECURE=true
  -e METRICS_ENABLED=false -e ENABLE_WORKERS=false)
for task in migrate seed; do
  docker run --rm "${api[@]}" -e "DATABASE_ADMIN_URL=postgres://postgres:$admin@db/karizmi" \
    karizmi-api:ci node "dist/db/$task.js"
done
docker run -d --name "$run-api" --network-alias api "${api[@]}" karizmi-api:ci >/dev/null
docker run -d --name "$run-web" --network "$run" --network-alias web karizmi-web:ci >/dev/null
docker exec -i "$run-api" node --input-type=module < ci/check.mjs
