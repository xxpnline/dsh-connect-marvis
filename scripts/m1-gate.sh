#!/usr/bin/env bash
# M1 gate: install the skeleton into marvis-test and prove the route is mounted.
set -u
export ELECTRON_RUN_AS_NODE=1
DSH="H:/deepseek/DeepSeek Harness.exe"
BIN="H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js"
P="H:/DeepSeek Harness/plugins/dsh-connect-marvis"
SHIM="H:/DeepSeek Harness/.dsh-tmp/marvis-gate0/pnpm-shim"
A="H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts"
export PATH="$SHIM:$PATH"
OUT="$A/m1"; mkdir -p "$OUT"
: > "$OUT/m1.log"
log() { printf '%s\n' "$*" | tee -a "$OUT/m1.log"; }
run() { log "\$ $*"; "$@" >> "$OUT/m1.log" 2>&1; log "EXIT=$?"; }

log "== M1 install =="
run timeout 120 "$DSH" "$BIN" plugin --profile marvis-test add "$P"

log "== dump-config mentions =="
DUMP="$(timeout 60 "$DSH" "$BIN" --profile marvis-test --dump-config 2>>"$OUT/m1.log")"
printf '%s\n' "$DUMP" > "$OUT/m1-dump-config.txt"
M=$(printf '%s\n' "$DUMP" | grep -c 'dsh-connect-marvis')
log "DUMP_MENTIONS=$M"

log "== headless must reach the stub =="
timeout 90 "$DSH" "$BIN" --profile marvis-test "只回复两个字：你好" > "$OUT/m1-headless.out" 2> "$OUT/m1-headless.err"
RC=$?
log "HEADLESS_EXIT=$RC"
log "STDERR_FIRST=$(head -2 "$OUT/m1-headless.err" | tr -d '\r' | tr '\n' ' ')"
if [ "$M" -ge 2 ] && [ "$RC" = "1" ] && grep -q 'MARVIS_NOT_IMPLEMENTED' "$OUT/m1-headless.err"; then
  log "M1_PASS"
else
  log "M1_FAIL"
fi
