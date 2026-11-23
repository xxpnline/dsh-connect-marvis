#!/usr/bin/env bash
# M2 gate: unit suite + real chat integration + real DSH headless answer.
# Exit 0 and print M2_PASS only when all three hold.
set -uo pipefail

DSH="${DSH:-H:/deepseek/DeepSeek Harness.exe}"
BIN="${BIN:-H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js}"
P="${P:-H:/DeepSeek Harness/plugins/dsh-connect-marvis}"
A="${A:-H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/m2}"
mkdir -p "$A"
LOG="$A/m2.log"
: > "$LOG"

echo "== UNIT (node --test --test-reporter=tap)" | tee -a "$LOG"
node --test --test-reporter=tap "$P"/lib/*.test.mjs > "$A/unit.tap" 2>&1
UNIT_EXIT=$?
grep -E '^# (tests|pass|fail)' "$A/unit.tap" | tee -a "$LOG"
TESTS=$(grep -E '^# tests ' "$A/unit.tap" | awk '{print $3}')
FAILS=$(grep -E '^# fail ' "$A/unit.tap" | awk '{print $3}')
echo "UNIT_EXIT=$UNIT_EXIT TESTS=$TESTS FAILS=$FAILS" | tee -a "$LOG"

echo "== INTEGRATION chat (real gateway)" | tee -a "$LOG"
timeout 180 node "$P/scripts/integration.mjs" --case chat --out "$A" > "$A/integration-chat.log" 2>&1
INT_EXIT=$?
grep -E 'CHAT_OK|INTEGRATION_' "$A/integration-chat.log" | tee -a "$LOG"
echo "INT_EXIT=$INT_EXIT" | tee -a "$LOG"

echo "== HEADLESS (real DSH, real answer)" | tee -a "$LOG"
timeout 180 "$DSH" "$BIN" --profile marvis-test "只回复两个字：收到" > "$A/headless.out" 2> "$A/headless.err"
HEADLESS_EXIT=$?
HEADLESS_TEXT=$(tr -d '\r' < "$A/headless.out" | tr -d '\n')
echo "HEADLESS_EXIT=$HEADLESS_EXIT STDOUT=$HEADLESS_TEXT" | tee -a "$LOG"
if [ -s "$A/headless.err" ]; then echo "STDERR_HEAD=$(head -n 2 "$A/headless.err")" | tee -a "$LOG"; fi

PASS=1
[ "$UNIT_EXIT" -eq 0 ] || PASS=0
[ "${FAILS:-1}" = "0" ] || PASS=0
[ "${TESTS:-0}" -ge 25 ] || PASS=0
[ "$INT_EXIT" -eq 0 ] || PASS=0
grep -q '^CHAT_OK ' "$A/integration-chat.log" || PASS=0
[ "$HEADLESS_EXIT" -eq 0 ] || PASS=0
case "$HEADLESS_TEXT" in *收到*) ;; *) PASS=0 ;; esac

if [ "$PASS" -eq 1 ]; then
  echo "M2_PASS" | tee -a "$LOG"
  exit 0
fi
echo "M2_FAIL" | tee -a "$LOG"
exit 1
