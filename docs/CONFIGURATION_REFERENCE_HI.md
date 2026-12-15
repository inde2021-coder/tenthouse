# Configuration Reference — हिंदी

JSON/Web Manifest files में comments लिखना valid नहीं है; इसलिए यह file उनकी key-by-key explanation देती है। Values बदलने से पहले deploy environment और consumer code verify करें।

## 1. Root `package.json`
- `name`: repository package identifier; npm scripts इसे run target नहीं बनाते।
- `version`: root project package version।
- `private: true`: npm publish accidental रोकता है।
- `scripts.api:install`: backend directory में dependencies install करता है।
- `scripts.api:dev`: backend watch mode start करता है।
- `scripts.api:start`: backend production start command।
- `scripts.api:check`: backend syntax checks चलाता है।
- `scripts.test`: test alias helper के माध्यम से root tests चलाता है।
- `scripts.test:firebase-emulator`: Realtime Database emulator integration suite चलाता है।

## 2. `backend/package.json`
- `name`, `version`, `private`, `description`: package metadata; publishable app नहीं।
- `type: module`: backend source में ES module import/export syntax enable करता है।
- `engines.node: 24.x`: supported Node runtime; local/CI/Vercel runtime compatible रखें।
- `scripts.start`: `src/server.js` production process start।
- `scripts.dev`: Node watch mode से local development।
- `scripts.check`: listed server/helper files का syntax validation।
- `scripts.test`: Node built-in test runner से backend tests।
- `dependencies.cors`: cross-origin policy middleware।
- `dotenv`: local environment file से env values load।
- `express`: HTTP server/router framework।
- `express-rate-limit`: abuse/rate limiting middleware।
- `helmet`: HTTP security headers।
- `zod`: request/data schema validation।
- `firebase-admin`: trusted server-side Firebase Auth/Realtime Database SDK।
- `overrides.uuid`: transitive uuid dependency version constraint।
- `overrides.jwks-rsa.jose`: jwks-rsa के transitive jose version को compatible/security reason से constrain करता है; हटाने से पहले dependency audit और auth tests करें।

## 3. `firebase.json`
- `database.rules`: Firebase CLI को `database.rules.json` security rules file बताता है।
- `emulators.database.host`: local emulator bind address।
- `emulators.database.port`: local Realtime Database emulator port।
- `emulators.ui.enabled`: emulator UI enable/disable।
- `emulators.singleProjectMode`: एक project context में emulator suite चलाना।
Production rules deploy करने के लिए Firebase CLI publish/deploy action आवश्यक है; Vercel web deployment Firebase rules publish नहीं करता।

## 4. `database.rules.json`
- Root `rules` security root object है।
- Root `.read: false`: default global read deny।
- Root `.write: false`: default global write deny।
- `tent_erp_data/.read`: केवल authenticated UID जिसे `erp_admins/{uid}` में strict boolean true grant है।
- `tent_erp_data/.write`: वही Admin grant condition writes पर लागू।
- `erp_admins/$uid/.read`: signed-in user केवल अपनी grant record पढ़ सकता है।
- `erp_admins/$uid/.write: false`: browser client सीधे Admin grant create/edit नहीं कर सकता।
Security note: rules inheritance/overrides को पूरा पढ़ें। Server-side Firebase Admin SDK rules bypass कर सकता है, इसलिए backend route पर अलग authentication/authorization अनिवार्य है। Rules change पर Firebase emulator tests चलाएँ और production rules deployment अलग verify करें।

## 5. `backend/vercel.json`
- `rewrites: []`: वर्तमान file कोई custom rewrite rule define नहीं करती। Vercel project/root config और server/static behavior के साथ इसे समझें; खाली array को arbitrary API route mapping न मानें।

## 6. `manifest.webmanifest` और `backend/public/manifest.webmanifest`
दोनों copies PWA install metadata रखती हैं:
- `name`: पूरा app display name।
- `short_name`: सीमित जगह (launcher) का छोटा नाम।
- `description`: PWA का purpose।
- `start_url`: install launch के समय खुलने वाला relative URL।
- `scope`: PWA navigation scope।
- `display: standalone`: browser chrome के बिना app-like display mode।
- `background_color`: splash/loading background।
- `theme_color`: browser/OS theme accent।
- `icons[]`: icon variants की list।
- `icons[].src`: relative icon path।
- `icons[].sizes`: declared icon dimensions; SVG के लिए `any`।
- `icons[].type`: MIME type।
- `icons[].purpose`: regular/maskable icon purpose।
Manifest copies और icon paths deploy root के अनुसार valid रहने चाहिए।

## 7. `version.json` और `public/version.json`
- `versionCode`: integer-style release sequence; update checker/Android consumer यदि use करे तो monotonically increase करें।
- `versionName`: human-readable release label।
- `apkUrl`: APK download location; placeholder URL को वास्तविक release URL न मानें।
- `releaseNotes`: release description।
दोनों copies के consumers खोजे बिना version metadata का shape/meaning न बदलें।

## 8. JSON configuration change checklist
- [ ] Strict JSON parser से file parse होती है; comments/trailing commas नहीं।
- [ ] हर key का consumer code और environment identified है।
- [ ] Secrets/credentials JSON में hardcode नहीं हैं।
- [ ] Firebase rules के लिए emulator positive और negative permission tests pass हैं।
- [ ] PWA manifest start_url/scope/icons deployed paths से match करते हैं।
- [ ] Root और backend copies जहाँ आवश्यक हों, parity में हैं।
- [ ] CI/build और deployed config अलग से verify हैं।
