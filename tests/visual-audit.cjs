'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const baseURL = process.env.VISUAL_AUDIT_URL || 'http://127.0.0.1:4173/index.html';
const outputDir = path.resolve('artifacts/visual-audit');
fs.mkdirSync(outputDir, { recursive: true });

(async () => {
  const browser = await chromium.launch({ headless: true });
  const report = {
    target: baseURL,
    generatedAt: new Date().toISOString(),
    safety: 'Read-only UI audit. API writes, Firebase auth/database and payment endpoints are blocked. Only the public stock catalog is mocked with synthetic test data.',
    viewports: [],
    pageErrors: [],
    consoleErrors: [],
    failedRequests: []
  };

  try {
    for (const viewport of [
      { name: 'mobile', width: 390, height: 844 },
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'desktop', width: 1440, height: 900 }
    ]) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: viewport.name === 'mobile' ? 2 : 1,
        isMobile: viewport.name === 'mobile',
        hasTouch: viewport.name === 'mobile'
      });
      const page = await context.newPage();

      page.on('pageerror', error => report.pageErrors.push({ viewport: viewport.name, message: error.message }));
      page.on('console', message => {
        if (message.type() === 'error') report.consoleErrors.push({ viewport: viewport.name, message: message.text() });
      });
      page.on('requestfailed', request => {
        report.failedRequests.push({
          viewport: viewport.name,
          url: request.url(),
          error: request.failure()?.errorText || 'request failed'
        });
      });
      page.on('dialog', dialog => dialog.dismiss());

      // Block all backend APIs first. The two read-only public endpoints below are mocked.
      await page.route('**/api/**', route => route.abort('blockedbyclient'));
      await page.route('https://*.firebaseio.com/**', route => route.abort('blockedbyclient'));
      await page.route('https://*.firebasedatabase.app/**', route => route.abort('blockedbyclient'));
      await page.route('https://identitytoolkit.googleapis.com/**', route => route.abort('blockedbyclient'));
      await page.route('https://securetoken.googleapis.com/**', route => route.abort('blockedbyclient'));
      await page.route('**/api/customer/stock', route => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [
          { name: 'Dinner Plate', nameEn: 'Dinner Plate', nameHi: 'डिनर प्लेट', qty: 250, singleRent: 2, setRent: 1 },
          { name: 'Steel Glass', nameEn: 'Steel Glass', nameHi: 'स्टील गिलास', qty: 300, singleRent: 1, setRent: 1 },
          { name: 'Serving Bowl', nameEn: 'Serving Bowl', nameHi: 'सर्विंग कटोरी', qty: 120, singleRent: 2, setRent: 1 }
        ] })
      }));
      await page.route('**/api/public/google-client-id', route => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ clientId: 'visual-audit.apps.googleusercontent.com' })
      }));
      await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: 'window.google={accounts:{id:{initialize:function(){},renderButton:function(el){el.textContent="Google login (visual mock)";},prompt:function(){}}}};'
      }));

      const response = await page.goto(baseURL, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForTimeout(1200);

      const inspect = async () => page.evaluate(() => {
        const visible = element => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        };
        const buttons = [...document.querySelectorAll('button,[role="button"]')].filter(visible);
        const fields = [...document.querySelectorAll('input,select,textarea')].filter(visible);
        const headings = [...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(visible);
        const scrollables = [...document.querySelectorAll('body *')].filter(element => {
          if (!visible(element)) return false;
          const style = getComputedStyle(element);
          return /(auto|scroll)/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 40;
        }).sort((a,b) => b.scrollHeight - a.scrollHeight).slice(0, 12);
        scrollables.forEach((element,index) => element.setAttribute('data-visual-audit-scroll',String(index)));
        return {
          title: document.title,
          documentWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
          horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
          bodyHeight: document.body.scrollHeight,
          visibleButtons: buttons.length,
          visibleFields: fields.length,
          visibleHeadings: headings.map(node => (node.innerText || node.textContent || '').trim()).filter(Boolean).slice(0, 40),
          visibleButtonLabels: buttons.map(node => (node.innerText || node.getAttribute('aria-label') || '').trim()).filter(Boolean).slice(0, 80),
          visibleFieldLabels: fields.map(node => ({
            tag: node.tagName.toLowerCase(),
            type: node.type || '',
            id: node.id || '',
            name: node.name || '',
            placeholder: node.placeholder || ''
          })).slice(0, 100),
          scrollContainers: scrollables.map((element,index) => ({
            index,
            id: element.id || '',
            className: typeof element.className === 'string' ? element.className.slice(0,180) : '',
            tag: element.tagName.toLowerCase(),
            scrollHeight: element.scrollHeight,
            clientHeight: element.clientHeight,
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth
          }))
        };
      });

      const initialMetrics = await inspect();
      await page.screenshot({ path: path.join(outputDir, viewport.name + '-full.png'), fullPage: true, animations: 'disabled' });
      await page.screenshot({ path: path.join(outputDir, viewport.name + '-viewport.png'), fullPage: false, animations: 'disabled' });

      // Capture the interior of nested scrolling panels; a full-page screenshot cannot expand these.
      for (const container of initialMetrics.scrollContainers) {
        const locator = page.locator('[data-visual-audit-scroll="' + container.index + '"]');
        if (await locator.count()) {
          await locator.evaluate(element => { element.scrollTop = 0; });
          await locator.scrollIntoViewIfNeeded();
          await page.screenshot({
            path: path.join(outputDir, viewport.name + '-scroll-' + container.index + '-top.png'),
            fullPage: false,
            animations: 'disabled'
          });
          await locator.evaluate(element => { element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight); });
          await page.screenshot({
            path: path.join(outputDir, viewport.name + '-scroll-' + container.index + '-bottom.png'),
            fullPage: false,
            animations: 'disabled'
          });
        }
      }

      // The customer search and booking return controls are safe navigation-only actions.
      let searchCaptured = false;
      let bookingSearchLayout = null;
      const searchButton = page.getByRole('button', { name: /पुरानी बुकिंग खोज/ }).first();
      if (await searchButton.count() && await searchButton.isVisible()) {
        await searchButton.click({ timeout: 5000 });
        await page.waitForTimeout(250);
        bookingSearchLayout = await page.evaluate(() => {
          const selectors = [
            '#customerFirstPortal',
            '#customerFirstPortal .customer-scroll-wrap',
            '#customerFirstPortal .rk-customer-shell',
            '#customerFirstPortal .rk-booking-tracker',
            '#customerFirstPortal .rk-developer-footer',
            '#customerFirstPortal .rk-hero-marquee',
            '#customerFirstPortal #rkTrackBookingId',
            '#customerFirstPortal #rkTrackMobile'
          ];
          return Object.fromEntries(selectors.map(selector => {
            const element = document.querySelector(selector);
            if (!element) return [selector, null];
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return [selector, {
              top: Math.round(rect.top), bottom: Math.round(rect.bottom),
              height: Math.round(rect.height), width: Math.round(rect.width),
              minHeight: style.minHeight, heightRule: style.height,
              display: style.display, position: style.position,
              marginTop: style.marginTop, marginBottom: style.marginBottom,
              paddingTop: style.paddingTop, paddingBottom: style.paddingBottom,
              scrollHeight: element.scrollHeight, clientHeight: element.clientHeight,
              color: style.color, backgroundColor: style.backgroundColor,
              placeholderColor: element.matches('input') ? getComputedStyle(element, '::placeholder').color : null
            }];
          }));
        });
        await page.screenshot({ path: path.join(outputDir, viewport.name + '-booking-search.png'), fullPage: true, animations: 'disabled' });
        searchCaptured = true;
        const backButton = page.getByRole('button', { name: /नई बुकिंग पर वापस जाएँ|बुकिंग करें/ }).first();
        if (await backButton.count() && await backButton.isVisible()) {
          await backButton.click({ timeout: 5000 });
          await page.waitForTimeout(200);
        }
      }

      await page.emulateMedia({ media: 'print' });
      await page.screenshot({ path: path.join(outputDir, viewport.name + '-print-media.png'), fullPage: true, animations: 'disabled' });
      if (viewport.name === 'desktop') {
        await page.pdf({
          path: path.join(outputDir, 'desktop-print-preview.pdf'),
          format: 'A4',
          printBackground: true,
          preferCSSPageSize: true
        });
      }

      report.viewports.push({
        ...viewport,
        httpStatus: response?.status() ?? null,
        ...initialMetrics,
        bookingSearchCaptured: searchCaptured,
        bookingSearchLayout
      });
      await context.close();
    }
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(outputDir, 'report.json'), JSON.stringify(report, null, 2));
  const summary = [
    '# Tenthouse visual audit',
    '',
    'Read-only UI audit. Writes/auth/payment endpoints were blocked; customer stock and Google client ID were synthetic visual mocks.',
    '',
    ...report.viewports.map(item =>
      `- **${item.name}** (${item.width}×${item.height}): HTTP ${item.httpStatus}; horizontal overflow: ${item.horizontalOverflow}; visible buttons: ${item.visibleButtons}; visible fields: ${item.visibleFields}; nested scroll containers: ${(item.scrollContainers || []).length}; booking search captured: ${item.bookingSearchCaptured}`
    ),
    '',
    `- Browser page errors: ${report.pageErrors.length}`,
    `- Console errors: ${report.consoleErrors.length}`,
    `- Failed requests: ${report.failedRequests.length}`
  ].join('\n');
  fs.writeFileSync(path.join(outputDir, 'SUMMARY.md'), summary + '\n');
  console.log(summary);
  const trackFailures = report.viewports.filter(item => item.name).filter(item => {
    const layout = item.bookingSearchLayout || {};
    const footer = layout['#customerFirstPortal .rk-developer-footer'];
    const marquee = layout['#customerFirstPortal .rk-hero-marquee'];
    const placeholder = layout['#customerFirstPortal #rkTrackBookingId']?.placeholderColor;
    return (footer && footer.display !== 'none') || (marquee && marquee.display !== 'none') || (placeholder && /white/i.test(placeholder));
  });
  if (report.pageErrors.length || report.viewports.some(item => item.name && item.horizontalOverflow) || trackFailures.length) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
