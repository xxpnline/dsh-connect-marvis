#!/usr/bin/env bash
# M4 gate: full real integration suite + E2E (install/remove/reinstall/fresh-profile).
set -uo pipefail

DSH="${DSH:-H:/deepseek/DeepSeek Harness.exe}"
BIN="${BIN:-H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js}"
P="${P:-H:/DeepSeek Harness/plugins/dsh-connect-marvis}"
A="${A:-H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/m4}"
mkdir -p "$A"
LOG="$A/m4.log"
: > "$LOG"

echo "== INTEGRATION (all cases, real gateway)" | tee -a "$LOG"
timeout 300 node "$P/scripts/integration.mjs" --out "$A" > "$A/integration.log" 2>&1
INT_EXIT=$?
grep -E '^(PASS|FAIL) ' "$A/integration.log" | sed -E 's/(.{180}).*/\1…/' | tee -a "$LOG"
echo "INT_EXIT=$INT_EXIT" | tee -a "$LOG"

echo "== E2E (6 cases, real profiles)" | tee -a "$LOG"
timeout 900 node "$P/scripts/e2e.mjs" > "$A/e2e.log" 2>&1
E2E_EXIT=$?
grep -E '^(RESULT|E2E_)' "$A/e2e.log" | tail -10 | tee -a "$LOG"
echo "E2E_EXIT=$E2E_EXIT" | tee -a "$LOG"

PASS=1
[ "$INT_EXIT" -eq 0 ] || PASS=0
grep -q 'INTEGRATION_PASS' "$A/integration.log" || PASS=0
PASSCOUNT=$(grep -cE '^PASS \{' "$A/integration.log" || true)
echo "INTEGRATION_PASSES=$PASSCOUNT/8" | tee -a "$LOG"
[ "$PASSCOUNT" -eq 8 ] || PASS=0
[ "$E2E_EXIT" -eq 0 ] || PASS=0
grep -q '^E2E_PASS 6/6' "$A/e2e.log" || PASS=0

if [ "$PASS" -eq 1 ]; then echo "M4_PASS" | tee -a "$LOG"; exit 0; fi
echo "M4_FAIL" | tee -a "$LOG"; exit 1
