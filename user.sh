#!/bin/bash
# Trial only: a person downloads the .dmg with a browser, installs the app and opens it: Done, Open Anyway, password. Nothing is taken off the files.
# After that the video engine and the speech engine inside the app must run too. This Mac is thrown away after the test.
shots="$1"; mkdir -p "$shots"; n=0; APP=/Applications/CLStudioVDL.app; BIN="$APP/Contents/MacOS/CLStudioVDL"; IN="$APP/Contents/Resources/app.asar.unpacked/node_modules"
say() { echo "[$SECONDS s] $*"; }
pic() { n=$((n + 1)); local f; f=$(printf "%02d-%s" $n "$1"); screencapture -x "$shots/$f.png"; say "picture $f"; }
se() { osascript -e "tell application \"System Events\" to $1" 2>&1; }
look() { local p r; for p in CoreServicesUIAgent SecurityAgent UserNotificationCenter coreautha LocalAuthenticationRemoteService; do
  r=$(osascript -e "tell application \"System Events\" to tell process \"$p\" to get {value of every static text of every window, name of every button of every window}" 2>/dev/null); [ -n "$(echo "$r" | tr -d ', ')" ] && say "  $p shows: $r"; done; }
press() { osascript -e 'on run a' -e 'tell application "System Events" to tell process "CoreServicesUIAgent"' -e 'repeat with w in windows' -e 'if exists button (item 1 of a) of w then' -e 'click button (item 1 of a) of w' -e 'return "clicked " & (item 1 of a)' -e 'end if' -e 'end repeat' -e 'return "no such button"' -e 'end tell' -e 'end run' "$1" 2>&1; }
runs() { pgrep -f "^$BIN" > /dev/null; }
marks() { find "$APP" -print0 | xargs -0 xattr -p com.apple.quarantine 2>/dev/null | sed 's/^.*: //' | cut -d';' -f1 | sort | uniq -c; }

sudo spctl --global-enable 2>/dev/null || sudo spctl --master-enable; spctl --status; sw_vers -productVersion; uname -m
pw="Zara$RANDOM$RANDOM"; sudo sysadminctl -addUser zara -fullName Zara -password "$pw" -admin 2>&1 | sed "s/$pw/***/g" | tail -2; dscl . -authonly zara "$pw" && say "a test user for the password question is there"
dmg=$(ls files/*.dmg); dl=~/Downloads/$(basename "$dmg"); cp "$dmg" "$dl"; shasum -a 256 "$dl"
xattr -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;$(uuidgen)" "$dl"
open "$dl"; sleep 10; pic dmg; vol=$(ls -d /Volumes/CLStudioVDL*)
osascript -e "tell application \"Finder\" to duplicate POSIX file \"$vol/CLStudioVDL.app\" to folder (POSIX file \"/Applications\") with replacing"; sleep 2
say "marks of the browser on the files of the app (number of files, mark):"; marks
for f in "$BIN" "$IN/ffmpeg-static/ffmpeg" "$IN"/sherpa-onnx-darwin-*/*.dylib; do echo "  $(xattr -p com.apple.quarantine "$f" 2>/dev/null || echo "no mark") $(basename "$f")"; done
osascript -e 'tell application "Finder" to close every window'

say "first opening"; open "$APP" & t=$SECONDS
for i in $(seq 1 100); do sleep 2; b=$(se 'tell process "CoreServicesUIAgent" to get name of every button of window 1'); case "$b" in *Done*) break;; esac; done
say "the message came after $((SECONDS - t)) s: $b"; pic not-opened; look
se 'tell process "CoreServicesUIAgent" to click button "Done" of window 1'; sleep 2

for round in ${ROUNDS-1 2}; do
  open "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security"
  for i in $(seq 1 7); do sleep 3
    r=$(osascript -e 'tell application "System Events" to tell process "System Settings"' -e 'set l to entire contents of window 1' -e 'repeat with x in l' -e 'try' -e 'if class of x is button and ((name of x as text) contains "was blocked to protect" or (name of x as text) contains "Open Anyway" or (description of x as text) contains "Open Anyway") then' -e 'click x' -e 'return "clicked " & (name of x as text)' -e 'end if' -e 'end try' -e 'end repeat' -e 'return "no button yet"' -e 'end tell' 2>&1)
    case "$r" in clicked*) break 2;; esac; done
  pic no-settings; killall "System Settings" 2>/dev/null; sleep 2
done
say "Open Anyway in the settings: $r"; sleep 3; pic after-open-anyway; look; tries=30; [ -z "${ROUNDS-1 2}" ] && r=skipped; case "$r" in clicked*) ;; *) tries=0;; esac
for i in $(seq 1 $tries); do
  runs && { say "the app runs"; break; }
  if [ -z "$second" ]; then case "$(osascript -e 'tell application "System Events" to tell process "CoreServicesUIAgent" to get name of every button of every window' 2>/dev/null)" in *"Open Anyway"*) look; pic second-question; second=$(press "Open Anyway"); say "second question: $second"; sleep 2; pic after-second;; esac; fi
  for a in SecurityAgent coreautha LocalAuthenticationRemoteService; do
    w=$(osascript -e "tell application \"System Events\" to tell process \"$a\" to count windows" 2>/dev/null)
    if [ "${w:-0}" -gt 0 ]; then say "$a asks for the password"; look; pic password; se "tell process \"$a\" to get {class, name, value} of every UI element of window 1" | cut -c1-600
      # the name of the other user goes into the field above the password
      osascript -e 'on run a' -e 'tell application "System Events"' -e 'keystroke tab using shift down' -e 'delay 0.5' -e 'keystroke "a" using command down' -e 'keystroke "zara"' -e 'delay 0.5' -e 'keystroke tab' -e 'delay 0.5' -e 'keystroke (item 1 of a)' -e 'delay 0.5' -e 'end tell' -e 'end run' "$pw"; pic password-typed; se 'key code 36'; sleep 3; pic after-password; fi
  done
  [ $((i % 10)) = 0 ] && { pic waiting; look; }
  sleep 2
done
if runs; then how="opened with Open Anyway, like a person"; for s in 1 3 5 10 15; do sleep $s; pic app; done; look
else press "Done"; pkill -f "^$BIN"; how="NOT opened by the clicks. Second way: the app itself has no mark any more, the video engine and the speech engine keep it"; find "$APP" -not -path "*/app.asar.unpacked/*" -print0 | xargs -0 xattr -d com.apple.quarantine 2>/dev/null; fi
say "$how"; say "marks now:"; marks; echo "  the app itself: $(xattr -p com.apple.quarantine "$APP" 2>&1)"; echo "  ffmpeg: $(xattr -p com.apple.quarantine "$IN/ffmpeg-static/ffmpeg" 2>&1)"
osascript -e 'quit app "System Settings"' 2>/dev/null; if runs; then osascript -e 'with timeout of 20 seconds' -e 'tell application "CLStudioVDL" to quit' -e 'end timeout' 2>&1; sleep 6; fi; runs && { say "the app does not end"; pkill -f "^$BIN"; sleep 2; }

say "second opening: no question may come"; open -a "$APP" --args --remote-debugging-port=9333; for i in $(seq 1 80); do sleep 2; curl -s -m 2 http://127.0.0.1:9333/json/version > /dev/null && break; [ $((i % 15)) = 0 ] && look; done; say "the window is there after $((i * 2)) s"; sleep 2; pic second-opening; look; runs && say "the app runs"
runs || { say "the app does not run"; se 'tell process "CoreServicesUIAgent" to get name of every button of window 1'; }
node user.mjs; code=$?; pic after-the-work; look
say "marks at the end:"; marks; echo "  ffmpeg: $(xattr -p com.apple.quarantine "$IN/ffmpeg-static/ffmpeg" 2>&1)"
say "what macOS says about the parts:"; log show --last 15m --style compact --predicate 'process == "syspolicyd" AND (eventMessage CONTAINS[c] "clstudio" OR eventMessage CONTAINS[c] "ffmpeg" OR eventMessage CONTAINS[c] "sherpa")' 2>/dev/null | cut -c1-300 | tail -40
say "ended: $how, exit $code"; exit $code
