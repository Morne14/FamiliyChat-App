# Publishing an app update (no new APK needed)

For changes to the app's own code (screens, logic, fixes). From this folder:

    npx eas-cli update --channel production --platform android --message "what changed" --non-interactive

Phones fetch it the next time the app opens (or after 10+ minutes away) and offer "Restart now".
Settings > "Check for updates" forces a check.

Needs a NEW APK instead: anything native (new permission, new native library/package, app.json plugins, Android
manifest, app icon/splash, expo SDK upgrade). When you do that, also bump `runtimeVersion` in app.json AND
`expo_runtime_version` in android/app/src/main/res/values/strings.xml (both "1" today) so old phones never receive
code that needs the new native parts.

Undo a bad update: publish the previous good code again with the same command (phones take the newest).
The app is signed in to Expo as the project owner (moolman14). Project id 61629900-412b-418b-a22f-482f9be8cda2.
