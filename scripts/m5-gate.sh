#!/usr/bin/env bash
# M5 gate: docs + capability matrix + zero-dep/no-secret checks + regression + desktop integrity.
set -uo pipefail

DSH="${DSH:-H:/deepseek/DeepSeek Harness.exe}"
BIN="${BIN:-H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js}"
P="${P:-H:/DeepSeek Harness/plugins/dsh-connect-marvis}"
H="${H:-C:/Users/NORMAN/.dsh}"
A="${A:-H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/m5}"
mkdir -p "$A"
LOG="$A/m5.log"
: > "$LOG"
PASS=1

echo "== docs" | tee -a "$LOG"
for f in README.md docs/INSTALL.md docs/USAGE.md docs/CONFIG.md docs/ARCHITECTURE.md docs/TESTING.md docs/CAPABILITY-MATRIX.md docs/DIFF.md docs/VERDICT.md docs/DIFF-vs-workbuddy.md docs/TEST-REPORT.md; do
  if [ -s "$P/$f" ]; then echo "DOC_OK $f $(wc -c < "$P/$f") bytes" | tee -a "$LOG"; else echo "DOC_MISSING $f" | tee -a "$LOG"; PASS=0; fi
done

echo "== capability matrix markers (未验证/主动不做)" | tee -a "$LOG"
MARKS=$(grep -cE '未验证|主动不做' "$P/docs/CAPABILITY-MATRIX.md")
echo "MARKERS=$MARKS" | tee -a "$LOG"
[ "$MARKS" -ge 3 ] || PASS=0

echo "== zero bare deepseek imports" | tee -a "$LOG"
BARE=$(grep -rnE "from '@deepseek-ai/|require\('@deepseek-ai/" "$P/lib" 2>/dev/null | wc -l)
echo "BARE_IMPORTS=$BARE" | tee -a "$LOG"
[ "$BARE" -eq 0 ] || PASS=0

echo "== package has no runtime deps" | tee -a "$LOG"
node -e "
  const fs=require('fs');
  const p=JSON.parse(fs.readFileSync('$P/package.json','utf8'));
  const deps=Object.keys(p.dependencies||{}).length;
  if(deps!==0)process.exit(1);
  if(p.type!=='module'||!p.dsh||!p.dsh.bundle)process.exit(2);
  console.log('NAME='+p.name+' VERSION='+p.version+' DEPS=0');
" 2>&1 | tee -a "$LOG" || PASS=0

echo "== secret scan (token/gatewayToken values only)" | tee -a "$LOG"
HITS=$(grep -rInE '"(token|gatewayToken)"[[:space:]]*:[[:space:]]*"[0-9a-fA-F-]{16,}"' "$P" "$A/../../GATE0.md" 2>/dev/null | wc -l)
echo "TOKEN_VALUE_HITS=$HITS" | tee -a "$LOG"
[ "$HITS" -eq 0 ] || PASS=0

echo "== unit regression" | tee -a "$LOG"
node --test --test-reporter=tap "$P"/lib/*.test.mjs > "$A/unit.tap" 2>&1
UT=$?
TESTS=$(grep -E '^# tests ' "$A/unit.tap" | awk '{print $3}')
FAILS=$(grep -E '^# fail ' "$A/unit.tap" | awk '{print $3}')
echo "UNIT_EXIT=$UT TESTS=$TESTS FAILS=$FAILS" | tee -a "$LOG"
[ "$UT" -eq 0 ] || PASS=0
[ "${FAILS:-1}" = "0" ] || PASS=0

echo "== install + real headless regression (marvis-test)" | tee -a "$LOG"
DUMP=$("$DSH" "$BIN" --profile marvis-test --dump-config 2>/dev/null | grep -c dsh-connect-marvis)
echo "DUMP_MENTIONS=$DUMP" | tee -a "$LOG"
[ "$DUMP" -ge 2 ] || PASS=0
timeout 180 "$DSH" "$BIN" --profile marvis-test "只回复两个字：收到" > "$A/headless.out" 2> "$A/headless.err"
HL=$?
TEXT=$(tr -d '\r' < "$A/headless.out" | tr -d '\n')
echo "HEADLESS_EXIT=$HL STDOUT=$TEXT" | tee -a "$LOG"
[ "$HL" -eq 0 ] || PASS=0
case "$TEXT" in *收到*) ;; *) PASS=0 ;; esac

echo "== desktop profile integrity" | tee -a "$LOG"
node -e "
  const fs=require('fs'),crypto=require('crypto');
  const base=fs.readFileSync('H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/gate0/desktop-baseline.txt','utf8');
  const files=['package.json','cordis.patch.yml'];
  for(const f of files){
    const h=crypto.createHash('sha256').update(fs.readFileSync('$H/profiles/desktop/'+f)).digest('hex');
    if(!base.includes(h)){console.error('CHANGED '+f+' '+h);process.exit(1)}
    console.log('UNCHANGED '+f+' '+h.slice(0,8));
  }
" 2>&1 | tee -a "$LOG" || PASS=0

if [ "$PASS" -eq 1 ]; then echo "M5_PASS" | tee -a "$LOG"; exit 0; fi
echo "M5_FAIL" | tee -a "$LOG"; exit 1
