#!/bin/bash
# Trial only: what does a person see who downloads the .dmg with a browser and opens the app the first time?
shots="$1"; mkdir -p "$shots"; pic() { screencapture -x "$shots/$1.png"; echo "picture $1"; }
se() { osascript -e "tell application \"System Events\" to $1" 2>&1; }
sudo spctl --global-enable 2>/dev/null || sudo spctl --master-enable; spctl --status; sw_vers -productVersion; csrutil status
dmg=$(ls release/CLStudioVDL-*-mac.dmg); ls -la "$dmg"; cp "$dmg" ~/Downloads/; dl=~/Downloads/$(basename "$dmg")
xattr -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;$(uuidgen)" "$dl"; xattr -l "$dl"
open "$dl"; sleep 12; pic 1-dmg; vol=$(ls -d /Volumes/CLStudioVDL*); ls -la "$vol"
osascript -e "tell application \"Finder\" to duplicate POSIX file \"$vol/CLStudioVDL.app\" to folder (POSIX file \"/Applications\") with replacing" || cp -R "$vol/CLStudioVDL.app" /Applications/
sleep 3; xattr -l /Applications/CLStudioVDL.app; codesign -dv --verbose=2 /Applications/CLStudioVDL.app 2>&1 | head -20; spctl -a -vvv /Applications/CLStudioVDL.app 2>&1; du -sh /Applications/CLStudioVDL.app
osascript -e 'tell application "Finder" to close every window'
open /Applications/CLStudioVDL.app & t=$SECONDS
for i in $(seq 1 45); do sleep 2; b=$(se 'tell process "CoreServicesUIAgent" to get name of every button of window 1'); case "$b" in *Done*) break;; esac; done
echo "the message came after $((SECONDS - t)) s; buttons: $b"; pic 2-first-open
se 'tell process "CoreServicesUIAgent" to get value of every static text of window 1'
se 'tell process "CoreServicesUIAgent" to click button "Done" of window 1'; sleep 3
open "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security"; sleep 12; pic 3-settings
osascript -e 'tell application "System Events" to tell process "System Settings" to get entire contents of window 1' 2>&1 | tr ',' '\n' | grep -i "blocked\|anyway" | head
osascript -e 'tell application "System Events" to tell process "System Settings"' -e 'set l to entire contents of window 1' -e 'repeat with x in l' -e 'try' -e 'if class of x is button and (name of x is "Open Anyway" or description of x is "Open Anyway") then' -e 'click x' -e 'return "clicked Open Anyway"' -e 'end if' -e 'end try' -e 'end repeat' -e 'end tell' 2>&1
sleep 5; pic 4-open-anyway
se 'get {name, name of every button of windows} of (every process whose visible is true)' | tr ',' '\n' | grep -v "^ *$" | head -40
se 'key code 53'; sleep 1
osascript -e 'quit app "System Settings"'; sleep 1
# after "Open Anyway" the app is like one without the mark of the browser
echo "left by the test before:"; ls -la ~/Library/Application\ Support/CLStudioVDL | head -30; rm -rf ~/Library/Application\ Support/CLStudioVDL          # this Mac is thrown away after the test
xattr -dr com.apple.quarantine /Applications/CLStudioVDL.app; open /Applications/CLStudioVDL.app; sleep 15; pic 5-app
pgrep -lf "CLStudioVDL" | cut -c1-160 | head; ls -la ~/Library/Application\ Support/ | grep -i clstudio; ls ~/Movies
se 'tell process "CLStudioVDL" to get name of every menu bar item of menu bar 1'
osascript -e 'quit app "CLStudioVDL"'; sleep 6; pgrep -lf "CLStudioVDL.app" | head -3
# the letters under the icons in dark mode
se 'tell appearance preferences to set dark mode to true'; sleep 2; open "$vol"; sleep 5; pic 6-dmg-dark
hdiutil detach "$vol" -force; echo "ended"
