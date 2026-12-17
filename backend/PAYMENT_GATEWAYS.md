# Payment gateway setup (server-side)

The Admin Settings page remains the selector for one active provider at a time. Never put a secret in the browser, Firebase settings, source control, a screenshot, or a chat message.

## Server environment variables

Create separate TEST and LIVE variables in Vercel. Set TEST variables on Preview/Development and LIVE variables on Production. The checkout return URL follows the current Preview deployment host for Preview builds and the production domain for Production builds.

| Provider | Test variables | Live variables |
|---|---|---|
| Razorpay | `RAZORPAY_TEST_KEY_ID`, `RAZORPAY_TEST_KEY_SECRET`, `RAZORPAY_TEST_WEBHOOK_SECRET` | `RAZORPAY_LIVE_KEY_ID`, `RAZORPAY_LIVE_KEY_SECRET`, `RAZORPAY_LIVE_WEBHOOK_SECRET` |
| Cashfree | `CASHFREE_TEST_APP_ID`, `CASHFREE_TEST_SECRET_KEY`, `CASHFREE_TEST_WEBHOOK_SECRET` | `CASHFREE_LIVE_APP_ID`, `CASHFREE_LIVE_SECRET_KEY`, `CASHFREE_LIVE_WEBHOOK_SECRET` |
| PhonePe | `PHONEPE_TEST_CLIENT_ID`, `PHONEPE_TEST_CLIENT_SECRET`, `PHONEPE_TEST_CLIENT_VERSION`, `PHONEPE_TEST_WEBHOOK_USERNAME`, `PHONEPE_TEST_WEBHOOK_PASSWORD` | `PHONEPE_LIVE_CLIENT_ID`, `PHONEPE_LIVE_CLIENT_SECRET`, `PHONEPE_LIVE_CLIENT_VERSION`, `PHONEPE_LIVE_WEBHOOK_USERNAME`, `PHONEPE_LIVE_WEBHOOK_PASSWORD` |

Only the explicitly selected mode's variables are accepted. Un-suffixed fallback variables are deliberately disabled so TEST mode can never silently pick up LIVE credentials.

## Webhook URLs to register in each merchant dashboard

Use HTTPS callback URLs matching the Vercel deployment that created the order. Production orders use the production URL below. For sandbox orders, register the current Preview deployment URL (or a stable Preview alias) with the TEST webhook credentials; do not send TEST events to a production deployment that lacks the TEST secrets.

- Razorpay: Production `https://tenthouse2026.vercel.app/api/payments/webhook/razorpay`; Preview `https://<current-preview-host>/api/payments/webhook/razorpay` — subscribe to `payment.captured`.
- Cashfree: Production `https://tenthouse2026.vercel.app/api/payments/webhook/cashfree`; Preview `https://<current-preview-host>/api/payments/webhook/cashfree` — order creation sends the matching deployment URL as `notify_url`; subscribe to `PAYMENT_SUCCESS_WEBHOOK`.
- PhonePe Standard Checkout V2: Production `https://tenthouse2026.vercel.app/api/payments/webhook/phonepe`; Preview `https://<current-preview-host>/api/payments/webhook/phonepe` — configure SHA-256 authentication with the matching TEST/LIVE webhook username and password; subscribe to `checkout.order.completed`. The handler reads the event from `event` and the state from root-level `payload.state`.

Do not point TEST merchant events at production credentials or mix TEST and LIVE secrets. The callback URL is public, but only signed/authenticated events are accepted. The handler uses raw request bytes for signature validation, stores a durable deduplication record, permits safe retries for events still pending processing, and confirms the final order state against the provider API before updating the ERP payment and booking records.

## Current implementation boundary

- Server-only order creation adapters are implemented for Razorpay Orders API, Cashfree PG Orders API and PhonePe Standard Checkout V2.
- Signature helper functions are implemented for Razorpay checkout signatures, Cashfree webhook signatures and PhonePe SHA-authenticated webhooks.
- Admin gateway status diagnostics report whether the selected mode has server credentials. They do not expose secret values.
- Customer booking form can initiate the selected provider checkout for an advance; the booking tracker also offers a server-validated payment action when a balance due is stored. Server-side order persistence, provider status reconciliation, signed webhook endpoints, retry-safe event deduplication and booking-ledger settlement are implemented on the feature branch. They still require full sandbox checkout tests and merchant callback configuration before live payments.
- UPI/UTR remains a separate manual verification path. A redirect or UTR alone must never mark a payment as verified.

## Provider setup references

- Razorpay Orders API: https://razorpay.com/docs/api/orders/create/
- Cashfree Create Order and Checkout: https://www.cashfree.com/devstudio/preview/pg/web/checkout
- Cashfree webhook verification: https://www.cashfree.com/devstudio/preview/pg/tools/webhookVerification
- PhonePe Standard Checkout V2 create payment: https://developer.phonepe.com/payment-gateway/website-integration/standard-checkout/api-integration/api-reference/create-payment
- PhonePe authorization: https://developer.phonepe.com/payment-gateway/website-integration/standard-checkout/api-integration/api-reference/authorization
- PhonePe webhook verification: https://developer.phonepe.com/payment-gateway/website-integration/standard-checkout/api-integration/api-reference/webhook
