#!/usr/bin/env bash
# The node answers its API, and is silent until it is told to meet peers.
set -e
cd "$(dirname "$0")/../goamp-node"
if curl -s -m 1 localhost:17472/ > /dev/null; then echo "FAIL: port 17472 is taken"; exit 1; fi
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

# It ends with the app that started it, however that ends.
mkfifo "$WORK/in"
"$WORK/node" --with-parent --api-port=17473 --data-dir="$WORK/data2" < "$WORK/in" 2> /dev/null &
CHILD=$!
exec 9> "$WORK/in"
for _ in $(seq 1 100); do curl -sf localhost:17473/health > /dev/null && break; sleep 0.1; done
kill -0 $CHILD || fail "a node with a living app ended"
exec 9>&-
for _ in $(seq 1 50); do kill -0 $CHILD 2> /dev/null || break; sleep 0.1; done
if kill -0 $CHILD 2> /dev/null; then kill $CHILD; fail "the node outlived the app"; fi
echo "PASS: ends with the app"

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
