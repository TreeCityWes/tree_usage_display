#!/usr/bin/env bash
# Exercise both sides of the service switch without touching systemd or a real store.
set -euo pipefail
script=$(realpath scripts/deploy.sh)
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
mkdir "$sandbox/bin"
export PATH="$sandbox/bin:$PATH"
cat > "$sandbox/bin/systemctl" <<'STUB'
#!/usr/bin/env bash
case "$2" in
  show) pwd ;;
  stop) rm -f active ;;
  start) touch active ;;
  is-active) test -f active ;;
  *) exit 1 ;;
esac
STUB
cat > "$sandbox/bin/npm" <<'STUB'
#!/usr/bin/env bash
set -e
case "$*" in
  ci) mkdir node_modules ;;
  'run build') mkdir .next; echo new >.next/version ;;
  'run smoke:integration') test "$scenario" != build-failure ;;
  *) exit 1 ;;
esac
STUB
cat > "$sandbox/bin/node" <<'STUB'
#!/usr/bin/env bash
echo changed > data/store.json
test "$scenario" != start-failure
STUB
printf '#!/usr/bin/env bash\ntest -f active\n' > "$sandbox/bin/curl"
chmod +x "$sandbox/bin/"*
for scenario in success build-failure start-failure; do
  export scenario
  mkdir "$sandbox/$scenario"
  cd "$sandbox/$scenario"
  git init -q -b main
  git config user.name Fixture
  git config user.email fixture@example.invalid
  printf 'data/\n.next/\nnode_modules/\nactive\n' >.gitignore
  git add .gitignore
  git commit -qm original
  git switch -qc upgrade
  git commit --allow-empty -qm upgrade
  git switch -q main
  mkdir node_modules .next data
  touch active
  echo old >.next/version
  echo old >data/store.json
  if bash "$script" upgrade "$PWD/data" http://127.0.0.1:43127; then
    [[ $scenario == success && $(git rev-parse HEAD) == $(git rev-parse upgrade) && $(cat .next/version) == new ]]
  else
    [[ $scenario != success && $(git branch --show-current) == main && $(cat .next/version) == old && $(cat data/store.json) == old ]]
  fi
  [[ -f active && -d node_modules ]]
  echo "Passed $scenario"
done
