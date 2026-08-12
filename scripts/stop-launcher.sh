#!/bin/sh

set -eu

repo_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
support_dir="${AGENT_DASHBOARD_SUPPORT_DIR:-${HOME}/Library/Application Support/Agent Dashboard}"
pid_file="${support_dir}/server.pid"

if [ ! -s "$pid_file" ]; then
  printf 'No launcher-managed dashboard process is recorded.\n'
  exit 0
fi

server_pid=$(sed -n '1p' "$pid_file")
case "$server_pid" in
  ''|*[!0-9]*)
    printf 'The recorded PID is invalid; refusing to stop any process.\n' >&2
    exit 1
    ;;
esac

process_command=$(/bin/ps -p "$server_pid" -o command= 2>/dev/null || true)
case "$process_command" in
  *"${repo_root}/server.mjs"*) ;;
  '')
    : > "$pid_file"
    printf 'The recorded dashboard process is no longer running.\n'
    exit 0
    ;;
  *)
    printf 'PID %s does not belong to this dashboard; refusing to stop it.\n' "$server_pid" >&2
    exit 1
    ;;
esac

/bin/kill -TERM "$server_pid"
attempt=0
while /bin/kill -0 "$server_pid" 2>/dev/null && [ "$attempt" -lt 20 ]; do
  attempt=$((attempt + 1))
  sleep 0.25
done

if /bin/kill -0 "$server_pid" 2>/dev/null; then
  printf 'Dashboard did not stop after 5 seconds; PID left recorded.\n' >&2
  exit 1
fi

: > "$pid_file"
printf 'Stopped launcher-managed dashboard (PID %s).\n' "$server_pid"
