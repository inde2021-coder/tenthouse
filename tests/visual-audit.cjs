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
    safety: 'Read-only UI audit. API, Firebase auth/database and payment endpoints are blocked; no booking or stock mutations are submitted.',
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

      // Never allow this visual runner to mutate a live backend or Firebase project.
      await page.route('**/api/**', route => route.abort('blockedbyclient'));
      await page.route('https://*.firebaseio.com/**', route => route.abort('blockedbyclient'));
      await page.route('https://*.firebasedatabase.app/**', route => route.abort('blockedbyclient'));
      await page.route('https://identitytoolkit.googleapis.com/**', route => route.abort('blockedbyclient'));
      await page.route('https://securetoken.googleapis.com/**', route => route.abort('blockedbyclient'));

      const response = await page.goto(baseURL, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForTimeout(1800);
      const metrics = await page.evaluate(() => {
        const visible = element => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        };
        const buttons = [...document.querySelectorAll('button,[role="button"]')].filter(visible);
        const fields = [...document.querySelectorAll('input,select,textarea')].filter(visible);
        const headings = [...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(visible);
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
          })).slice(0, 100)
        };
      });

      await page.screenshot({
        path: path.join(outputDir, viewport.name + '-full.png'),
        fullPage: true,
        animations: 'disabled'
      });
      await page.screenshot({
        path: path.join(outputDir, viewport.name + '-viewport.png'),
        fullPage: false,
        animations: 'disabled'
      });

      await page.emulateMedia({ media: 'print' });
      await page.screenshot({
        path: path.join(outputDir, viewport.name + '-print-media.png'),
        fullPage: true,
        animations: 'disabled'
      });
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
        ...metrics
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
    'Read-only screenshots and layout inspection. Backend, Firebase and payment API requests were blocked.',
    '',
    ...report.viewports.map(item =>
      `- **${item.name}** (${item.width}×${item.height}): HTTP ${item.httpStatus}; horizontal overflow: ${item.horizontalOverflow}; visible buttons: ${item.visibleButtons}; visible fields: ${item.visibleFields}`
    ),
    '',
    `- Browser page errors: ${report.pageErrors.length}`,
    `- Console errors: ${report.consoleErrors.length}`,
    `- Failed requests (includes intentionally blocked API calls): ${report.failedRequests.length}`
  ].join('\n');
  fs.writeFileSync(path.join(outputDir, 'SUMMARY.md'), summary + '\n');
  console.log(summary);
  if (report.pageErrors.length || report.viewports.some(item => item.horizontalOverflow)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
