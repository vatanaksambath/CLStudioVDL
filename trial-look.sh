#!/bin/bash
# Pictures of the screen, and the place where Chrome waits, during its very first start.
l="$RUNNER_TEMP/shots"; mkdir -p "$l"; T=$(mktemp -d)
/usr/bin/open -n -a "/Applications/Google Chrome.app" --args --user-data-dir=$T/profile --no-first-run --no-default-browser-check --window-size=1360,900 --remote-debugging-port=9341 about:blank &
answers() { curl -s -o /dev/null -m 3 -w '%{http_code}' http://127.0.0.1:9341/json/version; }
for s in 8 30 60; do sleep $(case $s in 8) echo 8;; 30) echo 22;; *) echo 30;; esac); echo "$s s: answer $(answers)" >> "$l/log.txt"; screencapture -x -t jpg "$l/screen-$s.jpg"; done 2>> "$l/log.txt"
pid=$(pgrep -x "Google Chrome" | head -1); echo "pid $pid" >> "$l/log.txt"
sudo sample "$pid" 2 -file "$T/sample.txt" > /dev/null 2>> "$l/log.txt"
awk '/com.apple.main-thread/{on=1} on{print} /^    [0-9]+ Thread_/ && on && ++n>1 {exit}' "$T/sample.txt" | sed -E 's/^[ +!:|0-9]*//; s/  \(in ([^)]*)\).*/ [\1]/' | grep -v "^???" | tail -45 | cut -c1-200 >> "$l/log.txt"
ps -axo pid,etime,command | grep -i "SecurityAgent\|coreauthd\|UserNotificationCenter\|tccd\|universalAccessAuthWarn\|CoreServicesUIAgent\|LocalAuthentication" | grep -v grep | cut -c1-150 >> "$l/log.txt"
cat "$l/log.txt"; echo "::notice title=Look::$(head -c 9000 "$l/log.txt" | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}')"
