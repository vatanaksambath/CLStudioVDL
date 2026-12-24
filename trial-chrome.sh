#!/bin/bash
# Why does the app not reach a Chrome that it opened with "open"? Three ways, one after the other.
APP="/Applications/Google Chrome.app"; BIN="$APP/Contents/MacOS/Google Chrome"; T=$(mktemp -d); OUT=""
say() { echo "$*"; OUT="$OUT$(echo "$*" | cut -c1-260 | sed 's/%/%25/g')%0A"; }
lines() { while IFS= read -r l; do say "   $l"; done; }
args() { echo "--user-data-dir=$T/$1 --no-first-run --no-default-browser-check --window-size=1360,900 --remote-debugging-port=$2 about:blank"; }
reach() { for i in $(seq 1 45); do curl -s -m 1 "http://127.0.0.1:$1/json/version" > /dev/null && { say "$2: REACHED after about $i s"; return 0; }; sleep 1; done
  say "$2: not reached in 45 s"
  ps -axo pid,etime,command | grep -i "MacOS/Google Chrome\|CoreServicesUIAgent" | grep -v "grep\|Helper" | head -4 > $T/ps; lines < $T/ps
  log show --last 1m --style compact --predicate 'process == "CoreServicesUIAgent" OR process == "syspolicyd"' 2>/dev/null | grep -i "chrome\|quarantine\|prompt\|gatekeeper" | tail -5 | cut -c1-240 > $T/log; lines < $T/log; return 1; }
say "$(sw_vers -productVersion) $(uname -m) $("$BIN" --version 2>&1 | tail -1)"
say "quarantine: $(xattr -p com.apple.quarantine "$APP" 2>&1 | head -1)"
(/usr/bin/open -n -a "$APP" --args $(args a 9341); echo "ended with $?" > $T/open) & 
reach 9341 "1 open, as the app does it"
say "the command open: $(cat $T/open 2>/dev/null || echo "still waits")"
"$BIN" $(args b 9342) > /dev/null 2>&1 & reach 9342 "2 the program itself"
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || sudo xattr -dr com.apple.quarantine "$APP"; say "quarantine now: $(xattr -p com.apple.quarantine "$APP" 2>&1 | head -1 | cut -c1-80)"
/usr/bin/open -n -a "$APP" --args $(args c 9343) & reach 9343 "3 open, after the first question is answered"
pkill -x "Google Chrome"; sleep 3
echo "::notice title=Chrome on $1::$OUT"
exit 0
