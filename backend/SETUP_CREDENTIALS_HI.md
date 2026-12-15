# Radhe Krishn Tent House Manager — Firebase और Vercel Credentials Setup (Hindi)

यह guide production repository `inde2021-coder/tenthouse` और Vercel project `tenthouse2026` के वर्तमान configuration के लिए है। Frontend Firebase project ID `rktentonline` है। किसी पुराने Audit Preview project या `radhe-krishna-online-booking` Firebase project की credentials यहाँ न लगाएँ।

## 1. सही Firebase project और service account

1. https://console.firebase.google.com/ खोलें।
2. Project `rktentonline` चुनें।
3. Project settings → Service accounts खोलें।
4. Firebase Admin SDK की service-account credentials बनाएँ। पहले साझा की गई पुरानी private key को दोबारा इस्तेमाल न करें; यदि वह key अब भी active है तो उसे revoke करके नई key बनाएँ।
5. Service-account JSON को सुरक्षित रखें। इसे ChatGPT, GitHub, frontend, APK या किसी सार्वजनिक स्थान पर paste न करें।

## 2. Vercel Production environment

Vercel → `tenthouse2026` project → Settings → Environment Variables खोलें। Production target में ये backend variables रखें:

- `FIREBASE_DATABASE_URL` — `https://rktentonline-default-rtdb.firebaseio.com`
- Firebase Admin credentials के लिए नीचे दिए गए दो विकल्पों में से केवल एक उपयोग करें:
  - `FIREBASE_SERVICE_ACCOUNT_JSON` — service-account JSON का पूरा content; या
  - `FIREBASE_PROJECT_ID` = `rktentonline`, `FIREBASE_CLIENT_EMAIL`, और `FIREBASE_PRIVATE_KEY` — तीनों split variables।

यदि JSON variable भरा हुआ है तो backend उसी को प्राथमिकता देता है; इसलिए उसमें मौजूद `project_id` भी `rktentonline` होना चाहिए। गलत Firebase project की key और database URL मिलाने से login/data access विफल होगा। सभी credentials को **Sensitive** रखें और उन्हें केवल Vercel Environment Variables में रखें।

Preview environment के लिए भी अलग credentials तभी बनाएँ जब Preview deployment वास्तव में इस्तेमाल हो; Preview और Production की Firebase service-account keys या Admin passwords को अनजाने में आपस में न मिलाएँ।

## 2A. Preview और Production Admin Login / OTP सुरक्षा

- `ADMIN_LOCAL_PASSWORD` — Admin Login का password। Vercel में Preview और Production environment के लिए अलग से **Sensitive** variable के रूप में रखें। कम-से-कम 12 अक्षर का मजबूत, unique password रखें; इसे वेबसाइट, Firebase या GitHub में न लिखें।
- `ADMIN_BOOTSTRAP_EMAIL` — Google Admin Login के लिए एक verified Google email allowlist। केवल इसी exact email (case-insensitive) को Google से Admin अधिकार मिलेगा; इसे Vercel में **Sensitive** environment variable के रूप में रखें, frontend या Git में नहीं.
- `OTP_HMAC_SECRET` — OTP digest के लिए अलग random secret; कम-से-कम 32 अक्षर रखें। इसे Admin password या WhatsApp secret के साथ reuse न करें।
- `ADMIN_API_TOKEN` — केवल local development/test में वैकल्पिक compatibility token है। Vercel Preview/Production में `NODE_ENV=production` होने पर backend इसे ignore करता है। इसे वेबसाइट Settings या browser local storage में दर्ज न करें।

Admin Login के दो तरीके हैं:

- **Local Password:** password HTTPS से backend को जाता है; backend Firebase Admin SDK से Firebase custom token बनाता है; browser Firebase custom-token sign-in करता है।
- **Google:** Firebase Google provider से sign-in होता है। Backend verified email को `ADMIN_BOOTSTRAP_EMAIL` से मिलाता है; match होने पर Admin SDK केवल अनुपस्थित `erp_admins/{uid}` grant को provision करता है। पहले से revoked (`false`) grant को यह flow दोबारा enable नहीं करता। दूसरे Google accounts को Admin access नहीं मिलता।

हर protected request पर backend Firebase ID token और `erp_admins/{uid}` grant verify करता है। Firebase Console में Google provider enabled और Production domain authorized होना आवश्यक है। Android WebView Credential Manager का `GOOGLE_WEB_CLIENT_ID` उसी Firebase project के Web OAuth client ID से match होना चाहिए.

`PUBLIC_ORIGIN` में उसी Vercel environment का वास्तविक origin डालें जिसे जाँचना है। पुराने deployment/branch का hard-coded preview URL इस्तेमाल न करें। Production के लिए `https://tenthouse2026.vercel.app` रखें; Preview के लिए वर्तमान Preview deployment का origin रखें।

## 3. WhatsApp Cloud API के लिए बाकी secrets

इसी Preview target और इसी branch में ये दो encrypted variables जोड़ें:

- `WHATSAPP_ACCESS_TOKEN` — Meta WhatsApp Cloud API का valid access token
- `WHATSAPP_APP_SECRET` — Meta App Dashboard → App settings → Basic में App Secret

पहले से मौजूद variables:
- `WHATSAPP_WEBHOOK_VERIFY_TOKEN` — Vercel/Render Environment Variables में नया random secret रखें; यही मान Meta Webhook configuration में डालें। इसे GitHub, README या frontend में कभी न लिखें।
- `WHATSAPP_PHONE_NUMBER_ID` — पहले से Preview में मौजूद है।

Meta App ID और WhatsApp Business Account ID जानकारी के लिए उपयोगी हैं, लेकिन वर्तमान webhook signature check और message-send code में इन दो secrets की जगह नहीं लेते।

## 3A. AI सहायक

यदि Preview में Shraddha AI चलाना है, तो Preview target में ये variables भी जोड़ें:

- `AI_PROVIDER=gemini`
- `AI_API_KEY` — अपनी Gemini API key
- `AI_MODEL=gemini-2.5-flash`
- `AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta`

AI key केवल Vercel में रखें। Frontend/GitHub में न डालें।

## 4. Save के बाद जाँच

Environment Variables बदलने के बाद उसी Preview branch का नया deployment बनाएँ। फिर ये endpoints जाँचें:

- `/api/health` — API चल रही हो तो HTTP 200
- `/api/ready` — Firebase Admin जुड़ने पर HTTP 200 और `persistentDatabaseReady: true`
- `/api/webhook?hub.mode=subscribe&hub.verify_token=<configured-secret>&hub.challenge=TEST123` — response body `TEST123` (URL में वास्तविक secret कभी commit न करें)
- `/webhooks/whatsapp` — यही legacy route भी उपलब्ध है

Firebase credentials के बिना `/api/ready` का HTTP 503 देना जानबूझकर fail-safe व्यवहार है। इससे production-जैसे वातावरण में booking, OTP और payment data अस्थायी memory में save होने का जोखिम नहीं रहता।

## 5. सुरक्षा

- Service Account JSON, private key, Meta App Secret और Access Token किसी को चैट में न भेजें।
- Secrets केवल Vercel Environment Variables में रखें।
- Preview ठीक होने और पूरे परीक्षण पास होने से पहले Production में secrets copy न करें और Meta Callback URL न बदलें।


## Webhook secret rotation — आवश्यक सुरक्षा कदम

इस repository की पुरानी Git history में पहले इस्तेमाल किया गया webhook verification token मौजूद हो सकता है। केवल इस documentation को बदलने से Git history साफ नहीं होती। Production में नया random `WHATSAPP_WEBHOOK_VERIFY_TOKEN` Hosting Environment Variables में सेट करें, Meta App Dashboard के Webhooks configuration में वही नया मान डालें, फिर backend redeploy करके webhook verify करें। पुराने मान को दोबारा उपयोग न करें।


## 6. Firebase Realtime Database Rules — Admin UID allowlist

Repository root में `database.rules.json` fail-closed rules template दिया है। यह `tent_erp_data` को केवल signed-in और explicitly allowlisted Firebase Auth UID को read/write करने देता है। सामान्य authenticated Google account को अपने-आप ERP data access नहीं मिलता।

Firebase Console में लागू करने के चरण:
1. Firebase Console → Realtime Database → Rules खोलें।
2. Repository की `database.rules.json` सामग्री Rules editor में paste करके Publish करें।
3. Authentication → Users में अपने verified admin Google account का Firebase UID देखें।
4. Realtime Database → Data में root पर `erp_admins` object बनाएँ और उसके अंदर key को उस exact UID से match करें, value Boolean `true` रखें। उदाहरण: `erp_admins/ADMIN_FIREBASE_UID = true`।
5. दूसरे किसी account को UID allowlist में न जोड़ें। `erp_admins` को client-side app से लिखने की अनुमति न दें; rules में उसका read/write बंद है। Admin SDK/server-side Firebase credentials ही allowlist provision/update करें।

महत्वपूर्ण: यह repository में सुरक्षित template है, Production Firebase Console पर अपने-आप लागू नहीं हुआ है। UID allowlist provision किए बिना ये rules सभी browser clients के लिए cloud read/write deny करेंगे। Production में apply करने के बाद admin Google login, cloud read, cloud write और cross-device sync को वास्तविक account से जाँचना आवश्यक है।


---

## नए डेवलपर के लिए विस्तृत हिंदी coding guide

पूरे repository की file-by-file architecture, backend modules, frontend function groups, Android WebView, Firebase rules, CI workflows, test suite, security invariants और safe change process के लिए [`docs/DEVELOPER_GUIDE_HI.md`](docs/DEVELOPER_GUIDE_HI.md) देखें। यह internal developer documentation है; customer/Admin UI में render नहीं होती।
