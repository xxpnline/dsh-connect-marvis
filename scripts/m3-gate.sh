#!/usr/bin/env bash
# M3 gate: five CLI commands + bad command + i18n + wallet throttle proof.
set -uo pipefail

P="${P:-H:/DeepSeek Harness/plugins/dsh-connect-marvis}"
A="${A:-H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/m3}"
mkdir -p "$A"
LOG="$A/m3.log"
: > "$LOG"
BINJS="$P/lib/bin.js"

run() { # name args... (args are passed to the CLI verbatim)
  local name="$1"
  local out="$A/$name.out" err="$A/$name.err"
  timeout 30 node "$BINJS" "$@" > "$out" 2> "$err"
  local code=$?
  echo "$name EXIT=$code" | tee -a "$LOG"
  if [ -s "$err" ]; then echo "  STDERR=$(head -n 2 "$err" | tr '\n' ' ')" | tee -a "$LOG"; fi
  return $code
}

check_json() { # name file expression
  node -e "
    const fs=require('fs');
    const j=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));
    const ok=!!(process.argv[2].split('.').reduce((a,k)=>a==null?a:a[k],j));
    if(!ok){console.error('assert failed:',process.argv[2]);process.exit(1)}
  " "$2" "$3" 2>>"$LOG"
  local rc=$?
  echo "  JSON $1 $3 -> $([ $rc -eq 0 ] && echo true || echo false)" | tee -a "$LOG"
  return $rc
}

PASS=1

run doctor --json;                         DR_EXIT=$?
run models --json;                         MO_EXIT=$?
run version --json;                        VE_EXIT=$?
run wallet --json;                         WA_EXIT=$?
run login --json;                          LO_EXIT=$?
run badcmd;                                BAD_EXIT=$?

check_json doctor "$A/doctor.out"   ok           || PASS=0
check_json models "$A/models.out"   models.0.id  || PASS=0
check_json wallet "$A/wallet.out"   avail          || PASS=0
check_json version "$A/version.out" version      || PASS=0
node -e "const fs=require('fs'); const j=JSON.parse(fs.readFileSync('$A/version.out','utf8')); if(j.version!=='0.1.0')process.exit(1)" 2>>"$LOG" || PASS=0

# five successful commands must exit 0; badcmd must exit 1 (usage/unknown)
[ "$DR_EXIT" -eq 0 ] || PASS=0
[ "$MO_EXIT" -eq 0 ] || PASS=0
[ "$VE_EXIT" -eq 0 ] || PASS=0
[ "$WA_EXIT" -eq 0 ] || PASS=0
[ "$LO_EXIT" -eq 0 ] || PASS=0
[ "$BAD_EXIT" -eq 1 ] || PASS=0

# i18n: en must differ from zh for the same command
timeout 30 node "$BINJS" doctor --json --lang en > "$A/doctor-en.json" 2>>"$LOG"
timeout 30 node "$BINJS" doctor --json --lang zh > "$A/doctor-zh.json" 2>>"$LOG"
node -e "
  const fs=require('fs');
  const en=JSON.parse(fs.readFileSync('$A/doctor-en.json','utf8'));
  const zh=JSON.parse(fs.readFileSync('$A/doctor-zh.json','utf8'));
  if(en.locale!=='en'||zh.locale!=='zh-CN')process.exit(1);
  if(typeof en.gateway?.agentReady!=='boolean')process.exit(1);
  if(en.gateway.agentReady!==zh.gateway.agentReady)process.exit(1);
" 2>>"$LOG" || PASS=0
echo "I18N doctor en/zh locales ok=$([ $PASS -eq 1 ] && echo true || echo false)" | tee -a "$LOG"

# throttle proof: two rapid CLI processes must share one gateway request
timeout 30 node "$BINJS" wallet --json --fresh > "$A/wallet-t1.json" 2>>"$LOG"
timeout 30 node "$BINJS" wallet --json            > "$A/wallet-t2.json" 2>>"$LOG"
node -e "
  const fs=require('fs');
  const a=JSON.parse(fs.readFileSync('$A/wallet-t1.json','utf8'));
  const b=JSON.parse(fs.readFileSync('$A/wallet-t2.json','utf8'));
  console.log('T1 cached='+a.cached+' requestId='+a.requestId);
  console.log('T2 cached='+b.cached+' requestId='+b.requestId);
  if(b.cached!==true)process.exit(2);
  if(a.requestId!==b.requestId)process.exit(3);
" 2>&1 | tee -a "$LOG" || PASS=0

if [ "$PASS" -eq 1 ]; then echo "M3_PASS" | tee -a "$LOG"; exit 0; fi
echo "M3_FAIL" | tee -a "$LOG"; exit 1
