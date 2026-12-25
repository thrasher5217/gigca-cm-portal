#!/bin/zsh
# GigaCM runner for the Mac Mini. launchd starts this every 30 seconds.
# It asks the portal for work; if a refresh was requested (or a scheduled scan is due) it runs the scan
# with Claude Code on this Mac, using this Mac's Chrome, then reports done/failed back to the portal.
#   poll.sh          normal poll (what launchd runs)
#   poll.sh --test   check that Claude Code here can see the Mac Mini's Chrome; runs no scan
set -u
DIR="${GIGACM_DIR:-${0:A:h:h}}"                      # the repo checkout this script lives in
# Run from a private copy: the runner pulls updates (including this file) while it works, and a shell script edited
# mid-run can crash without reporting. The copy is deleted as soon as it starts; the open file keeps working.
if [[ -z "${GIGACM_RUNCOPY:-}" ]]; then
  tmp=$(mktemp "${TMPDIR:-/tmp}/gigacm-poll.XXXXXX") && cp "$0" "$tmp" && GIGACM_RUNCOPY=1 GIGACM_DIR="$DIR" exec /bin/zsh "$tmp" "$@"
fi
[[ "$0" == */gigacm-poll.* ]] && rm -f "$0"
CONF="${GIGACM_CONF:-$HOME/.gigacm}"
LOG="${GIGACM_LOG:-$HOME/Library/Logs/gigacm-runner.log}"
PORTAL="${GIGACM_PORTAL:-https://gigca-cm-portal-production.up.railway.app}"
CLAUDE="${GIGACM_CLAUDE:-$(command -v claude || echo "$HOME/.local/bin/claude")}"
MINI_BROWSER="901fbec1-ee36-465a-acee-5c71701b2a9a"
MAX_SECONDS=2100                                      # stop a stuck scan after 35 minutes

log() { print -r -- "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$LOG"; }
# Read a field from JSON without extra tools (JavaScript for Automation ships with macOS).
json_get() { osascript -l JavaScript -e 'function run(a){const o=JSON.parse(a[0]);const v=a[1].split(".").reduce((x,k)=>x==null?x:x[k],o);return v==null?"":typeof v==="object"?JSON.stringify(v):String(v)}' "$1" "$2" 2>/dev/null; }
mkdir -p "$CONF" "${LOG:h}"
# Pick up new runner code every 5 minutes, even with no job: a job type this copy doesn't know would otherwise be claimed and dropped.
if [[ ! -f "$CONF/last_pull" || -n $(find "$CONF/last_pull" -mmin +5 2>/dev/null) ]]; then
  touch "$CONF/last_pull"; git -C "$DIR" pull --ff-only -q >/dev/null 2>&1 || log "git pull failed; using the scripts already here"
fi

# Turn a failure into a plain cause + fix, so the portal says exactly what to do on the Mac Mini.
#   explain "<Claude's full output>" "<the reason it gave>"
explain() {
  local out="$1" why="$2" chrome_up
  pgrep -x "Google Chrome" >/dev/null 2>&1 && chrome_up=1 || chrome_up=0
  if print -r -- "$out $why" | grep -qiE 'please run /login|not logged in|invalid api key|authentication_error|oauth token (has )?expired|401 unauthorized|credit balance is too low|log ?in again'; then
    print -r -- "Claude Code on the Mac Mini is signed out. Fix: open Terminal on the Mac Mini, run 'claude', sign in, then type /exit."
  elif (( ! chrome_up )); then
    print -r -- "Chrome isn't open on the Mac Mini. Fix: open Chrome there (and add it to Login Items so it opens after a restart)."
  elif print -r -- "$out $why" | grep -qiE 'no connected browsers|came back empty|list (was|is) empty|returned (an )?empty|no browsers|zero browsers'; then
    print -r -- "No Chrome is connected to Claude: the Claude extension in the Mac Mini's Chrome is probably signed out. Fix: open Chrome on the Mac Mini, click the Claude icon and sign in with the same account as Claude Code."
  elif print -r -- "$out $why" | grep -qiE 'not responding|did not respond|didn.t respond|timed out|no response from'; then
    print -r -- "The Mac Mini's Chrome is connected but not responding (asleep, frozen, or a dialog waiting for a click). Fix: wake the Mac Mini, close any dialog in Chrome, or quit and reopen Chrome."
  elif print -r -- "$out $why" | grep -qiE 'no claude in chrome tools|NO_CHROME_TOOLS'; then
    print -r -- "Claude Code got no Chrome tools. Fix: check chrome://extensions on the Mac Mini has the Claude extension turned on and signed in."
  elif print -r -- "$out $why" | grep -qiE 'not in the list|other browsers?|different (device|browser)'; then
    print -r -- "A Chrome is connected to Claude, but not the Mac Mini's usual one (its ID may have changed after a reinstall). Fix: run 'poll.sh --test' on the Mac Mini and send Claude the IDs it lists. ${why:0:80}"
  elif print -r -- "$why" | grep -qiE 'unknown scope'; then
    print -r -- "The Mac Mini's portal scripts are out of date, so it didn't recognize this scan. Fix: in Terminal on the Mac Mini run: git -C \"$DIR\" pull   (if it reports local changes, run: git -C \"$DIR\" stash first)."
  elif print -r -- "$why" | grep -qiE 'discord logged out'; then
    print -r -- "Discord is logged out in the Mac Mini's Chrome. Fix: open discord.com in Chrome on the Mac Mini and log in."
  elif print -r -- "$why" | grep -qiE 'slack logged out|slack: logged out'; then
    print -r -- "Slack is logged out in the Mac Mini's Chrome. Fix: open app.slack.com in Chrome on the Mac Mini and log in. ${why:0:80}"
  else
    print -r -- "${why:0:280}"
  fi
}

if [[ "${1:-}" == "--test" ]]; then
  [[ -x "$CLAUDE" ]] || { print "Claude Code not found (looked for: $CLAUDE). Install it first."; exit 1; }
  print "Asking Claude Code on this Mac to list the Chrome browsers it can reach..."
  out=$(cd /tmp && "$CLAUDE" -p "Load the tool mcp__claude-in-chrome__list_connected_browsers with ToolSearch if needed, call it once, and reply with only the deviceIds it returns, one per line. If you have no Claude in Chrome tools, reply exactly NO_CHROME_TOOLS. Do nothing else." \
        --chrome --no-session-persistence --allowedTools "ToolSearch,mcp__claude-in-chrome__list_connected_browsers" 2>&1)
  print -r -- "$out"
  if print -r -- "$out" | grep -q "$MINI_BROWSER"; then print "OK: the Mac Mini's Chrome is reachable."; exit 0; fi
  print -r -- "FAILED: $(explain "$out" "$(print -r -- "$out" | tail -3)")"; exit 1
  if print -r -- "$out" | grep -q "NO_CHROME_TOOLS"; then print "FAILED: Claude Code got no Claude in Chrome tools. Open Chrome, check the Claude extension is signed in, and try again."; exit 1; fi
  print "FAILED: the Mac Mini's Chrome ($MINI_BROWSER) was not in the list. If the output above mentions logging in, run 'claude' once and sign in."; exit 1
fi

TOKEN="$(<"$CONF/runner_token")" 2>/dev/null || TOKEN=""
[[ "$TOKEN" =~ '^[A-Za-z0-9_-]{16,}$' ]] || { log "no valid runner token in $CONF/runner_token"; exit 1; }


# Check-in texts: before anything else (and even while a scan runs), ask whether a text is due. The portal hands it over
# about a minute early with the exact time; this waits until then and sends it with Messages as an iMessage to Ty's phone.
# Ty's number is only in ~/.gigacm/phone on this Mac (one line, e.g. +15551234567).
PHONE="$(<"$CONF/phone")" 2>/dev/null || PHONE=""
PHONE="${PHONE//[^0-9+]/}"
ping_check() {
  [[ -n "$PHONE" ]] || return 0
  # a ping.lock older than 5 minutes is left over from a crash
  [[ -n "$(find "$CONF/ping.lock" -maxdepth 0 -mmin +5 2>/dev/null)" ]] && rm -rf "$CONF/ping.lock"
  mkdir "$CONF/ping.lock" 2>/dev/null || return 0
  {
    pj=$(curl -fsS -m 15 -H "Authorization: Bearer $TOKEN" "$PORTAL/api/runner/ping" 2>/dev/null) || pj="{}"
    pkey=$(json_get "$pj" key)
    if [[ -n "$pkey" ]]; then
      pat=$(json_get "$pj" at); pbody=$(json_get "$pj" body)
      pwait=$(( (pat - $(date +%s) * 1000) / 1000 ))
      (( pwait > 0 && pwait < 120 )) && sleep $pwait
      perr=$(osascript - "$PHONE" "$pbody" 2>&1 <<'APPLESCRIPT'
on run argv
  set num to item 1 of argv
  set msg to item 2 of argv
  tell application "Messages"
    set svc to 1st account whose service type = iMessage
    try
      send msg to participant num of svc
    on error
      send msg to buddy num of svc
    end try
  end tell
end run
APPLESCRIPT
)
      pok=$?
      pres=$(osascript -l JavaScript -e 'function run(a){return JSON.stringify({key:a[0],ok:a[1]==="0",detail:a[2]})}' "$pkey" "$pok" "${perr:0:180}")
      curl -fsS -m 15 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$pres" "$PORTAL/api/runner/ping" >/dev/null 2>&1
      (( pok == 0 )) && log "check-in text sent ($pkey)" || log "check-in text failed ($pkey): ${perr:0:180}"
    fi
  } always { rm -rf "$CONF/ping.lock" }
}
ping_check

# One scan at a time. A lock older than 45 minutes is left over from a crash.
LOCK="$CONF/run.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  [[ -n "$(find "$LOCK" -maxdepth 0 -mmin +45 2>/dev/null)" ]] && rm -rf "$LOCK" && mkdir "$LOCK" 2>/dev/null || exit 0
fi
trap 'rm -rf "$LOCK"' EXIT
# launchd won't start another poll while this one runs a long job (a scan can take 30+ minutes), so keep checking
# for check-in texts in the background until this run ends. The portal hands each text out once, so nothing doubles.
[[ -n "$PHONE" ]] && { ( while kill -0 $$ 2>/dev/null; do sleep 25; kill -0 $$ 2>/dev/null && ping_check; done ) &! }

# Pick up portal updates every 10 minutes, not only when a scan starts (so changes like the Chrome status reach this Mac soon).
STAMP="$CONF/last-pull"
if [[ -z "$(find "$STAMP" -mmin -10 2>/dev/null)" ]]; then
  git -C "$DIR" pull --ff-only -q >/dev/null 2>&1 || log "git pull failed; using the scripts already here"
  touch "$STAMP"
fi

# Tell the portal whether Chrome is open (scans need it), so it can warn on the sidebar.
pgrep -x "Google Chrome" >/dev/null 2>&1 && chrome=true || chrome=false
resp=$(curl -fsS -m 20 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"host\":\"$(hostname -s | tr -cd 'A-Za-z0-9._-')\",\"chrome\":$chrome,\"replyGuard\":true,\"devinThreads\":true,\"supportChannel\":\"#devin-questions\"}" "$PORTAL/api/runner/claim" 2>&1) || { log "claim failed: ${resp:0:200}"; exit 0; }
scope=$(json_get "$resp" scope)
sends=$(json_get "$resp" sends)

# Replies Ty pressed Send on: the Mac Mini types them into Discord as him, then reports each one back.
if [[ -n "$sends" && "$sends" != "[]" ]]; then
  sids=$(osascript -l JavaScript -e 'function run(a){return JSON.parse(a[0]).map(x=>x.id).join("\n")}' "$sends" 2>/dev/null)
  report() { # id status detail
    local body; body=$(osascript -l JavaScript -e 'function run(a){return JSON.stringify({status:a[0],detail:a[1]})}' "$2" "$3")
    curl -fsS -m 20 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$body" "$PORTAL/api/runner/actions/$1" >/dev/null 2>&1 || log "could not report send $1"
  }
  log "send $(print -r -- "$sids" | wc -l | tr -d ' ') message(s)"
  git -C "$DIR" pull --ff-only -q >/dev/null 2>&1 || log "git pull failed; using the scripts already here"
  if [[ ! -x "$CLAUDE" ]]; then for id in ${(f)sids}; do report "$id" failed "Claude Code is not installed on the Mac Mini"; done; exit 1; fi
  prompt="$(<"$DIR/runner/send.md")"$'\n\n'"SENDS=$sends"
  out=$(cd "$DIR" && perl -e 'alarm shift; exec @ARGV' 600 "$CLAUDE" -p "$prompt" --chrome --no-session-persistence \
        --allowedTools "ToolSearch,Read,mcp__claude-in-chrome" 2>&1)
  print -r -- "$out" | tail -20 | sed 's/^/    /' >> "$LOG"
  for id in ${(f)sids}; do
    line=$(print -r -- "$out" | grep -E "^(SENT|FAILED) $id( |\$)" | tail -1)
    if [[ "$line" == "SENT $id" ]]; then report "$id" done ""
    elif [[ -n "$line" ]]; then report "$id" failed "$(explain "$out" "${line#FAILED $id - }")"
    else report "$id" failed "$(explain "$out" "the Mac Mini did not say whether it was sent. Check the channel before sending again")"; fi
  done
  log "send finished"
  exit 0
fi

# Offboarding one creator: the "Offboarded <date>" note, then a kick (Discord, in Chrome); the portal then removes them in LaunchPoint.
# Channels aren't archived here: Devin archives them (the portal reminds him in Slack three times a day).
oid=$(json_get "$resp" offboard.id)
if [[ -n "$oid" ]]; then
  ob=$(osascript -l JavaScript -e 'function run(a){return JSON.stringify(JSON.parse(a[0]).offboard)}' "$resp" 2>/dev/null)
  oreport() { # message kick archive
    local body; body=$(osascript -l JavaScript -e 'function run(a){return JSON.stringify({steps:{message:a[0],kick:a[1],archive:a[2]}})}' "$1" "$2" "$3")
    curl -fsS -m 30 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$body" "$PORTAL/api/runner/offboard/$oid" >/dev/null 2>&1 || log "could not report offboard $oid"; }
  log "offboard start id=$oid"
  git -C "$DIR" pull --ff-only -q >/dev/null 2>&1 || log "git pull failed; using the scripts already here"
  if [[ ! -x "$CLAUDE" ]]; then oreport "failed - Claude Code is not installed on the Mac Mini" "failed - Claude Code is not installed" "failed - Claude Code is not installed"; exit 1; fi
  prompt="$(<"$DIR/runner/offboard.md")"$'\n\n'"OFFBOARD=$ob"
  out=$(cd "$DIR" && perl -e 'alarm shift; exec @ARGV' 900 "$CLAUDE" -p "$prompt" --chrome --no-session-persistence \
        --allowedTools "ToolSearch,Read,mcp__claude-in-chrome" 2>&1)
  print -r -- "$out" | tail -20 | sed 's/^/    /' >> "$LOG"
  step() { local l; l=$(print -r -- "$out" | grep -E "^STEP $1 " | tail -1); l="${l#STEP $1 }"; [[ -z "$l" ]] && l="failed - $(explain "$out" "the Mac Mini did not report this step. Check Discord")"; print -r -- "$l"; }
  oreport "$(step message)" "$(step kick)" "skipped (Devin archives channels)"
  log "offboard finished"
  exit 0
fi

# Approve Ty's undecided video reviews in Discord (11 PM, or Approve now): click Approve in his CapCut creator channels.
avid=$(json_get "$resp" approveVideos.id)
if [[ -n "$avid" ]]; then
  alist=$(osascript -l JavaScript -e 'function run(a){const o=JSON.parse(a[0]).approveVideos;return JSON.stringify({guildId:o.guildId,channels:o.channels})}' "$resp" 2>/dev/null)
  areport() { curl -fsS -m 30 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$1" "$PORTAL/api/runner/approvals/$avid" >/dev/null 2>&1 || log "could not report approvals $avid"; }
  afailj() { local f="$CONF/approve-body.json"; osascript -l JavaScript -e 'function run(a){return JSON.stringify({items:[],error:a[0]})}' "$1" > "$f"; areport "$f"; log "approvals failed: $1"; }
  log "approvals start id=$avid"
  git -C "$DIR" pull --ff-only -q >/dev/null 2>&1 || log "git pull failed; using the scripts already here"
  [[ -x "$CLAUDE" ]] || { afailj "Claude Code is not installed on the Mac Mini"; exit 1; }
  prompt="$(<"$DIR/runner/approve.md")"$'\n\n'"APPROVE=$alist"
  out=$(cd "$DIR" && perl -e 'alarm shift; exec @ARGV' 1500 "$CLAUDE" -p "$prompt" --chrome --no-session-persistence \
        --allowedTools "ToolSearch,Read,mcp__claude-in-chrome" 2>&1)
  print -r -- "$out" | tail -20 | sed 's/^/    /' >> "$LOG"
  OUTF="$CONF/approve-out.json"
  print -r -- "$out" | awk '/^APPROVE_JSON_START$/{f=1;next}/^APPROVE_JSON_END$/{f=0}f' > "$OUTF"
  if [[ -s "$OUTF" ]]; then areport "$OUTF"; log "approvals done"
  else why=$(print -r -- "$out" | grep -E '^RESULT: failed' | tail -1); afailj "$(explain "$out" "${why#RESULT: failed - }")"; fi
  exit 0
fi

# A scheduled Slack DM (the reminders to Devin): open Slack in Chrome, send the one message, report back.
smid=$(json_get "$resp" slackMsg.id)
if [[ -n "$smid" ]]; then
  smsg=$(osascript -l JavaScript -e 'function run(a){const o=JSON.parse(a[0]).slackMsg;return JSON.stringify({to:o.to,text:o.text})}' "$resp" 2>/dev/null)
  sreport() { local body; body=$(osascript -l JavaScript -e 'function run(a){return JSON.stringify({ok:a[0]==="1",detail:a[1],via:a[2]||""})}' "$1" "$2" "$3")
    curl -fsS -m 20 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$body" "$PORTAL/api/runner/slackmsg/$smid" >/dev/null 2>&1 || log "could not report slack message $smid"; }
  log "slack message start id=$smid"
  git -C "$DIR" pull --ff-only -q >/dev/null 2>&1 || log "git pull failed; using the scripts already here"
  [[ -x "$CLAUDE" ]] || { sreport 0 "Claude Code is not installed on the Mac Mini"; exit 1; }
  prompt="$(<"$DIR/runner/slack.md")"$'\n\n'"SLACK=$smsg"
  out=$(cd "$DIR" && perl -e 'alarm shift; exec @ARGV' 600 "$CLAUDE" -p "$prompt" --chrome --no-session-persistence \
        --allowedTools "ToolSearch,Read,mcp__claude-in-chrome,mcp__claude_ai_Slack,mcp__slack,mcp__Slack" 2>&1)
  print -r -- "$out" | tail -12 | sed 's/^/    /' >> "$LOG"
  line=$(print -r -- "$out" | grep -E '^(SENT|FAILED)' | tail -1)
  if [[ "$line" == "SENT CONNECTOR"* ]]; then sreport 1 "" connector; log "slack message sent via the Slack connector"
  elif [[ "$line" == "SENT"* ]]; then sreport 1 "" chrome; log "slack message sent via Chrome"
  else sreport 0 "$(explain "$out" "${line#FAILED - }")"; log "slack message failed: ${line:-no result}"; fi
  exit 0
fi

# Read-only batched thread checks. No Chrome, posting, or file tools.
watchid=$(json_get "$resp" devinWatch.id)
if [[ -n "$watchid" ]]; then
  threads=$(osascript -l JavaScript -e 'function run(a){return JSON.stringify(JSON.parse(a[0]).devinWatch.threads)}' "$resp") || exit 1
  prompt="$(<"$DIR/runner/devin-watch.md")"$'\n'"THREADS=$threads"
  reads="ToolSearch"
  for provider in claude_ai_Slack slack Slack; do
    for tool in slack_read_thread slack_read_channel slack_search_channels slack_search_public slack_search_public_and_private slack_read_user_profile slack_get_channel_info; do
      reads="$reads,mcp__${provider}__${tool}"
    done
  done
  out=$(cd "$DIR" && perl -e 'alarm shift; exec @ARGV' 230 "$CLAUDE" -p "$prompt" --no-session-persistence --permission-mode dontAsk --allowedTools "$reads" 2>/dev/null)
  result=$(print -r -- "$out" | awk '/^DEVIN_JSON_START$/{f=1;next}/^DEVIN_JSON_END$/{f=0}f')
  [[ -n "$result" ]] || result='{"results":[]}'
  print -r -- "$result" | curl -fsS -m 20 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @- "$PORTAL/api/runner/devin/$watchid" >/dev/null 2>&1 || log "Devin thread check could not report"
  exit 0
fi

# Tech support: platform questions from the Launchpoint Coaches server -> post in public #devin-questions (runner/support.md).
tsid=$(json_get "$resp" support.id)
if [[ -n "$tsid" ]]; then
  TSIN="$CONF/support-in.json"; TSOUT="$CONF/support-out.json"
  tsfail() { local body; body=$(osascript -l JavaScript -e 'function run(a){return JSON.stringify({ok:false,detail:a[0],preflight:a[1]==="preflight"})}' "$1" "${2:-}")
    curl -fsS -m 20 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$body" "$PORTAL/api/runner/support/$tsid" >/dev/null 2>&1; log "tech support failed: $1"; }
  log "tech support start id=$tsid"
  git -C "$DIR" pull --ff-only -q >/dev/null 2>&1 || log "git pull failed; using the scripts already here"
  [[ -x "$CLAUDE" ]] || { tsfail "Claude Code is not installed on the Mac Mini" preflight; exit 1; }
  osascript -l JavaScript -e 'function run(a){return JSON.stringify(JSON.parse(a[0]).support)}' "$resp" > "$TSIN" 2>/dev/null || { tsfail "could not read the job" preflight; exit 0; }
  [[ "$(json_get "$resp" support.to)" == '#devin-questions' ]] || { tsfail "Unexpected support destination" preflight; exit 0; }
  export GIGACM_SUPPORT_JOB="$tsid"
  prompt="$(<"$DIR/runner/support.md")"$'\n\n'"SUPPORT_FILE=$TSIN"
  out=$(cd "$DIR" && perl -e 'alarm shift; exec @ARGV' 1320 "$CLAUDE" -p "$prompt" --chrome --no-session-persistence --add-dir "$CONF" \
        --allowedTools "ToolSearch,Read,mcp__claude-in-chrome,mcp__claude_ai_Slack,mcp__slack,mcp__Slack,Bash(zsh runner/slackfile.sh:*)" 2>&1)
  print -r -- "$out" | awk '/^SUPPORT_JSON_START$/{f=1;next}/^SUPPORT_JSON_END$/{f=0}f' > "$TSOUT"
  if [[ -s "$TSOUT" ]] && osascript -l JavaScript -e 'function run(a){const o=JSON.parse(a[0]);o.ok=true;return JSON.stringify(o)}' "$(<"$TSOUT")" > "$TSOUT.2" 2>/dev/null; then
    curl -fsS -m 30 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$TSOUT.2" "$PORTAL/api/runner/support/$tsid" >/dev/null 2>&1 || log "could not report tech support $tsid"
    log "tech support done"
  else why=$(print -r -- "$out" | grep -E '^FAILED' | tail -1); tsfail "$(explain "$out" "${why#FAILED - }")"; fi
  exit 0
fi

# LaunchPoint dashboard numbers (views, posts, total spend, CPM) read in Chrome (runner/lpstats.md). Read-only.
lsid=$(json_get "$resp" lpStats.id)
if [[ -n "$lsid" ]]; then
  LSOUT="$CONF/lpstats-out.json"
  lsfail() { local f="$CONF/lpstats-body.json"; osascript -l JavaScript -e 'function run(a){return JSON.stringify({items:[],errors:[a[0]],failed:true})}' "$1" > "$f"
    curl -fsS -m 20 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$f" "$PORTAL/api/runner/lpstats/$lsid" >/dev/null 2>&1; log "lp stats failed: $1"; }
  log "lp stats start id=$lsid"
  git -C "$DIR" pull --ff-only -q >/dev/null 2>&1 || log "git pull failed; using the scripts already here"
  [[ -x "$CLAUDE" ]] || { lsfail "Claude Code is not installed on the Mac Mini"; exit 1; }
  lids=$(osascript -l JavaScript -e 'function run(a){return JSON.stringify(JSON.parse(a[0]).lpStats.programs)}' "$resp" 2>/dev/null)
  prompt="$(<"$DIR/runner/lpstats.md")"$'\n\n'"PROGRAMS=$lids"
  out=$(cd "$DIR" && perl -e 'alarm shift; exec @ARGV' 840 "$CLAUDE" -p "$prompt" --chrome --no-session-persistence \
        --allowedTools "ToolSearch,Read,mcp__claude-in-chrome" 2>&1)
  print -r -- "$out" | tail -12 | sed 's/^/    /' >> "$LOG"
  print -r -- "$out" | awk '/^LPSTATS_JSON_START$/{f=1;next}/^LPSTATS_JSON_END$/{f=0}f' > "$LSOUT"
  if [[ -s "$LSOUT" ]]; then
    curl -fsS -m 30 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$LSOUT" "$PORTAL/api/runner/lpstats/$lsid" >/dev/null 2>&1 || log "could not report lp stats $lsid"
    log "lp stats done"
  else why=$(print -r -- "$out" | grep -E '^RESULT: failed' | tail -1); lsfail "$(explain "$out" "${why#RESULT: failed - }")"; fi
  exit 0
fi

# The in-depth campaign audit (every 2 days): fetch last week's digest, have Claude write the audit, upload it.
aid=$(json_get "$resp" audit.id)
if [[ -n "$aid" ]]; then
  afail() { local body; body=$(osascript -l JavaScript -e 'function run(a){return JSON.stringify({status:"failed",detail:a[0]})}' "$1")
    curl -fsS -m 20 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$body" "$PORTAL/api/runner/actions/$aid" >/dev/null 2>&1; log "audit failed: $1"; }
  aprog() { curl -fsS -m 15 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "{\"phase\":\"$1\"}" "$PORTAL/api/runner/progress/$aid" >/dev/null 2>&1; }
  log "audit start id=$aid"; aprog started
  git -C "$DIR" pull --ff-only -q >/dev/null 2>&1 || log "git pull failed; using the scripts already here"
  [[ -x "$CLAUDE" ]] || { afail "Claude Code is not installed on the Mac Mini"; exit 1; }
  IN="$CONF/audit-input.json"; OUTF="$CONF/audit-out.json"; BODY="$CONF/audit-body.json"
  curl -fsS -m 60 -H "Authorization: Bearer $TOKEN" "$PORTAL/api/runner/audit-input?id=$aid" -o "$IN" || { afail "could not download the audit data"; exit 0; }
  aprog downloaded
  prompt="$(<"$DIR/runner/audit.md")"$'\n\n'"INPUT_FILE=$IN"
  # Claude writes in the background; a heartbeat every 30s tells the portal it's still alive
  RAW="$CONF/audit-raw.txt"; aprog writing
  (cd "$DIR" && perl -e 'alarm shift; exec @ARGV' 900 "$CLAUDE" -p "$prompt" --no-session-persistence --add-dir "$CONF" --allowedTools "Read" > "$RAW" 2>&1) &
  cpid=$!
  n=0; while kill -0 $cpid 2>/dev/null; do sleep 5; n=$((n+1)); (( n % 6 == 0 )) && kill -0 $cpid 2>/dev/null && aprog writing; done
  wait $cpid; out="$(<"$RAW")"
  aprog uploading
  print -r -- "$out" | awk '/^AUDIT_JSON_START$/{f=1;next}/^AUDIT_JSON_END$/{f=0}f' > "$OUTF"
  if [[ ! -s "$OUTF" ]]; then print -r -- "$out" | tail -20 | sed 's/^/    /' >> "$LOG"; afail "$(explain "$out" "the audit came back empty")"; exit 0; fi
  { print -rn -- "{\"id\":\"$aid\",\"audits\":"; cat "$OUTF"; print -rn -- "}"; } > "$BODY"
  if r=$(curl -fsS -m 60 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$BODY" "$PORTAL/api/runner/audit" 2>&1); then log "audit done: $r"
  else afail "upload failed (the audit was not valid JSON?)"; fi
  exit 0
fi

# The daily brief (8:31 AM, and midnight Chicago with the EOD report, or Refresh brief): portal data + Google Calendar, Granola and Slack in Chrome.
bid=$(json_get "$resp" brief.id)
if [[ -n "$bid" ]]; then
  bmode=$(json_get "$resp" brief.mode); bday=$(json_get "$resp" brief.day)
  bfail() { local body; body=$(osascript -l JavaScript -e 'function run(a){return JSON.stringify({status:"failed",detail:a[0]})}' "$1")
    curl -fsS -m 20 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$body" "$PORTAL/api/runner/actions/$bid" >/dev/null 2>&1; log "brief failed: $1"; }
  log "brief start id=$bid mode=$bmode"
  [[ -x "$CLAUDE" ]] || { bfail "Claude Code is not installed on the Mac Mini"; exit 1; }
  IN="$CONF/brief-input.json"; OUTF="$CONF/brief-out.json"; BODY="$CONF/brief-body.json"
  curl -fsS -m 60 -H "Authorization: Bearer $TOKEN" "$PORTAL/api/runner/brief-input" -o "$IN" || { bfail "could not download the portal data"; exit 0; }
  prompt="$(<"$DIR/runner/brief.md")"$'\n\n'"MODE=$bmode"$'\n'"REPORT_DAY=$bday"$'\n'"INPUT_FILE=$IN"
  out=$(cd "$DIR" && perl -e 'alarm shift; exec @ARGV' 1500 "$CLAUDE" -p "$prompt" --chrome --no-session-persistence --add-dir "$CONF" --allowedTools "ToolSearch,Read,mcp__claude-in-chrome" 2>&1)
  print -r -- "$out" | awk '/^BRIEF_JSON_START$/{f=1;next}/^BRIEF_JSON_END$/{f=0}f' > "$OUTF"
  if [[ ! -s "$OUTF" ]]; then print -r -- "$out" | tail -20 | sed 's/^/    /' >> "$LOG"; bfail "$(explain "$out" "the brief came back empty")"; exit 0; fi
  { print -rn -- "{\"id\":\"$bid\",\"mode\":\"$bmode\",\"brief\":"; cat "$OUTF"; print -rn -- "}"; } > "$BODY"
  if r=$(curl -fsS -m 60 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @"$BODY" "$PORTAL/api/runner/brief" 2>&1); then log "brief done"
  else bfail "upload failed (the brief was not valid JSON?)"; fi
  exit 0
fi

[[ -z "$scope" ]] && exit 0                            # nothing to do; this is the normal case
ids=$(json_get "$resp" ids); [[ -z "$ids" ]] && ids="[]"
C='(capcut|artlist|creatify|melius|stash|atria|astrocade|yri)'         # campaign ids the portal knows
P="((lp|dc)\\.$C|dms|slack|coaches)"
# Only scan types this script knows; anything else fails (never quietly widened to a full scan).
okscope=1; [[ "$scope" =~ "^(all|mine|$C|dms|slack|coaches|channel:$C:[0-9]{15,22}|parts:$P(,$P)*)\$" ]] || okscope=0

finish() { # status detail
  local body; body=$(osascript -l JavaScript -e 'function run(a){return JSON.stringify({ids:JSON.parse(a[0]),status:a[1],detail:a[2]})}' "$ids" "$1" "$2")
  curl -fsS -m 20 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$body" "$PORTAL/api/runner/finish" >/dev/null 2>&1 || log "could not report finish"
}

(( okscope )) || { log "unknown scope: $scope"; finish failed "$(explain "" "unknown scope $scope")"; exit 0; }
log "start scope=$scope ids=$ids"
git -C "$DIR" pull --ff-only -q >/dev/null 2>&1 || log "git pull failed; using the scripts already here"
[[ -x "$CLAUDE" ]] || { log "claude not found at $CLAUDE"; finish failed "Claude Code is not installed on the Mac Mini"; exit 1; }
SLACK_WRITE="mcp__claude_ai_Slack__slack_send_message,mcp__claude_ai_Slack__slack_send_message_draft,mcp__claude_ai_Slack__slack_schedule_message,mcp__claude_ai_Slack__slack_add_reaction,mcp__claude_ai_Slack__slack_create_canvas,mcp__claude_ai_Slack__slack_update_canvas,mcp__claude_ai_Slack__slack_create_conversation,mcp__claude_ai_Slack__slack_create_list,mcp__claude_ai_Slack__slack_update_list,mcp__claude_ai_Slack__slack_add_list_record,mcp__claude_ai_Slack__slack_update_list_record,mcp__claude_ai_Slack__slack_add_list_comment,mcp__claude_ai_Slack__slack_update_list_comment,mcp__claude_ai_Slack__slack_get_file_upload_url,mcp__claude_ai_Slack__slack_complete_file_upload,mcp__slack__slack_send_message,mcp__slack__slack_send_message_draft,mcp__slack__slack_schedule_message,mcp__slack__slack_add_reaction,mcp__slack__slack_create_canvas,mcp__slack__slack_update_canvas,mcp__slack__slack_create_conversation,mcp__slack__slack_create_list,mcp__slack__slack_update_list,mcp__slack__slack_add_list_record,mcp__slack__slack_update_list_record,mcp__slack__slack_add_list_comment,mcp__slack__slack_update_list_comment,mcp__slack__slack_get_file_upload_url,mcp__slack__slack_complete_file_upload,mcp__Slack__slack_send_message,mcp__Slack__slack_send_message_draft,mcp__Slack__slack_schedule_message,mcp__Slack__slack_add_reaction,mcp__Slack__slack_create_canvas,mcp__Slack__slack_update_canvas,mcp__Slack__slack_create_conversation,mcp__Slack__slack_create_list,mcp__Slack__slack_update_list,mcp__Slack__slack_add_list_record,mcp__Slack__slack_update_list_record,mcp__Slack__slack_add_list_comment,mcp__Slack__slack_update_list_comment,mcp__Slack__slack_get_file_upload_url,mcp__Slack__slack_complete_file_upload"
prompt="$(sed "s/__RUNNER_TOKEN__/$TOKEN/" "$DIR/runner/prompt.md")"$'\n\n'"SCOPE=$scope"

out=$(cd "$DIR" && perl -e 'alarm shift; exec @ARGV' "$MAX_SECONDS" "$CLAUDE" -p "$prompt" --chrome --no-session-persistence \
      --allowedTools "ToolSearch,Read,Glob,Grep,mcp__claude-in-chrome,mcp__claude_ai_Slack,mcp__slack,mcp__Slack" \
      --disallowedTools "$SLACK_WRITE" 2>&1)
code=$?
# Slack read with the Slack connector comes back between markers; upload it (the Chrome way uploads by itself).
sjson=$(print -r -- "$out" | awk '/^SLACK_JSON_START/{f=1;next}/^SLACK_JSON_END/{f=0}f')
if [[ -n "${sjson//[[:space:]]/}" ]]; then
  if print -r -- "{\"items\":$sjson}" | curl -fsS -m 30 -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @- "$PORTAL/api/runner/ingest-slack" >/dev/null 2>&1; then log "slack via connector uploaded"; else log "slack via connector: upload failed"; fi
fi
print -r -- "$out" | tail -40 | sed 's/^/    /' >> "$LOG"
result=$(print -r -- "$out" | grep -E '^RESULT: ' | tail -1)
if [[ $code -eq 0 && "$result" == "RESULT: ok" ]]; then
  finish done ""; log "done scope=$scope"
else
  detail="${result#RESULT: failed - }"
  [[ -z "$result" ]] && detail=$([[ $code -eq 142 ]] && print "stopped after $((MAX_SECONDS/60)) minutes" || print -r -- "$out" | tail -1 | cut -c1-200)
  detail=$(explain "$out" "$detail")
  finish failed "$detail"; log "failed scope=$scope code=$code: $detail"
fi
# keep the log from growing forever
[[ $(stat -f%z "$LOG" 2>/dev/null || echo 0) -gt 5000000 ]] && tail -c 2000000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
exit 0
