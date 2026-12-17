# Payment gateway setup (server-side)

The Admin Settings page remains the selector for one active provider at a time. Never put a secret in the browser, Firebase settings, source control, a screenshot, or a chat message.

## Server environment variables

Create separate TEST and LIVE variables in Vercel. Set them for the intended deployment environments.

| Provider | Test variables | Live variables |
|---|---|---|
| Razorpay | `RAZORPAY_TEST_KEY_ID`, `RAZORPAY_TEST_KEY_SECRET`, `RAZORPAY_TEST_WEBHOOK_SECRET` | `RAZORPAY_LIVE_KEY_ID`, `RAZORPAY_LIVE_KEY_SECRET`, `RAZORPAY_LIVE_WEBHOOK_SECRET` |
| Cashfree | `CASHFREE_TEST_APP_ID`, `CASHFREE_TEST_SECRET_KEY`, `CASHFREE_TEST_WEBHOOK_SECRET` | `CASHFREE_LIVE_APP_ID`, `CASHFREE_LIVE_SECRET_KEY`, `CASHFREE_LIVE_WEBHOOK_SECRET` |
| PhonePe | `PHONEPE_TEST_CLIENT_ID`, `PHONEPE_TEST_CLIENT_SECRET`, `PHONEPE_TEST_CLIENT_VERSION`, `PHONEPE_TEST_WEBHOOK_USERNAME`, `PHONEPE_TEST_WEBHOOK_PASSWORD` | `PHONEPE_LIVE_CLIENT_ID`, `PHONEPE_LIVE_CLIENT_SECRET`, `PHONEPE_LIVE_CLIENT_VERSION`, `PHONEPE_LIVE_WEBHOOK_USERNAME`, `PHONEPE_LIVE_WEBHOOK_PASSWORD` |

The adapter also accepts legacy un-suffixed server variables (for example `RAZORPAY_KEY_ID`) as a fallback. Prefer mode-specific variables so test credentials can never be confused with live credentials.

## Current implementation boundary

- Server-only order creation adapters are implemented for Razorpay Orders API, Cashfree PG Orders API and PhonePe Standard Checkout V2.
- Signature helper functions are implemented for Razorpay checkout signatures, Cashfree webhook signatures and PhonePe SHA-authenticated webhooks.
- Admin gateway status diagnostics report whether the selected mode has server credentials. They do not expose secret values.
- Customer checkout UI, durable gateway-order persistence, provider webhook endpoints, payment-status reconciliation and automatic booking-ledger settlement are not yet complete. Do not enable a provider for real customer payments until those stages and sandbox tests are finished.
- UPI/UTR remains a separate manual verification path. A redirect or UTR alone must never mark a payment as verified.

## Provider setup references

- Razorpay Orders API: https://razorpay.com/docs/api/orders/create/
- Cashfree Create Order and Checkout: https://www.cashfree.com/devstudio/preview/pg/web/checkout
- Cashfree webhook verification: https://www.cashfree.com/devstudio/preview/pg/tools/webhookVerification
- PhonePe Standard Checkout V2 create payment: https://developer.phonepe.com/payment-gateway/website-integration/standard-checkout/api-integration/api-reference/create-payment
- PhonePe authorization: https://developer.phonepe.com/payment-gateway/website-integration/standard-checkout/api-integration/api-reference/authorization
- PhonePe webhook verification: https://developer.phonepe.com/payment-gateway/website-integration/standard-checkout/api-integration/api-reference/webhook
