#!/bin/bash
# Pictures of the screen, and the place where Chrome waits, during its very first start.
l="$RUNNER_TEMP/shots"; mkdir -p "$l"; T=$(mktemp -d)
/usr/bin/open -n -a "/Applications/Google Chrome.app" --args --user-data-dir=$T/profile --no-first-run --no-default-browser-check --window-size=1360,900 --remote-debugging-port=9341 about:blank &
answers() { curl -s -o /dev/null -m 3 -w '%{http_code}' http://127.0.0.1:9341/json/version; }
s=0; for w in 8 12; do sleep $w; s=$((s+w)); echo "$s s: answer $(answers)" >> "$l/log.txt"; screencapture -x -t jpg "$l/screen-$s.jpg" 2>> "$l/log.txt"; done
pid=$(pgrep -x "Google Chrome" | head -1); echo "pid $pid" >> "$l/log.txt"
sudo sample "$pid" 2 -file "$T/sample.txt" > /dev/null 2>> "$l/log.txt"
cp "$T/sample.txt" "$l/sample.txt"; pkill -9 -x "Google Chrome"; sleep 2; T2=$(mktemp -d)
/usr/bin/open -n -a "/Applications/Google Chrome.app" --args --user-data-dir=$T2/profile --no-first-run --no-default-browser-check --remote-debugging-port=9341 about:blank &
for w in 5 5 10 10; do sleep $w; echo "second start, after $w more s: answer $(answers)" >> "$l/log.txt"; done; screencapture -x -t jpg "$l/second.jpg"
ps -axo pid,etime,command | grep -i "SecurityAgent\|coreauthd\|UserNotificationCenter\|tccd\|universalAccessAuthWarn\|CoreServicesUIAgent\|LocalAuthentication" | grep -v grep | cut -c1-150 >> "$l/log.txt"
cat "$l/log.txt"; echo "::notice title=Look::$(head -c 9000 "$l/log.txt" | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}')"
