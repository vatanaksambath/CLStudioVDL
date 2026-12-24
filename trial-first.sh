#!/bin/bash
# What does Chrome do at its very first start on a Mac? Writes a line whenever something changes.
T=$(mktemp -d); began=$(date +%s)
watch() { local last="" ; while true; do
  main=$(ps -axww -o pid=,command= | grep "MacOS/Google Chrome " | grep -v "grep\|Helper\|/usr/bin/open" | head -3)
  pids=$(echo "$main" | awk '{print $1}' | xargs); port=$(echo "$main" | sed -n 's/.*remote-debugging-port=\([0-9]*\).*/\1/p' | head -1); v=-
  if [ -n "$port" ]; then a=$(date +%s); v=$(curl -s -o /dev/null -m 25 -w '%{http_code}/%{errormsg}' "http://127.0.0.1:$port/json/version"); d=$(( $(date +%s) - a )); [ $d -ge 2 ] && v="$v after ${d}s"; fi
  now="Chrome [$pids] port $port: $v; helpers $(ps -axo command= | grep -c 'Google Chrome Helper'); updater $(ps -axo command= | grep -ci 'GoogleUpdater')"
  [ "$now" != "$last" ] && { echo "$(( $(date +%s) - began )) s  $now"; last="$now"; }; sleep 1; done; }
watch > $T/watch.txt 2>&1 & w=$!
for n in 1 2; do echo "--- try $n at $(( $(date +%s) - began )) s" >> $T/watch.txt; node test/flow-live.mjs "sign-in: on" 2>&1 | grep -v "^ *$" | cut -c1-300 | head -14 | tee -a $T/watch.txt; done
kill $w; { echo "--- crash reports"; ls -t ~/Library/Logs/DiagnosticReports /Library/Logs/DiagnosticReports 2>/dev/null | grep -i "chrome\|google" | head -5; top -l 1 -n 6 -o cpu -stats pid,command,cpu,time | tail -6; } >> $T/watch.txt
cat $T/watch.txt; echo "::notice title=First start::$(head -c 9000 $T/watch.txt | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}')"
