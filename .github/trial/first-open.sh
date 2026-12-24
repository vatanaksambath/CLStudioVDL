#!/bin/bash
# Trial only: what does a person see who downloads the .dmg with a browser and opens the app the first time?
shots="$1"; mkdir -p "$shots"; pic() { screencapture -x "$shots/$1.png"; echo "picture $1"; }
sudo spctl --global-enable 2>/dev/null || sudo spctl --master-enable; spctl --status; sw_vers -productVersion
dmg=$(ls release/CLStudioVDL-*-mac.dmg); cp "$dmg" ~/Downloads/; dl=~/Downloads/$(basename "$dmg")
xattr -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;$(uuidgen)" "$dl"; xattr -l "$dl"
open "$dl"; sleep 12; pic 1-dmg; vol=$(ls -d /Volumes/CLStudioVDL*); ls -la "$vol"
osascript -e "tell application \"Finder\" to duplicate POSIX file \"$vol/CLStudioVDL.app\" to folder (POSIX file \"/Applications\") with replacing" || cp -R "$vol/CLStudioVDL.app" /Applications/
sleep 3; xattr -l /Applications/CLStudioVDL.app; codesign -dv --verbose=2 /Applications/CLStudioVDL.app 2>&1 | head -20; spctl -a -vvv /Applications/CLStudioVDL.app 2>&1
osascript -e 'tell application "Finder" to close every window'; open /Applications/CLStudioVDL.app & sleep 15; pic 2-first-open
osascript -e 'tell application "System Events" to get {name, value of static texts of windows, name of buttons of windows} of (every process whose visible is true)' 2>&1 | tr ',' '\n' | grep -v "^ *$" | head -60
osascript -e 'tell application "System Events" to tell process "CoreServicesUIAgent" to get {value of static texts, name of buttons} of window 1' 2>&1
osascript -e 'tell application "System Events" to tell process "CoreServicesUIAgent" to click button "Done" of window 1' 2>&1; sleep 2
open "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security"; sleep 10; pic 3-settings
osascript -e 'tell application "System Events" to tell process "System Settings" to get entire contents of window 1' 2>&1 | tr ',' '\n' | grep -i "button\|blocked\|anyway" | head -30
hdiutil detach "$vol" -force
# after "Open Anyway" the app is like one without the mark of the browser
osascript -e 'quit app "System Settings"'; xattr -dr com.apple.quarantine /Applications/CLStudioVDL.app; open /Applications/CLStudioVDL.app; sleep 15; pic 4-app; pgrep -lf "CLStudioVDL" | cut -c1-160 | head; ls -la ~/Library/Application\ Support/ | grep -i clstudio; ls ~/Movies
osascript -e 'quit app "CLStudioVDL"'; sleep 6; pgrep -lf "CLStudioVDL.app" | head -3; echo "ended"
