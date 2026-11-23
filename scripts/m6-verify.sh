#!/usr/bin/env bash
# M6 fix verification: unit / integration / E2E / real DSH headless / leak / desktop.
set -uo pipefail

P="${P:-H:/DeepSeek Harness/plugins/dsh-connect-marvis}"
DSH="${DSH:-H:/deepseek/DeepSeek Harness.exe}"
BIN="${BIN:-H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js}"
A="${A:-H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/m6-fix}"
mkdir -p "$A"
LOG="$A/verify.log"
: > "$LOG"
say() { echo "$@" | tee -a "$LOG"; }

cd "$P" || exit 1

say "== unit"
node --test --test-reporter=tap lib/*.test.mjs > "$A/unit.tap" 2>&1
UNIT_EXIT=$?
UNIT_COUNTS=$(grep -E '^# (tests|pass|fail) ' "$A/unit.tap" | tr '\n' ' ')
say "UNIT_EXIT=$UNIT_EXIT $UNIT_COUNTS"

say "== integration"
node scripts/integration.mjs --case all --out "$A" > "$A/integration.out" 2>&1
INT_EXIT=$?
say "INTEGRATION_EXIT=$INT_EXIT $(tail -1 "$A/integration.out")"
say "INTEGRATION_PASS_LINES=$(grep -c '^PASS ' "$A/integration.log" 2>/dev/null || echo 0)"
grep -oE '"case":"[a-z]+","passed":true' "$A/integration.log" 2>/dev/null | sed 's/.*"case":"\([a-z]*\)".*/\1/' | tr '\n' ' ' | sed 's/^/INTEGRATION_CASES_PASS=/;s/$/\n/' | tee -a "$LOG"

say "== e2e"
node scripts/e2e.mjs > "$A/e2e.out" 2>&1
E2E_EXIT=$?
say "E2E_EXIT=$E2E_EXIT $(grep -E 'E2E_PASS|E2E_FAIL' "$A/e2e.out" | tail -1)"

say "== real headless (marvis-test)"
timeout 180 "$DSH" "$BIN" --profile marvis-test "只回复两个字：收到" > "$A/headless.out" 2> "$A/headless.err"
say "HEADLESS_EXIT=$? STDOUT=$(head -c 80 "$A/headless.out" | tr '\n' ' ')"
say "HEADLESS_STDERR=$(head -c 200 "$A/headless.err" | tr '\n' ' ')"

say "== leak scan (token-shaped UUID + cookie/openid values)"
UUID_RE='[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
GATE0="$P/../../.dsh-tmp/marvis-plan/GATE0.md"
ALL=$(grep -rhoE "$UUID_RE" "$P/README.md" "$P/docs" "$P/lib" "$P/scripts" 2>/dev/null | grep -v '^00000000-0000-0000-0000-000000000000$' | sort -u | wc -l)
say "PLUGIN_NONZERO_UUID_HITS=$ALL"
COOKIE=$(grep -rIlE --exclude=m6-verify.sh '"openid"[[:space:]]*:[[:space:]]*"[^"]+"|set-cookie|cookie[[:space:]]*[=:][[:space:]]*[\x27\"]' "$P/lib" "$P/scripts" 2>/dev/null | wc -l)
say "COOKIE_OPENID_FILES=$COOKIE"
[ "$COOKIE" -eq 0 ] || say "COOKIE_SCAN=FAIL"

say "== desktop integrity"
BASE="$P/../../.dsh-tmp/marvis-plan/artifacts/gate0/desktop-baseline.txt"
D1=$(sha256sum "C:/Users/NORMAN/.dsh/profiles/desktop/package.json" | cut -d' ' -f1)
D2=$(sha256sum "C:/Users/NORMAN/.dsh/profiles/desktop/cordis.patch.yml" | cut -d' ' -f1)
EXP1=$(grep 'desktop/package.json' "$BASE" | awk '{print $1}')
EXP2=$(grep 'desktop/cordis.patch.yml' "$BASE" | awk '{print $1}')
[ "$D1" = "$EXP1" ] && say "DESKTOP_PKG=UNCHANGED" || say "DESKTOP_PKG=CHANGED"
[ "$D2" = "$EXP2" ] && say "DESKTOP_PATCH=UNCHANGED" || say "DESKTOP_PATCH=CHANGED"

say "== summary"
if [ "$UNIT_EXIT" -eq 0 ] && [ "$INT_EXIT" -eq 0 ] && [ "$E2E_EXIT" -eq 0 ] && [ "$ALL" -eq 0 ] && [ "$COOKIE" -eq 0 ] && [ "$D1" = "$EXP1" ] && [ "$D2" = "$EXP2" ]; then
  say "VERIFY_PASS"
else
  say "VERIFY_FAIL"
fi
