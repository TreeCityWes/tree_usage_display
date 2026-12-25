#!/usr/bin/env bash
# Linux, single systemd user service. Parse the entire function before changing revisions.
set -Eeuo pipefail
deploy_monitor() {
  [[ $# == 3 ]] || { echo "Usage: bash scripts/deploy.sh REVISION STORE_DIRECTORY LOCAL_ORIGIN" >&2; exit 2; }
  umask 077
  root=$(git rev-parse --show-toplevel)
  cd "$root"
  target=$(git rev-parse --verify --end-of-options "$1^{commit}")
  original=$(git rev-parse HEAD)
  previous=$(git symbolic-ref -q --short HEAD || echo "$original")
  data=$(realpath -e "$2")
  origin=${3%/}
  unit=usage-monitor.service
  service() { systemctl --user "$@"; }
  probe() { curl --noproxy '*' --max-time 5 -fsS -o /dev/null "$origin/api/auth/status"; }
  [[ "$origin" =~ ^http://[0-9.]+:[0-9]+$ && -f "$data/store.json" && ! -L "$data/store.json" ]]
  host=${origin#http://}
  host=${host%:*}
  if [[ "$host" != 127.0.0.1 ]]; then
    ip -o -4 addr show | awk '{split($4, parts, "/"); print parts[1]}' | grep -Fx "$host" >/dev/null
  fi
  [[ -d .next && -d node_modules && ! -L .next && ! -L node_modules ]]
  [[ $(service show "$unit" -p WorkingDirectory --value) == "$root" ]]
  exec 9>"$(git rev-parse --git-path monitor-deploy.lock)"
  flock -n 9
  service is-active --quiet "$unit"
  probe
  git merge-base --is-ancestor "$original" "$target"
  [[ -z $(git status --porcelain) ]]
  stage=$(mktemp -d "$(dirname "$root")/usage-monitor-before-upgrade-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
  echo "Private recovery directory $stage"
  printf '%s\n' "$original" > "$stage/previous"
  printf '%s\n' "$target" > "$stage/target"
  mkdir "$stage/build"
  git archive "$target" | tar -x -C "$stage/build"
  ( cd "$stage/build"
    unset NEXT_OUTPUT
    npm ci
    MONITOR_BUILD="$target" npm run build
    npm run smoke:integration
  )
  [[ $(git rev-parse HEAD) == "$original" && -z $(git status --porcelain) ]]
  service is-active --quiet "$unit"
  recover() {
    code=$?
    trap - EXIT INT TERM
    echo "Upgrade interrupted. Restoring $original from $stage" >&2
    service stop "$unit" || exit 1
    for dir in .next node_modules; do
      if [[ -d "$stage/$dir" ]]; then
        if [[ -e "$dir" ]]; then mv "$dir" "$stage/failed-$dir" || exit 1; fi
        mv "$stage/$dir" "$dir" || exit 1
      fi
    done
    if [[ -f "$stage/store.json" ]]; then
      cp -p "$stage/store.json" "$data/store.json.rollback-$$" || exit 1
      mv "$data/store.json.rollback-$$" "$data/store.json" || exit 1
    fi
    git switch "$previous" 2>/dev/null || git switch --detach "$original" || exit 1
    service start "$unit" || exit 1
    curl --noproxy '*' --retry 5 --retry-connrefused --max-time 5 -fsS -o /dev/null "$origin/api/auth/status" || exit 1
    exit "$code"
  }
  trap recover EXIT
  trap 'exit 1' INT TERM
  service stop "$unit"
  cp "$data/store.json" "$stage/store.pending"
  mv "$stage/store.pending" "$stage/store.json"
  mv .next node_modules "$stage/"
  git switch --detach "$target"
  mv "$stage/build/.next" "$stage/build/node_modules" .
  service start "$unit"
  curl --noproxy '*' --retry 5 --retry-connrefused --max-time 5 -fsS -o /dev/null "$origin/api/auth/status"
  service is-active --quiet "$unit"
  SMOKE_BASE="$origin" node --env-file-if-exists=.env scripts/smoke.mjs
  trap - EXIT INT TERM
  echo "Running $target. Keep $stage private until the upgrade is accepted."
}
deploy_monitor "$@"
