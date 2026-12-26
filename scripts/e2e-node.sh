#!/usr/bin/env bash
# The node answers its API, and is silent until it is told to meet peers.
set -e
cd "$(dirname "$0")/../goamp-node"
WORK=$(mktemp -d)
go build -o "$WORK/node" ./cmd/goamp-node
"$WORK/node" --mode=client --api-port=17472 --data-dir="$WORK/data" &
NODE_PID=$!
trap 'kill $NODE_PID 2>/dev/null; rm -rf "$WORK"' EXIT
fail() { echo "FAIL: $1"; exit 1; }

for _ in $(seq 1 100); do
  curl -sf localhost:17472/health > "$WORK/health" && break
  sleep 0.1
done
grep -q '"status":"ok"' "$WORK/health" || fail "/health"
echo "PASS: /health ok"

command -v ss > /dev/null || { echo "SKIP: no ss, open ports not checked"; exit 0; }
# Sockets of the node besides its API on this computer.
outside() { ss -tuanpH | grep "pid=$NODE_PID," | grep -v "127.0.0.1:17472" || true; }
network() { curl -sf -X POST localhost:17472/network -d "{\"lan\":$1}" || fail "/network $1"; }

# Watched all the time: a connection may last a moment only.
for _ in $(seq 1 100); do
  [ -z "$(outside)" ] || fail "a new node opened: $(outside)"
  sleep 0.1
done
echo "PASS: silent from the start"
network true
sleep 1
[ -n "$(outside)" ] || fail "the network did not open"
echo "PASS: the network opens"
network false
sleep 1
[ -z "$(outside)" ] || fail "left open: $(outside)"
echo "PASS: silent again"
