# Tenthouse ERP Android app (single APK)\n\nएक ही APK में Customer Panel और Admin Panel दोनों उपलब्ध हैं। दोनों का Login और अधिकार वेबसाइट/Firebase Backend के मौजूदा role checks से नियंत्रित होता है; अलग-अलग APK नहीं बनते।

This Android app opens the live Tenthouse ERP in a native Android WebView. The same APK serves Customer and Admin roles; Admin-only operations remain protected by the existing server-side authentication.\n\nProduction URL:
https://tenthouse2026.vercel.app/

Build a debug APK with:
```bash
gradle --no-daemon -p android :app:assembleDebug
```
The installable debug APK is generated at `android/app/build/outputs/apk/debug/app-debug.apk`.

Camera and microphone access are requested by Android only when the web app asks for them. This wrapper requires an internet connection because the ERP and its backend are hosted online.


---

## नए डेवलपर के लिए विस्तृत हिंदी coding guide

पूरे repository की file-by-file architecture, backend modules, frontend function groups, Android WebView, Firebase rules, CI workflows, test suite, security invariants और safe change process के लिए [`docs/DEVELOPER_GUIDE_HI.md`](docs/DEVELOPER_GUIDE_HI.md) देखें। यह internal developer documentation है; customer/Admin UI में render नहीं होती।
