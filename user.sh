#!/bin/bash
# Trial only: a person downloads the .dmg with a browser, installs the app and opens it: Done, Open Anyway, password. Nothing is taken off the files.
# After that the video engine and the speech engine inside the app must run too. This Mac is thrown away after the test.
shots="$1"; mkdir -p "$shots"; n=0; APP=/Applications/CLStudioVDL.app; BIN="$APP/Contents/MacOS/CLStudioVDL"; IN="$APP/Contents/Resources/app.asar.unpacked/node_modules"
say() { echo "[$SECONDS s] $*"; }
pic() { n=$((n + 1)); local f; f=$(printf "%02d-%s" $n "$1"); screencapture -x "$shots/$f.png"; say "picture $f"; }
se() { osascript -e "tell application \"System Events\" to $1" 2>&1; }
look() { for p in CoreServicesUIAgent SecurityAgent UserNotificationCenter coreautha LocalAuthenticationRemoteService; do
  r=$(osascript -e "tell application \"System Events\" to tell process \"$p\" to get {value of every static text of every window, name of every button of every window}" 2>/dev/null); [ -n "$(echo "$r" | tr -d ', ')" ] && say "  $p shows: $r"; done; }
runs() { pgrep -f "^$BIN" > /dev/null; }
marks() { find "$APP" -print0 | xargs -0 xattr -p com.apple.quarantine 2>/dev/null | sed 's/^.*: //' | cut -d';' -f1 | sort | uniq -c; }

sudo spctl --global-enable 2>/dev/null || sudo spctl --master-enable; spctl --status; sw_vers -productVersion; uname -m
pw="Zara$RANDOM$RANDOM"; sudo dscl . -passwd /Users/"$USER" "$pw" && dscl . -authonly "$USER" "$pw" && say "the test user has a password"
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

open "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security"
for i in $(seq 1 20); do sleep 4
  r=$(osascript -e 'tell application "System Events" to tell process "System Settings"' -e 'set l to entire contents of window 1' -e 'repeat with x in l' -e 'try' -e 'if class of x is button and ((name of x as text) contains "was blocked to protect" or (name of x as text) contains "Open Anyway" or (description of x as text) contains "Open Anyway") then' -e 'click x' -e 'return "clicked " & (name of x as text)' -e 'end if' -e 'end try' -e 'end repeat' -e 'return "no button yet"' -e 'end tell' 2>&1)
  case "$r" in clicked*) break;; esac; done
say "Open Anyway in the settings: $r"; sleep 3; pic after-open-anyway; look
for i in $(seq 1 60); do
  runs && { say "the app runs"; break; }
  b=$(se 'tell process "CoreServicesUIAgent" to get name of every button of window 1')
  case "$b" in *"Open Anyway"*) look; pic second-question; se 'tell process "CoreServicesUIAgent" to click button "Open Anyway" of window 1'; sleep 2;; esac
  for a in SecurityAgent coreautha LocalAuthenticationRemoteService; do
    w=$(osascript -e "tell application \"System Events\" to tell process \"$a\" to count windows" 2>/dev/null)
    if [ "${w:-0}" -gt 0 ]; then say "$a asks for the password"; look; pic password; osascript -e 'on run a' -e 'tell application "System Events"' -e 'keystroke (item 1 of a)' -e 'delay 1' -e 'key code 36' -e 'end tell' -e 'end run' "$pw"; sleep 3; pic after-password; fi
  done
  [ $((i % 10)) = 0 ] && { pic waiting; look; }
  sleep 2
done
if runs; then how="opened with Open Anyway, like a person"; for s in 1 3 5 10 15; do sleep $s; pic app; done; look
else how="NOT opened by the clicks: only the app itself gets the mark of an allowed app"; xattr -w com.apple.quarantine "01c1;$(printf %x "$(date +%s)");Safari;" "$APP"; fi
say "$how"; say "marks now:"; marks; echo "  the app itself: $(xattr -p com.apple.quarantine "$APP" 2>&1)"; echo "  ffmpeg: $(xattr -p com.apple.quarantine "$IN/ffmpeg-static/ffmpeg" 2>&1)"
osascript -e 'quit app "System Settings"' 2>/dev/null; osascript -e 'quit app "CLStudioVDL"' 2>/dev/null; sleep 6; runs && { say "the app does not end"; pkill -f "^$BIN"; sleep 2; }

say "second opening: no question may come"; open -a "$APP" --args --remote-debugging-port=9333; sleep 12; pic second-opening; look; runs && say "the app runs"
node user.mjs; code=$?; pic after-the-work; look
say "what macOS says about the parts:"; log show --last 15m --style compact --predicate 'process == "syspolicyd" AND (eventMessage CONTAINS[c] "clstudio" OR eventMessage CONTAINS[c] "ffmpeg" OR eventMessage CONTAINS[c] "sherpa")' 2>/dev/null | cut -c1-300 | tail -40
say "ended: $how, exit $code"; exit $code
