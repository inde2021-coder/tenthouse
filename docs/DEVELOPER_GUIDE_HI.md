# Tenthouse ERP — संपूर्ण Developer Guide (हिंदी)

> **यह दस्तावेज़ केवल developers/maintainers के लिए है।** इसे वेबसाइट के customer/Admin UI में import या render नहीं किया जाता। HTML में मौजूद developer guide HTML comment के अंदर है। यहाँ code के examples/IDs/functions केवल source समझाने के लिए हैं। किसी भी वास्तविक secret, API key, password, OTP या customer record को यहाँ न जोड़ें।

## 1. प्रोजेक्ट का उद्देश्य और architecture

यह repository बर्तन किराये के business के लिए customer booking portal, Admin ERP, Firebase-backed data sync, Node.js API, WhatsApp integration और Android WebView wrapper का संयुक्त प्रोजेक्ट है।

मुख्य data/control flow:

1. Browser में `backend/public/index.html` load होता है। यह customer portal और Admin ERP का मुख्य UI तथा legacy browser-side business logic रखता है।
2. UI का theme `backend/public/rk-reference-theme.css` से आता है। HTML में मौजूद पुराने/feature-specific CSS rules भी लागू हो सकते हैं; CSS cascade में बाद के और अधिक specific rules प्रभावी हो सकते हैं।
3. Browser Firebase Web SDK से authentication/realtime data features चलाता है और protected/server-side काम के लिए `/api/*` endpoints को request कर सकता है।
4. Node.js API का मुख्य entry point `backend/src/server.js` है। यह Express app, middleware, Firebase Admin access, validation, authorization और route handlers को जोड़ता है।
5. Server के अलग modules छोटे domain rules implement करते हैं: stock, WhatsApp parsing, billing amounts, GitHub OIDC और Admin grants।
6. Firebase Realtime Database rules `database.rules.json` में हैं। ये server authorization और browser UI से अलग सुरक्षा परत हैं।
7. `backend/public/sw.js` app-shell assets cache करता है। इसे customer data, API responses, payment records या authenticated content cache नहीं करना चाहिए।
8. Android app `MainActivity.java` में WebView container और native Google Credential Manager bridge देता है; असली web app production URL से load होता है।
9. GitHub Actions/CircleCI tests, security checks, Android build और WhatsApp outbox scheduled processing चलाते हैं।

**महत्वपूर्ण architecture सीमा:** यह codebase अभी पूरी तरह छोटे modules में विभाजित नहीं है। खासकर `backend/public/index.html` और `backend/src/server.js` बड़े legacy files हैं। इन्हें समझे बिना refactor/replace न करें।

## 2. कौन-सी file किस काम की है — repository map

### 2.1 Browser application और static assets

| File | जिम्मेदारी | बदलाव करते समय क्या जाँचें |
|---|---|---|
| `backend/public/index.html` | Production customer/Admin HTML, browser JS, inline CSS, forms, navigation, booking, stock UI, payment, print और Firebase client logic | Customer fields, IDs, inline handlers, CSS cascade, duplicate IDs, booking save/search, login, mobile view और tests |
| `backend/public/rk-reference-theme.css` | Shared visual theme; CSS variables, colors, typography, panels, tables, responsive styling | CSS specificity, HTML IDs/classes, duplicate CSS copies, mobile/print behavior |
| `backend/public/sw.js` | PWA service worker; install/activate/fetch और app-shell cache | API/customer/payment/Firebase data cache न हो; cache version bump और offline behavior |
| `backend/public/manifest.webmanifest` | PWA name, icons, display mode, colors, start URL | JSON syntax, correct icon paths, deployed path |
| `backend/public/icon.svg`, `radhe-krishna-logo.svg`, `customer-hero.svg`, `bartan-hero.svg`, `bartan-slide-*.svg` | Logo, app icon, hero/utensil slide illustrations | SVG XML validity, viewBox, accessibility title, dimensions, safe paths |

Repository में कुछ static assets की root-level और `public/` copies भी हैं। ये deployment/test aliases या compatibility copies हो सकती हैं। उन्हें स्वतः redundant मानकर delete न करें। पहले `firebase.json`, `backend/vercel.json`, workflow और alias tests देखें।

### 2.2 Backend modules

| File | मुख्य काम | संबंधित functions / concepts |
|---|---|---|
| `backend/src/server.js` | Express API का मुख्य entry point; middleware, Firebase Admin initialization, route definitions, validation और API responses | Express app, CORS, Helmet, rate limit, Zod schemas, Firebase Auth/Database, route handlers, error handling |
| `backend/src/admin-grants.js` | Admin grant state को initialize/validate करने वाले छोटे pure helpers | `grantIfUninitialized`, `isActiveAdminGrant`; revoke state को वापस true न करना |
| `backend/src/booking-billing.js` | Booking payment ledger से paid/due/notification bill amounts निकालना | `getBookingPaidAmount`, `getBookingNotificationBillAmounts`; UI ledger rules के साथ parity |
| `backend/src/github-oidc.js` | GitHub Actions OIDC token claims की strict validation | issuer, audience, repository, ref, workflow, allowed event, expiry और not-before |
| `backend/src/stock-catalog.js` | Public customer stock rows sanitize/normalize करना और Hindi names map करना | `STOCK_HINDI_NAMES`, `toPublicCustomerStockItem`; unavailable/zero stock public list में न दिखे |
| `backend/src/stock-write.js` | Stock mutation, normalization, reservations, concurrency/availability और undefined cleanup | `removeUndefinedValues`, `normalizeStockRows`, stock identity/mutation/reservation helpers |
| `backend/src/whatsapp.js` | WhatsApp payload/error/token helpers और customer message से conservative booking data parse करना | date validation/extraction, menu payload, delivery status, provider error, bearer token |
| `backend/package.json` | Backend Node engine, scripts और dependencies | Node version, `check`, `test`, start/dev scripts, security overrides |

### 2.3 Backend tests

`backend/test/` में isolated backend module tests हैं। ये production UI के end-to-end tests नहीं हैं।

| Test file | किस behavior को verify करता है |
|---|---|
| `backend/test/admin-grants.test.js` | Admin grant initialization और revoked state |
| `backend/test/booking-billing.test.js` | Paid/due amount और billing eligibility |
| `backend/test/github-oidc.test.js` | Allowed/disallowed GitHub OIDC claims |
| `backend/test/stock-catalog.test.js` | Public stock normalization और Hindi labels |
| `backend/test/stock-reservations.test.js` | Reservation availability, dispatch और stock quantity invariants |
| `backend/test/stock-write.test.js` | Stock write normalization/mutation helpers |
| `backend/test/whatsapp.test.js` | WhatsApp parser, payload और provider error helpers |

### 2.4 Root-level tests और scripts

| File | उद्देश्य |
|---|---|
| `scripts/run-tests-with-html-aliases.cjs` | Temporary HTML aliases तैयार करके root test suite और Firebase emulator mode चलाना |
| `scripts/test-html-aliases.cjs` | Test के लिए canonical HTML की temporary copies बनाना और ownership marker से सुरक्षित cleanup |
| `tests/admin-puja-sidebar.test.cjs` | Admin sidebar में legacy/removed pooja UI regression guard |
| `tests/backend-api.test.cjs` | वास्तविक local Express API process पर HTTP routes, auth, validation और responses test करना |
| `tests/business-regression.test.cjs` | Browser और backend source में business-critical invariants की व्यापक regression suite |
| `tests/compact-return-invoice-layout.test.cjs` | Return/invoice compact layout |
| `tests/customer-booking-search-mobile-click.test.cjs` | Mobile booking search click behavior |
| `tests/customer-hero-viewport.test.cjs` | Hero viewport sizing/overflow |
| `tests/customer-home-booking-form-visible.test.cjs` | Customer home पर booking form visibility |
| `tests/customer-panel-final-layout.test.cjs` | Customer Panel final CSS, form, hero, footer, payment और marquee contracts |
| `tests/customer-payment-layout.test.cjs` | Payment field order/visibility |
| `tests/customer-portal-recovery.test.cjs` | Customer portal recovery और required fields |
| `tests/customer-screen-consistency.test.cjs` | Customer screens के visibility/layout consistency checks |
| `tests/dispatch-item-removal-regression.test.cjs` | Dispatch row/item removal |
| `tests/dispatch-observer-loop.test.cjs` | MutationObserver re-entry/loop guard |
| `tests/dispatch-print-source.test.cjs` | Dispatch print source and content |
| `tests/dispatch-stock-regression.test.cjs` | Dispatch में authoritative stock availability |
| `tests/firebase-emulator.cjs` | Firebase rules और frontend cloud merge/sync behavior का emulator integration test |
| `tests/google-login-regression.test.cjs` | Google login flow/source regression |
| `tests/html-duplicate-id-regression.test.cjs` | Duplicate HTML IDs |
| `tests/missing-list-render.test.cjs` | Missing item list rendering |
| `tests/no-default-rental-rate.test.cjs` | Missing rental rate पर काल्पनिक default charge न लगना |
| `tests/print-layout-clarity.test.cjs` | Print output readability |
| `tests/print-layout-options.test.cjs` | Print layout options |
| `tests/return-booking-search-dark-background.test.cjs` | Return booking search visual contrast |
| `tests/return-slip-quantity-regression.test.cjs` | Return slip quantities |
| `tests/settings-ui.test.cjs` | Settings controls/layout |
| `tests/stock-list-regression.test.cjs` | Stock list, normalization और UI regression |

Test file का नाम broad scope बताता है; exact assertions पढ़ना ज़रूरी है। Static source test यह साबित नहीं करता कि browser में animation, printer, OTP या third-party provider वास्तविक रूप से सफल है।

### 2.5 Android app

| File | उद्देश्य |
|---|---|
| `android/app/src/main/java/com/radhekrishn/tenthouse/MainActivity.java` | Native Android Activity; WebView lifecycle, navigation, loading/error UI, WebChromeClient, permissions, file chooser और Credential Manager integration |
| `android/app/src/main/AndroidManifest.xml` | Android app identity, permissions, Activity, intent/configuration declarations |
| `android/app/src/main/res/drawable/ic_launcher.xml` | Vector launcher icon |
| `android/app/build.gradle` | App module plugins, SDK levels, application ID, dependencies और build variants |
| `android/build.gradle` | Root Android build plugin/dependency configuration |
| `android/settings.gradle` | Gradle project name और included modules |
| `android/gradle.properties` | Gradle/JVM/Android build flags |
| `android/README.md` | Android build/run instructions |

Android wrapper और website एक ही चीज़ नहीं हैं। Web UI में बदलाव करने पर APK source में बदलाव आवश्यक नहीं हो सकता; लेकिन native WebView/credential/permission behavior बदलने पर Android build और physical device test चाहिए।

### 2.6 Deployment, security और Firebase configuration

| File | उद्देश्य |
|---|---|
| `.github/workflows/ci.yml` | Main CI workflow: install, static checks और test jobs |
| `.github/workflows/security.yml` | Security/dependency/code scanning workflow |
| `.github/workflows/android-apk.yml` | Android build workflow |
| `.github/workflows/whatsapp-outbox.yml` | Scheduled/manual WhatsApp outbox worker; OIDC identity restrictions के साथ |
| `.circleci/config.yml` | CircleCI validation workflow; GitHub Actions के अलावा अलग required check हो सकता है |
| `.github/dependabot.yml` | Dependency update automation |
| `database.rules.json` | Firebase Realtime Database read/write authorization rules |
| `firebase.json` | Firebase CLI/emulator/database configuration |
| `backend/vercel.json` | Backend Vercel routing/runtime configuration |
| `package.json` | Root scripts, test orchestration और root dependencies |
| `version.json`, `public/version.json` | App version metadata; copies का deployment purpose verify करें |
| `backend/.env.example` | Environment variable names/examples; यहाँ वास्तविक secret न रखें |
| `backend/Dockerfile` | Backend container image build/run instructions |

JSON और Web Manifest standard JSON format हैं; उनमें JavaScript-style comments जोड़ना invalid है। उनकी field-by-field व्याख्या इसी guide में रखें। `.yml` files में `#` comments, JavaScript में `//` या `/* */`, CSS में `/* */`, Java में `//` या `/* */`, XML/SVG में `<!-- -->` उपयोग करें।

### 2.7 अन्य developer documents

- `README_HI.md`: project setup/overview।
- `AUDIT_REPORT_HI.md`: audit findings/status; current code के विरुद्ध freshness verify करें।
- `CHANGELOG_HI.md`: बदलावों का इतिहास।
- `DESIGN-REFERENCE-SPEC.md`: visual reference requirements।
- `SECURITY.md` और `docs/SECURITY-HARDENING-PLAN.md`: security policy और hardening roadmap।
- `backend/SETUP_CREDENTIALS_HI.md`: backend credentials setup; secrets को commit न करें।
- `backend/WEBHOOK_SETUP_HI.md`: WhatsApp webhook configuration।

## 3. मुख्य browser UI और data IDs

HTML में ID unique होना चाहिए। JavaScript अक्सर ID से DOM element खोजता है; इसलिए ID rename करने से पहले पूरे repository में search करें।

| ID / क्षेत्र | भूमिका |
|---|---|
| `#customerFirstPortal` | Customer-facing portal root |
| `#adminPanel` | Admin ERP root |
| `#welcomeOverlay` | Welcome/login overlay |
| `#printableSlipArea` | Print-specific content |
| `#actionToast` | Status/error feedback |
| `#portalCustName`, `#portalCustMob`, `#portalCustAddress` | Customer contact fields (actual source ID spelling verify करें) |
| `#portalEventType`, `#portalGuestCount`, `#portalEventDate`, `#portalReturnDate` | Event/booking fields |
| `#portalStockSelect`, `#portalItemQty` | Customer stock selection and quantity |
| `#portalPayMode` | Payment mode selector |
| `#rkTrackBookingId`, `#rkTrackMobile` | Booking lookup inputs |
| `#rkDeveloperDetails` | Customer page पर intended developer/copyright footer; internal guide नहीं |
| `#rkCustomerConnectionDot` | Sync/connection state indicator |

> IDs की सूची source code में मौजूद वास्तविक spelling से verify करें। HTML ID case-sensitive होता है।

## 4. Frontend JavaScript — प्रमुख function groups

नीचे function groups navigation सहायता के लिए हैं। Actual signature, callers और implementation हमेशा source से पढ़ें।

### 4.1 Initialization और Firebase
- `initFirebaseConnection()`: Firebase connection/bootstrap।
- `loadAllFirebaseData()`: application datasets load करना।
- `getFirebaseAdminIdToken()`, `firebaseAdminHeaders()`: authenticated backend request headers।
- `syncToCloud()`, `flushPendingCloudSync()`: pending local writes remote sync करना।
- `queuePendingCloudBatch()`, `compactPendingCloudQueue()`: offline writes queue/compact करना।
- `reconcilePendingCloudSnapshot()`, `mergeCloudValuesThreeWay()`: baseline/local pending/latest cloud data merge।
- `commitCloudSyncUpdates()`, `persistMergedCloudValue()`: reconciled data persist करना।
- `updateRkSyncStatus()`: UI connection/sync state reflect करना।

### 4.2 Customer booking and tracking
- `setCustomerPanelView()`: home/booking/tracking view switch।
- `saveCustomerBooking()`: customer booking validation/save workflow।
- `lookupCustomerBookingStatus()`: booking lookup।
- `sendCustomerOtp()`, `verifyCustomerOtp()`: OTP request/verification path।
- `mergeCustomerPortalBookings()`, `syncCustomerBookingsFromBackend()`: customer/backend booking reconciliation।
- `getCustomerHeroImages()`, `renderCustomerHeroPreview()`, `applyCustomerHeroSettings()`: hero artwork selection/preview/apply।

### 4.3 Login and access
- `revealAdminGate()`, `openCustomerLogin()`, `handleShopNameTripleClick()`: access/login entry UI।
- `handleLocalAdminLogin()`, `handleGoogleAdminLogin()`, `signInWithNativeGoogleCredential()`: password/Google/native credential paths।
- `completeAdminLogin()`, `returnToCustomerPortal()`: post-login/return behavior।
Login flow में Firebase Auth, Google Identity Services, Android Credential Manager और backend authorization अलग-अलग चरण हैं; किसी एक का सफल होना पूरी login journey का प्रमाण नहीं।

### 4.4 Stock and dispatch
- `loadRealStockList()`, `saveStockItemReal()`, `editStockItem()`, `deleteStockItem()`: Admin stock CRUD।
- `mergeDuplicateStockRows()`, `importStockFromCSV()`: stock cleanup/import।
- `fetchAuthoritativeAdminStockSnapshotIfMissing()`: dispatch/admin stock snapshot fallback।
- `loadStockDropdowns()`, `refreshPublicCustomerStock()`: dropdown/public stock projection।
- `loadDispatchTable()`, `completeDispatch()`, `searchDispatchBooking()`: dispatch workflow।
- `addItemToPendingBookingDispatch()`, `addThirdPartyItemToDispatch()`: dispatch item rows।

### 4.5 Billing, returns, print and accounts
- `calculateBookingTotalRent()`, `getRentalUnitRate()`: rent calculation helpers।
- `getVerifiedAdvanceAmount()`, `getBookingPaidAmount()`: payment ledger amounts।
- `getEffectiveMissingCharge()`, `getMissingChargeTotal()`: missing item charge calculations।
- `printInvoice()`, `printDispatchSlip()`, `printWithStampImages()`, `rkPrintStampHtml()`: print pipelines।
- Daily expense/vendor/ledger functions को संबंधित page code और tests के साथ पढ़ें।

### 4.6 WhatsApp and admin messaging
- `loadWhatsAppInbox()`, `sendWhatsAppAdminReply()`, `loadWhatsAppOutbox()`, `retryWhatsAppOutbox()`, `sendWhatsAppMessage()`: inbox/outbox/message workflows।
- Browser UI केवल request शुरू करता है; delivery status provider webhook/outbox server से confirm होना चाहिए।

## 5. Backend server.js पढ़ने का तरीका

`backend/src/server.js` सबसे बड़ा server-side file है। इसे ऊपर से नीचे इस क्रम में समझें:

1. **Imports:** Express, CORS, Helmet, rate limiting, Zod, Node built-ins, Firebase Admin और local modules।
2. **App/environment setup:** app instance, port, production/deployment environment, proxy trust और security headers।
3. **Firebase Admin initialization:** credentials/database/auth clients। Credential resolution और failure handling देखें।
4. **Shared helpers:** JSON parsing, response helpers, error handling, data read/write, auth token validation, input sanitization।
5. **Validation schemas:** Zod schemas request body/path/query को validate करते हैं। Validation bypass न करें।
6. **Authorization middleware:** customer/public endpoints और Admin-only endpoints के permission boundaries।
7. **Health/diagnostic routes:** health checks में secrets या private data leak न हो।
8. **Customer booking routes:** public booking create/lookup/status/OTP related paths; identity checks और rate limits पढ़ें।
9. **Admin routes:** stock, booking, dispatch, settings, backup and reports; Admin token/grant checks आवश्यक।
10. **Stock routes:** normalize, validate, reserve, mutate, transaction/concurrency handling।
11. **WhatsApp routes:** webhook verification/incoming events, outbound send, status processing और outbox retry।
12. **GitHub OIDC route:** scheduled worker token claims verify करके सीमित operation authorize करना।
13. **Static hosting/fallback/error handlers:** Vercel path और local development behavior।
14. **Listen/export:** server local mode में कैसे start होता है और tests इसे कैसे spawn करते हैं।

Route बदलते समय request method/path, authentication middleware, validation schema, DB path, response shape, error status, rate limit और संबंधित API test सभी साथ update करें।

## 6. CSS को समझना

- CSS selector तय करता है कौन-सा element प्रभावित होगा।
- Declaration `property: value` styling/behavior का CSS पक्ष बदलती है।
- `#id` ID, `.class` class, `[hidden]` attribute selector और `:root` global variables के लिए है।
- `@media` responsive breakpoint; `@keyframes` animation steps; `@supports` browser capability check।
- `!important` cascade priority बदलता है; नए overrides जोड़ने के बजाय पुराने conflict को ठीक करें।
- `transform` animation keyframes से प्रभावित हो सकता है; animated element पर pinned `transform: ... !important` marquee को रोक सकता है।
- `position` + `z-index` stacking; `overflow` clipping/scroll; `display` layout; `min-width`/flex/grid sizing पर असर डालते हैं।
- `backend/public/rk-reference-theme.css`, `public/rk-reference-theme.css`, `rk-reference-theme.css` copies को एक ही source मानकर न चलें; alias/deploy config से authority तय करें।

## 7. Backend data correctness और security invariants

1. **No invented data:** missing rent rate, stock quantity, customer date या charge को अनुमान से न भरें।
2. **Payment ledger:** paid amount में केवल eligible/verified advance और actual installments शामिल हों; due = max(0, bill total − paid) के समान नियम रखें।
3. **Stock reservations:** available stock का अर्थ physical quantity minus outstanding reserved/undispatched quantities है; केवल UI dropdown से availability तय नहीं होती।
4. **Atomic writes:** concurrent stock changes के लिए transaction/expected baseline/reservation checks का उपयोग करें।
5. **Undefined values:** Firebase Realtime Database `undefined` स्वीकार नहीं करता; nested payload sanitize करें।
6. **Admin authorization:** UI element hide करना authorization नहीं है। हर protected server route पर server-side token/permission verify करें।
7. **OIDC allow-list:** expected issuer/audience/repository/ref/workflow/event/expiry exact validate करें; broad trust न दें।
8. **WhatsApp parser:** ambiguous message से date, quantity, rate या stock invent न करें; uncertain fields review/clarification मांगें।
9. **Secrets:** .env, CI secrets, Firebase service account, WhatsApp tokens, OAuth secrets कभी source, test fixture या docs में real values के रूप में commit न करें।
10. **Cache safety:** Service Worker में authenticated data, /api responses, customer records, payments या Firebase data cache न करें।

## 8. Android WebView — code reading guide

`MainActivity.java` में आम तौर पर ये areas होते हैं:
- Activity lifecycle: `onCreate`, resume/pause/destroy।
- WebView setup: JavaScript, DOM storage, cookies, WebViewClient और WebChromeClient।
- Navigation: internal app URL बनाम external URL handling।
- Loading/error states: progress indicator और recoverable load errors।
- Native credential flow: CredentialManager request, Google ID token extraction और JavaScript bridge।
- Permission/file chooser: camera/media/file permission handling।
- Back button: WebView history और Activity finish logic।
Security: WebView JavaScript bridge को केवल trusted origin पर expose करें; SSL error को ignore करके proceed न करें; arbitrary external URL को privileged WebView context में न खोलें; tokens/logs को Logcat में print न करें।

## 9. Configuration files को field-by-field कैसे समझें

- `package.json`: `scripts` executable commands, `dependencies` runtime packages, `devDependencies` build/test-only packages, `engines` supported Node version, `overrides` transitive dependency pinning।
- `backend/package.json`: backend अलग Node package/module boundary है; `type: module` ES modules enable करता है।
- `firebase.json`: Firebase CLI project config, database rules/emulator/hosting wiring।
- `database.rules.json`: Realtime Database path-based read/write permission rules; JSON syntax strict।
- `backend/vercel.json`: server deployment runtime/routes configuration।
- `manifest.webmanifest`: PWA `name`, `short_name`, `start_url`, `display`, `theme_color`, `background_color`, `icons`।
- `version.json`: client version metadata; version increment/cache policy consumers के साथ align करें।
- `.circleci/config.yml`: jobs, steps, executor, workflow dependencies और filters।
- `.github/workflows/*.yml`: trigger events, permissions, concurrency, jobs, checkout, setup, commands, artifacts and secrets।
- `android/*.gradle`: plugin versions, repositories, SDK levels, module dependencies और build tasks।
- `AndroidManifest.xml`: package/app metadata, permissions, launcher Activity, exported state, intent filters।
JSON files में comments जोड़ने के बजाय इस section में field descriptions रखें।

## 10. Tests कैसे चलाएँ और उनका अर्थ

Root से सामान्य workflow:
```bash
npm ci
npm test
npm run check
```
Backend module tests:
```bash
cd backend
npm ci
npm test
npm run check
```
Firebase emulator tests project scripts/CI के अनुसार चलाएँ; emulator और test dependencies उपलब्ध होनी चाहिए।

Test categories:
- **Unit:** pure helper का input/output।
- **Integration:** API server, Firebase emulator या multiple modules का संयुक्त behavior।
- **Static/source regression:** HTML/CSS/JS source में expected contract/selector मौजूद है या नहीं।
- **Build:** Android/Node app compile/package।
- **Live acceptance:** deployed site, real Firebase, Google OAuth, WhatsApp provider, OTP और printer पर वास्तविक workflow।

एक category pass होने से बाकी categories pass नहीं मानी जातीं। खासकर static test pass होना browser animation या real device का प्रमाण नहीं है।

## 11. नया feature जोड़ने का standard process

1. Feature request को acceptance criteria में बदलें: user action, expected result, failure case, permission boundary।
2. Existing function, API route, CSS selector और tests repository search से खोजें।
3. Data model और source of truth तय करें; duplicate local/cloud copy न बनाएं।
4. Validation schema और server-side authorization पहले design करें।
5. Pure business rule को छोटे module में रखें जहाँ संभव हो; UI/HTTP concerns से अलग करें।
6. Unit test लिखें; API/Firebase integration के लिए integration test जोड़ें।
7. UI जोड़ें; stable IDs, labels, keyboard accessibility और mobile layout रखें।
8. Existing CSS override conflict हटाएँ; अनावश्यक !important/duplicate handlers न जोड़ें।
9. Offline queue/merge और retry behavior समझकर ही data mutation करें।
10. Tests, lint/check, dependency audit, security scans और build चलाएँ।
11. PR diff में केवल intended files हों; unrelated generated files न जोड़ें।
12. Required GitHub और CircleCI checks green होने पर review/merge करें।
13. Exact merge commit से production deployment verify करें।
14. Live smoke test करें और rollback path जानें।

## 12. हर file में comment लिखने के नियम

- JavaScript/CJS/TS: file header के लिए `/** ... */`; function के ऊपर purpose, parameters, return value, side effects और failure cases।
- CSS: section header `/* ... */`; बताएं selector scope, responsive/print behavior और conflicting rules।
- Java: class/method JavaDoc `/** ... */`; lifecycle, permissions, thread/bridge side effects।
- XML/SVG: `<!-- ... -->`; केवल XML declaration के बाद और root element के अंदर वैध स्थान पर।
- YAML: `# ...`; workflow trigger, permissions, job dependencies, secrets source।
- JSON/Web Manifest: comments नहीं; इस guide में keys explain करें।
- Tests: test file header में scope/setup; हर test title में behavior स्पष्ट; complex fixture/assertion के पास comment।
- SVG generated illustration: asset purpose, viewBox and use location document करें; visual paths के हर coordinate को लिखना उपयोगी नहीं और maintainability घटा सकता है।

**“हर line का अर्थ” कैसे दर्ज करें:** trivial syntax की हर line पर comment न लगाएँ। इससे code noisy और कठिन maintain होगा। इसके बजाय हर logical block, function, route, selector group और non-obvious expression का उद्देश्य, data flow, side effect और invariant explain करें। जहाँ कोई specific line business-critical है, उसी line के पास targeted comment लिखें। यह नए developer को वास्तविक समझ देता है, बिना code को comment wall बनाए।

## 13. Refactor और regression safety checklist

- [ ] Customer booking form और tracking fields बने रहें।
- [ ] Admin-only controls server-side protected हों।
- [ ] HTML IDs unique हों और inline handlers resolve हों।
- [ ] Customer/Admin CSS scope आपस में न टकराए।
- [ ] Mobile viewport पर horizontal overflow/overlap न हो।
- [ ] Cash default और conditional online/advance fields का contract बना रहे।
- [ ] Stock import/save/edit/delete तथा dispatch reservations consistent रहें।
- [ ] Missing rate/charge को invented default न मिले।
- [ ] Paid/advance/installment/due calculations UI और backend में consistent हों।
- [ ] Firebase offline queue, reconnect और conflict merge सुरक्षित हों।
- [ ] WhatsApp incoming/outgoing/status/outbox errors स्पष्ट handle हों।
- [ ] Print invoice/slip में correct data, stamp, page break और readable layout हो।
- [ ] Service worker केवल public app shell cache करे।
- [ ] Android WebView trusted origins, permissions, back navigation और credential flow ठीक हों।
- [ ] Unit, integration, emulator, CI, security और Android checks का परिणाम दर्ज हो।
- [ ] Production deployment और live smoke test अलग से verify हों।

## 14. Source of truth और documentation maintenance

- Deployed frontend: Vercel project की configured root के अनुसार `backend/public/index.html` तथा संबंधित static assets।
- Backend: `backend/src/` modules; API contract tests के साथ पढ़ें।
- Firebase security: `database.rules.json` और backend authorization दोनों।
- Android wrapper: `android/` source और Gradle configuration।
- CI: `.github/workflows/` और `.circleci/config.yml`।
- Test behavior: संबंधित test implementation; documentation test assertions का विकल्प नहीं।
- यदि file move/rename या function signature change हो तो इस guide की file map/function map उसी PR में update करें।

यह guide architecture और file-level navigation देती है। किसी function की exact line-by-line execution समझने के लिए उस function का पूरा implementation, उसके callers, test cases और संबंधित data schema साथ पढ़ें।
