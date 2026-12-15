# WhatsApp Cloud API Webhook और Booking Automation (Hindi)

Webhook routes `/api/webhook` और `/webhooks/whatsapp` Meta signature verification के बाद incoming messages process करते हैं।

## Meta setup
- Callback URL: `https://YOUR_BACKEND_DOMAIN/api/webhook`
- Verify token: backend environment में `WHATSAPP_WEBHOOK_VERIFY_TOKEN`; Meta Dashboard में यही value डालें।
- App secret: `WHATSAPP_APP_SECRET`; POST signature `X-Hub-Signature-256` verify होती है।
- WhatsApp Business Account webhook के `messages` field को subscribe करें।
- Sending के लिए `WHATSAPP_ACCESS_TOKEN` और `WHATSAPP_PHONE_NUMBER_ID` server environment में रखें। Secret कभी frontend में न रखें।
- ग्राहक का message या interactive button reply inbox में idempotently save होता है। Hindi/English parser स्पष्ट fields और एक से अधिक stock items की अलग-अलग quantities निकालता है; missing fields पूछता है। Items उदाहरण: `items: Plastic Chair x 100 | Round Table x 10`.
- पूरा विवरण मिलने पर ग्राहक को summary और Confirm Booking / Edit Details / Cancel buttons मिलते हैं। Confirm पर exact stock item, rental date overlap, available quantity और catalog rent जाँचकर ERP में `Pending Approval` booking बनती है। यह Admin approval का विकल्प नहीं है।
- Booking status और advance verification के बाद WhatsApp-origin customer को automatic alert queue किया जाता है।
- Delivery/read/failure callbacks `erpData/whatsappDelivery` में persist होते हैं। Admin APIs `GET /api/whatsapp/outbox` queue स्थिति दिखाती है और `POST /api/whatsapp/outbox/:id/retry` failed/dead-letter संदेश को manually retry कर सकती है।

## Durable retry queue
- Outgoing replies और booking alerts Firebase RTDB के `erpData/whatsappOutbox` में idempotency key के साथ save होते हैं।
- Failed sends exponential backoff से retry होते हैं; 7 failed attempts के बाद dead-letter status रहता है।
- `backend/vercel.json` में Vercel Cron हर मिनट `GET /api/cron/whatsapp-outbox` call करता है।
- Vercel Project Environment में कम-से-कम 32 characters का random `CRON_SECRET` set करें। Vercel Cron इसी secret को `Authorization: Bearer ...` header में भेजता है।
- Vercel deployment में Cron enabled होना चाहिए; Cron configuration availability plan/account पर निर्भर हो सकती है। Cron call को manually public न करें।

## Meta policy
- ग्राहक द्वारा शुरू की गई बातचीत में free-form replies 24-hour customer-service window के भीतर भेजें।
- Window के बाहर business-initiated notifications के लिए Meta-approved template आवश्यक है। इसके लिए `WHATSAPP_BOOKING_TEMPLATE_NAME` और `WHATSAPP_BOOKING_TEMPLATE_LANGUAGE` सेट करें और Meta में matching approved template बनाएं। Template body में तीन text variables रखें: booking number, alert message, event date.
- Customer opt-in और applicable WhatsApp Business policies का पालन करें। Provider acceptance delivered/read होने की गारंटी नहीं है।

## Required environment
`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `FIREBASE_DATABASE_URL`, Firebase Admin service credentials, `CRON_SECRET`; optional approved template name/language.

## Test
Meta test number से पहले greeting, menu, complete booking details, Confirm Booking, duplicate confirm, unavailable item, insufficient stock, admin approve/reject, advance verification और retry/dead-letter flows जाँचें। Production credentials और real Meta delivery के बिना live WhatsApp delivery test पास नहीं माना जाएगा।


---

## नए डेवलपर के लिए विस्तृत हिंदी coding guide

पूरे repository की file-by-file architecture, backend modules, frontend function groups, Android WebView, Firebase rules, CI workflows, test suite, security invariants और safe change process के लिए [`docs/DEVELOPER_GUIDE_HI.md`](docs/DEVELOPER_GUIDE_HI.md) देखें। यह internal developer documentation है; customer/Admin UI में render नहीं होती।
