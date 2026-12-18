#!/usr/bin/env bash
# The reference implementation against a fresh scaffold, as an
# implementation repository runs it: pin, fetch, start, verify.
# Run by `task check:example`.
set -euo pipefail

root=${1:?usage: check.sh <sysspec repo root>}
sysspec="node $root/cli/dist/cli.mjs"
port=3917
tmp=$(mktemp -d)
pid=
cleanup() {
  [ -n "$pid" ] && kill "$pid" 2>/dev/null
  chmod -R u+w "$tmp" && rm -rf "$tmp"
}
trap cleanup EXIT

$sysspec init "$tmp/specs-repo" --org com.example >/dev/null
cd "$tmp/specs-repo"
git init -q -b main .
git add -A
git -c user.email=ci@example.com -c user.name=ci commit -qm "chore: scaffold"
git tag greeter/v1.0.0

mkdir "$tmp/greeter-service"
cd "$root/examples/greeter-service"
cp -r package.json package-lock.json cucumber.mjs server.mjs steps "$tmp/greeter-service/"
cd "$tmp/greeter-service"
$sysspec pin greeter --repo ../specs-repo
$sysspec fetch
npm ci --no-audit --no-fund >/dev/null

PORT=$port ORG=com.example node server.mjs &
pid=$!
for _ in $(seq 1 20); do
  # Any HTTP answer, a 404 included, means it is listening.
  curl -s -o /dev/null "http://localhost:$port/" && break
  sleep 0.5
done

EVENTS_URL=ws://localhost:$port/events $sysspec verify \
  --base-url "http://localhost:$port" --events-url "ws://localhost:$port/events" \
  --proxy-port 9911 --null-port 9912 -- npx cucumber-js
