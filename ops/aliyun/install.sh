#!/usr/bin/env bash
set -euo pipefail
if [ "$(id -u)" -ne 0 ] || [ "$#" -ne 1 ]; then
  echo 'Usage: sudo bash ops/aliyun/install.sh /path/to/verified/build/tree' >&2
  exit 2
fi
umask 077

tree=$(realpath "$1")
root=/opt/campus-showcase
data=/var/lib/campus-showcase
settings=/etc/campus-showcase/runtime.env
node=/usr/local/bin/node
service=campus-showcase.service
origin=http://127.0.0.1:3100
"$node" -e 'if (process.versions.node.split(".")[0] !== "24") throw Error("Install Node.js 24 at /usr/local/bin/node")'
test -f "$tree/.next/standalone/server.js"
test -d "$tree/.next/standalone/.next/static"
test -d "$tree/public/models"

if ! id campus-showcase >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /sbin/nologin campus-showcase
fi
install -d -m 0755 "$root" "$root/releases"
exec 9>"$root/deploy.lock"
flock -n 9
install -d -m 0700 "$root/backups" /etc/campus-showcase
install -d -m 0700 -o campus-showcase -g campus-showcase "$data"
if [ ! -e "$settings" ]; then
  {
    printf 'CAMPUS_DATA_DIR=%s\n' "$data"
    printf 'ADMIN_SETUP_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'CONVERTER_TOKEN=%s\n' "$(openssl rand -hex 32)"
  } > "$settings"
fi
chmod 0600 "$settings"

release=$(mktemp -d "$root/releases/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
cp -a "$tree/.next/standalone/." "$release/"
install -d -m 0755 "$release/migration/ops/aliyun" "$release/migration/lib/runtime"
install -m 0644 "$tree/ops/aliyun/migrate.mjs" "$release/migration/ops/aliyun/"
install -m 0644 "$tree/lib/runtime/sqlite.mjs" "$release/migration/lib/runtime/"
cp -R "$tree/drizzle" "$release/migration/"
chmod 0755 "$release/migration" "$release/migration/ops" "$release/migration/lib"
chmod -R a+rX "$release/migration/drizzle"
chown -R root:root "$release"
chmod 0755 "$release"
previous=$(readlink "$root/current" || true)
backup=
switched=false
touched=false

rollback() {
  echo "Deployment failed. Logs: journalctl -u $service -n 100" >&2
  if ! $touched; then
    if [ -n "$previous" ]; then systemctl start "$service" || true; fi
    return
  fi
  systemctl stop "$service" || true
  if [ -n "$previous" ] && [ -n "$backup" ]; then
    # Preserve the failed state for diagnosis and restore the matched snapshot.
    mv "$data" "$data.failed-$(basename "$release")" || return
    install -d -m 0700 -o campus-showcase -g campus-showcase "$data" || return
    tar -xpf "$backup" -C "$data" || return
    ln -sfnT "$previous" "$root/current" || return
    systemctl start "$service" || true
    echo "Restored previous release and data from $backup" >&2
  elif $switched; then
    rm -f "$root/current"
    echo "Initial deployment data kept at $data for a retry." >&2
  fi
}
trap 'rc=$?; trap - EXIT; if [ "$rc" -ne 0 ]; then rollback; fi; exit "$rc"' EXIT

install -m 0644 "$tree/ops/aliyun/$service" "/etc/systemd/system/$service"
systemctl daemon-reload
if [ -n "$previous" ]; then
  systemctl stop "$service"
  snapshot="$root/backups/$(basename "$release").tar"
  tar -cf "$snapshot.partial" -C "$data" .
  mv "$snapshot.partial" "$snapshot"
  backup=$snapshot
fi

touched=true
# Use the service account for SQLite ownership while keeping secret delivery
# through systemd and root-only deployment commands.
CAMPUS_DATA_DIR="$data" runuser -u campus-showcase --preserve-environment -- \
  "$node" "$release/migration/ops/aliyun/migrate.mjs"
ln -sfnT "$release" "$root/current"
switched=true
systemctl start "$service"

for attempt in {1..30}; do
  if curl -fsS --max-time 2 "$origin/api/admin/status" >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS --max-time 5 "$origin/api/admin/status" >/dev/null
SITE_URL="$origin" "$node" --env-file="$settings" "$tree/scripts/admin/seed-models.mjs"
SITE_URL="$origin" "$node" --env-file="$settings" "$tree/ops/aliyun/bootstrap.mjs"
curl -fsS --max-time 20 "$origin/" >/dev/null
systemctl enable "$service"
trap - EXIT
printf 'Active release: %s\n' "$release"
if [ -n "$backup" ]; then printf 'Matched data snapshot: %s\n' "$backup"; fi
