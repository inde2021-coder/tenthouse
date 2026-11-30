# Tenthouse ERP Android wrapper

This Android app opens the live Tenthouse ERP in a native Android WebView:
https://tenthouse2026.vercel.app/

Build a debug APK with:
```bash
gradle --no-daemon -p android :app:assembleDebug
```
The installable debug APK is generated at `android/app/build/outputs/apk/debug/app-debug.apk`.

Camera and microphone access are requested by Android only when the web app asks for them. This wrapper requires an internet connection because the ERP and its backend are hosted online.
