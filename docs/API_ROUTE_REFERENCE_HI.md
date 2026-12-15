# Backend API Route Reference — हिंदी

यह reference `backend/src/server.js` में मौजूद Express routes को समझने के लिए है। Route की वास्तविक implementation और middleware chain ही अंतिम source of truth है। किसी route का नाम/permission बदलने पर `tests/backend-api.test.cjs` और संबंधित module tests भी update करें।

## Common request pipeline

1. Request Express app तक आती है।
2. Helmet security headers, CORS origin policy, JSON parser/raw body capture और API rate limiter apply हो सकते हैं।
3. Route-specific limiter (login/OTP/booking/WhatsApp) अतिरिक्त abuse protection दे सकता है।
4. `authAdmin` Admin session/token verify करता है; `requireDurableStore` durable Firebase store उपलब्ध होने की शर्त लागू करता है।
5. Request body/path को Zod schema और domain validation से जाँचना चाहिए।
6. Handler Firebase/database operation करता है और safe JSON response देता है।
7. Central error middleware unexpected server errors को नियंत्रित response देता है।

## Route inventory

| Method | Path | उद्देश्य | Access/विशेष ध्यान |
|---|---|---|---|
| GET | `/health`, `/api/health` | Process health/liveness | Public health response में secrets या personal data न दें |
| GET | `/ready`, `/api/ready` | Dependency/readiness check | Backend durable store readiness का status |
| GET | `/api/public/google-client-id` | Public Google client ID configuration देना | केवल public client ID; private OAuth secret कभी नहीं |
| POST | `/api/admin/login` | Local Admin login | Login rate limiter, credential validation और secure session/token response |
| POST | `/api/admin/google-login` | Google Admin login token verification | Login limiter और verified identity/grant checks |
| GET | `/api/admin/session` | Current Admin session verify करना | Admin auth; response no-store |
| GET | `/api/admin/erp-data` | Admin ERP dataset load करना | Admin auth + durable store |
| GET | `/api/admin/diagnostics/data-summary` | Admin data summary/diagnostics | Admin auth; customer private details अनावश्यक रूप से expose न करें |
| POST | `/api/admin/stock/save` | Admin stock row create/update | Admin auth + durable store + stock validation/reservation concurrency |
| POST | `/api/admin/stock/delete` | Admin stock delete | Admin auth + durable store; open dispatch/return reservations सुरक्षित रखें |
| GET | `/api/diagnostics/providers` | Messaging/provider configuration diagnostics | Admin auth; tokens/secrets redact करें |
| POST | `/api/otp/send` | Customer OTP भेजना | OTP send limiter, durable store, phone normalization और resend throttling |
| POST | `/api/otp/verify` | OTP verify करना | OTP verify limiter, attempt count/expiry/one-time consumption |
| GET | `/api/webhook`, `/webhooks/whatsapp` | WhatsApp webhook verification handshake | Meta verify token/challenge validation |
| POST | `/api/webhook`, `/webhooks/whatsapp` | WhatsApp incoming message/status events | Durable store, provider payload validation, idempotency और webhook verification |
| GET | `/api/cron/whatsapp-outbox` | Scheduled outbox sweep | Cron authentication; public arbitrary invocation न हो |
| GET | `/api/cron/whatsapp-outbox/github-actions` | GitHub Actions OIDC-authenticated outbox sweep | Strict OIDC claim allow-list; workflow identity validate करें |
| GET | `/api/whatsapp/outbox` | Admin outbox list/status | Admin auth + durable store |
| POST | `/api/whatsapp/outbox/:id/retry` | Failed/eligible outbox item retry | Admin auth; idempotency/backoff रखें |
| GET | `/api/whatsapp/inbox` | Admin incoming message inbox | Admin auth + durable store |
| POST | `/api/whatsapp/inbox/:id/reply` | Admin reply to incoming message | Admin auth; recipient/message validation |
| POST | `/api/whatsapp/inbox/:id/status` | Inbox item status update | Admin auth; valid status transitions |
| POST | `/api/customer/bookings` | Customer portal से booking create | Booking rate limiter, durable store, validation, unique ID allocation और stock reservation |
| POST | `/api/bookings/allocate-display-numbers` | Display booking serial allocate करना | Admin auth; atomic counter; primary booking ID न बदलें |
| GET | `/api/customer/stock` | Public customer stock snapshot | केवल sanitized/public available stock; Admin-only fields नहीं |
| GET | `/api/customer/bookings` | Admin/customer booking records list | Admin auth + durable store |
| PATCH | `/api/admin/bookings/:id/status` | Admin booking status update | Admin auth; valid workflow transition और audit event |
| PATCH | `/api/customer/bookings/:id/advance` | Advance payment verification/update | Admin auth; payment verification ledger and audit |
| PUT | `/api/customer/bookings/:id` | Booking record update | Admin auth; schema validation, source-aware record resolution |
| PUT | `/api/customer/bookings/:id/workflow` | Booking workflow state update | Admin auth; consistency validation और pending state transitions |
| GET | `/api/customer/bookings/:id/status` | Customer booking status lookup | Customer lookup limiter; only minimal authorized booking status |
| PATCH | `/api/customer/bookings/:id/status` | Admin/customer booking status transition | Admin auth; valid transition, source resolution और audit |
| POST | `/api/whatsapp/send` | Admin द्वारा WhatsApp message भेजना | Admin auth + WhatsApp send limiter |
| GET | `/api/audit-log` | Audit trail query | Admin auth; immutable/append-only audit intent |
| POST | `/api/payments/record-utr` | UTR/payment reference record करना | Admin auth + durable store; UTR verify न होने तक paid न मानें |
| GET | `/api/payments/pending` | Pending payment verification list | Admin auth + durable store |
| POST | `/api/payments/:id/verify` | Payment record verify/reject | Admin auth; verified amount/booking association/audit |

## Test-only routes

| Method | Path | उद्देश्य |
|---|---|---|
| POST | `/__test/seed-payment-booking` | API tests के लिए payment fixture seed |
| POST | `/__test/seed-customer-booking` | API tests के लिए customer booking fixture seed |

इन routes को production public surface में expose नहीं होना चाहिए। इनके environment guards और test-only authentication को हटाना सुरक्षा regression होगा।

## Route बदलने से पहले checklist

- [ ] HTTP method और path सही है; route order किसी दूसरे route को shadow नहीं करता।
- [ ] Public बनाम Admin permission स्पष्ट है; केवल frontend hide करना पर्याप्त नहीं।
- [ ] Rate limit/OTP attempt limit सही जगह लागू है।
- [ ] Request schema, path params और data types validate हैं।
- [ ] Durable store unavailable होने पर misleading success response नहीं जाता।
- [ ] Firebase transaction/atomic update और concurrent write handling सही है।
- [ ] Response में secrets, tokens, OTP, private customer data या internal diagnostics नहीं आते।
- [ ] Error status और JSON shape stable हैं।
- [ ] API integration tests और related business regression tests pass हैं।
