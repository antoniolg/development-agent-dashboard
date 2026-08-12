#!/bin/sh

set -eu

repo_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
target_app="${AGENT_DASHBOARD_APP_PATH:-${HOME}/Applications/Agent Dashboard.app}"
contents_dir="${target_app}/Contents"
marker_file="${contents_dir}/Resources/launcher-id"

if [ -e "$target_app" ] && { [ ! -f "$marker_file" ] || [ "$(sed -n '1p' "$marker_file")" != "io.devexpert.agent-dashboard" ]; }; then
  printf 'Refusing to overwrite an app not installed by this project: %s\n' "$target_app" >&2
  exit 1
fi

mkdir -p "${contents_dir}/MacOS" "${contents_dir}/Resources"
/usr/bin/install -m 0644 "${repo_root}/launcher/Info.plist" "${contents_dir}/Info.plist"
/usr/bin/install -m 0644 "${repo_root}/launcher/AppIcon.icns" "${contents_dir}/Resources/AppIcon.icns"
/usr/bin/install -m 0755 "${repo_root}/launcher/agent-dashboard" "${contents_dir}/MacOS/agent-dashboard"
printf '%s\n' "io.devexpert.agent-dashboard" > "$marker_file"
printf '%s\n' "$repo_root" > "${contents_dir}/Resources/dashboard-root"
/usr/bin/touch "$target_app"

printf 'Installed %s\n' "$target_app"
