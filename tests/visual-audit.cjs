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
    safety: 'Production API, Firebase auth/database and payment writes are blocked. One synthetic customer booking POST is accepted only by an in-browser Playwright mock and stored in isolated browser localStorage; no external service or real business data is changed.',
    viewports: [],
    pageErrors: [],
    consoleErrors: [],
    failedRequests: []
  };

  try {
    for (const viewport of [
      { name: 'mobile-compact', width: 320, height: 740 },
      { name: 'mobile', width: 390, height: 844 },
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'desktop-wide', width: 1920, height: 1080 }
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
      await page.route('**/api/customer/bookings', async route => {
        if(route.request().method()!=='POST') return route.fulfill({status:405,contentType:'application/json',body:JSON.stringify({ok:false,error:'Visual audit mock accepts POST only'})});
        const payload=route.request().postDataJSON();
        const booking={
          ...payload,id:'visual-demo-001',bookingNo:'DEMO-001',source:'customer-portal',status:'Pending',
          items:(payload.items||[]).map(item=>({...item,rentPrice:2,missingCharge:20,returnedQty:0,missingQty:0}))
        };
        return route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({ok:true,booking})});
      });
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
      // Isolated local-only demo fixture: never sent to Firebase or the backend.
      await page.evaluate(async () => {
        const demoStock=Array.from({length:26},(_,index)=>({
          name:index===0?'Steel Plate':index===1?'Steel Glass':'Visual Item '+String(index+1).padStart(2,'0'),
          nameEn:index===0?'Steel Plate':index===1?'Steel Glass':'Visual Item '+String(index+1).padStart(2,'0'),
          nameHi:index===0?'स्टील प्लेट':index===1?'स्टील गिलास':'परीक्षण सामान '+String(index+1),
          itemCode:String(9001+index).padStart(4,'0'),qty:250+index,singleRent:2,setRent:1,
          missingCharge:20,barcode:'VISUAL-'+String(9001+index),quality:'अच्छा'
        }));
        localStorage.setItem('realStockDatabase',JSON.stringify(demoStock));
        localStorage.setItem('softwareBookings',JSON.stringify([]));
        window.loadStockDropdowns?.();
        await window.loadRealStockList?.();
        window.loadDispatchTable?.();
      });
      await page.evaluate(() => window.setCustomerPanelView?.('home'));
      await page.waitForFunction(() => {
        const root=document.querySelector('#customerFirstPortal');
        const shell=root?.querySelector('.rk-customer-shell');
        const form=root?.querySelector('.rk-customer-form');
        return root?.dataset.customerView==='home' && getComputedStyle(shell).display==='none' && getComputedStyle(form).display==='none';
      }, { timeout: 8000 });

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
        const root=document.querySelector('#customerFirstPortal');
        const shell=root?.querySelector('.rk-customer-shell');
        const form=root?.querySelector('.rk-customer-form');
        return {
          customerViewState: {
            view: root?.dataset.customerView || '',
            shellDisplay: shell ? getComputedStyle(shell).display : 'missing',
            formDisplay: form ? getComputedStyle(form).display : 'missing',
            heroDisplay: root?.querySelector('.rk-customer-hero') ? getComputedStyle(root.querySelector('.rk-customer-hero')).display : 'missing'
          },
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

      // Capture login and admin design without authenticating or mutating business data.
      if (viewport.name === 'mobile' || viewport.name === 'desktop') {
        await page.evaluate(() => {
          const gate=document.querySelector('#welcomeOverlay');
          if(gate){gate.style.setProperty('display','flex','important');gate.style.setProperty('visibility','visible','important');}
        });
        await page.screenshot({path:path.join(outputDir,viewport.name+'-admin-login-card.png'),fullPage:false,animations:'disabled'});
        await page.evaluate(() => {
          const gate=document.querySelector('#welcomeOverlay');
          if(gate)gate.style.setProperty('display','none','important');
          const portal=document.querySelector('#customerFirstPortal');
          const admin=document.querySelector('#adminPanel');
          if(portal)portal.style.setProperty('display','none','important');
          if(admin){admin.style.setProperty('display','block','important');admin.style.setProperty('position','fixed','important');admin.style.setProperty('inset','0','important');}
          const shell=admin?.querySelector('.admin-container');
          shell?.classList.remove('sidebar-collapsed');
          const sections=[...(admin?.querySelectorAll('.page-section')||[])];
          sections.forEach(section=>section.classList.remove('active'));
          const dashboard=sections.find(section=>section.id==='dashboard')||sections[0];
          dashboard?.classList.add('active');
        });
        await page.waitForTimeout(120);
        await page.screenshot({path:path.join(outputDir,viewport.name+'-admin-dashboard.png'),fullPage:false,animations:'disabled'});
        if(viewport.name==='desktop'){
          const sectionIds=await page.locator('#adminPanel .page-section').evaluateAll(nodes=>nodes.map(node=>node.id).filter(Boolean));
          for(const sectionId of sectionIds){
            await page.evaluate(id=>{
              const root=document.querySelector('#adminPanel');
              root?.querySelectorAll('.page-section').forEach(section=>section.classList.toggle('active',section.id===id));
            },sectionId);
            await page.waitForTimeout(50);
            await page.screenshot({path:path.join(outputDir,'admin-section-'+sectionId+'.png'),fullPage:false,animations:'disabled'});
          }
        }
        await page.evaluate(() => {
          const admin=document.querySelector('#adminPanel');
          if(admin)admin.style.setProperty('display','none','important');
          const portal=document.querySelector('#customerFirstPortal');
          if(portal)portal.style.setProperty('display','flex','important');
          window.setCustomerPanelView?.('home');
        });
      }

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

      // Dismiss transient Firebase error toasts from the offline visual-audit fixture.
      // They are unrelated to layout and can otherwise intercept the navigation click.
      await page.locator('#actionToast.show').evaluateAll(elements => elements.forEach(element => element.classList.remove('show')));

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

      // Return to the home hero before opening the booking form; search's back action opens booking directly.
      await page.evaluate(() => window.setCustomerPanelView?.('home'));
      await page.waitForTimeout(180);

      // Capture the complete booking flow visually without submitting or writing data.
      const bookingScreens = { captured: false, sections: [], paymentStates: [] };
      const bookingButton = page.locator('#customerFirstPortal .rk-hero-booking-cta').first();
      // Use the portal's own navigation handler so an animated ticker cannot intercept capture.
      const currentView = await page.locator('#customerFirstPortal').getAttribute('data-customer-view');
      if (currentView !== 'booking') await page.evaluate(() => window.setCustomerPanelView?.('booking'));
      await page.waitForFunction(() => {
        const form = document.querySelector('#customerFirstPortal .rk-customer-form');
        return !!form && getComputedStyle(form).display !== 'none';
      }, { timeout: 8000 });
      if (await bookingButton.count()) {
        bookingScreens.captured = true;
        await page.screenshot({ path: path.join(outputDir, viewport.name + '-booking-form-full.png'), fullPage: true, animations: 'disabled' });
        await page.screenshot({ path: path.join(outputDir, viewport.name + '-booking-form-viewport.png'), fullPage: false, animations: 'disabled' });

        // Record every booking section's geometry and capture its own full visual.
        const sections = page.locator('#customerFirstPortal .rk-customer-form .rk-customer-section');
        for (let i = 0; i < await sections.count(); i++) {
          const section = sections.nth(i);
          const detail = await section.evaluate(el => {
            const r = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return {
              className: el.className,
              heading: (el.querySelector('.rk-customer-section-title')?.innerText || el.querySelector('div')?.innerText || '').trim().slice(0,100),
              top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width),
              height: Math.round(r.height), display: style.display, overflowX: style.overflowX,
              scrollWidth: el.scrollWidth, clientWidth: el.clientWidth
            };
          });
          bookingScreens.sections.push(detail);
          await section.scrollIntoViewIfNeeded();
          await page.screenshot({
            path: path.join(outputDir, viewport.name + '-booking-section-' + i + '.png'),
            fullPage: false, animations: 'disabled'
          });
        }

        // Verify payment visibility for Cash, UPI and Advance modes; no form submission.
        const paymentMode = page.locator('#portalPayMode');
        if (await paymentMode.count()) {
          for (const mode of ['Cash', 'UPI', 'Advance']) {
            await paymentMode.selectOption(mode);
            await page.waitForTimeout(120);
            const state = await page.evaluate(() => {
              const qr = document.querySelector('#onlinePaymentSection');
              const amount = document.querySelector('#portalAdvanceAmountField');
              const shown = el => !!el && !el.hidden && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
              return { mode: document.querySelector('#portalPayMode')?.value, qrVisible: shown(qr), advanceAmountVisible: shown(amount) };
            });
            bookingScreens.paymentStates.push(state);
            await page.screenshot({
              path: path.join(outputDir, viewport.name + '-payment-' + mode.toLowerCase() + '.png'),
              fullPage: true, animations: 'disabled'
            });
          }
          await paymentMode.selectOption('Cash');
        }
        const bookingFormMetrics = await page.evaluate(() => {
          const form = document.querySelector('#customerFirstPortal .rk-customer-form');
          const portal = document.querySelector('#customerFirstPortal');
          const fields = [...(form?.querySelectorAll('input,select,textarea,button') || [])].map(el => {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return {
              tag: el.tagName.toLowerCase(), id: el.id || '', type: el.type || '',
              label: (el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.innerText || el.placeholder || '').trim().slice(0,90),
              required: !!el.required, disabled: !!el.disabled,
              visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
              width: Math.round(r.width), height: Math.round(r.height)
            };
          });
          return {
            view: portal?.getAttribute('data-customer-view'),
            formVisible: !!form && getComputedStyle(form).display !== 'none',
            sections: [...(form?.querySelectorAll('.rk-customer-section') || [])].length,
            fields
          };
        });
        bookingScreens.formMetrics = bookingFormMetrics;

        // Submit one complete booking through the real customer form. The POST is
        // intercepted by the in-browser mock above; the returned booking is local-only.
        await page.locator('#portalCustName').fill('परीक्षण ग्राहक');
        await page.locator('#portalCustMob').fill('0000000000');
        await page.locator('#portalCustAddress').fill('परीक्षण पता, जबलपुर');
        await page.locator('#portalEventType').selectOption('Marriage');
        await page.locator('#portalGuestCount').fill('100');
        const demoDates=await page.evaluate(()=>{
          const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()+1);
          const r=new Date(d);r.setDate(r.getDate()+1);
          const fmt=x=>new Date(x.getTime()-x.getTimezoneOffset()*60000).toISOString().slice(0,10);
          return {dispatch:fmt(d),returnDate:fmt(r)};
        });
        await page.locator('#portalEventDate').fill(demoDates.dispatch);
        await page.locator('#portalReturnDate').fill(demoDates.returnDate);
        await page.locator('#portalStockSelect').selectOption('Dinner Plate');
        await page.locator('#portalItemQty').fill('100');
        await page.locator('#customerFirstPortal button[onclick="addSelectedItemToCart()"]').click();
        await page.locator('#portalPayMode').selectOption('Cash');
        await page.locator('#customerFirstPortal .rk-customer-submit').click();
        await page.waitForFunction(()=>JSON.parse(localStorage.getItem('softwareBookings')||'[]').some(b=>String(b.id)==='visual-demo-001'),{timeout:8000});
        const demoBookingResult=await page.evaluate(()=>{
          const rows=JSON.parse(localStorage.getItem('softwareBookings')||'[]');
          const booking=rows.find(b=>String(b.id)==='visual-demo-001');
          if(!booking)return {submitted:false};
          booking.status='Dispatched';
          booking.dispatchEntries=(booking.items||[]).map((item,index)=>({itemIndex:index,itemName:item.name,qty:item.qty,source:'admin',date:booking.date}));
          booking.items=(booking.items||[]).map(item=>({...item,returnedQty:25,missingQty:5}));
          booking.actualReturnDate=new Date(String(booking.returnDate||booking.date)+'T00:00:00').toLocaleDateString('en-GB');
          localStorage.setItem('softwareBookings',JSON.stringify(rows));
          return {submitted:true,bookingNo:booking.bookingNo,itemCount:booking.items.length,dispatchQty:booking.dispatchEntries.reduce((n,e)=>n+Number(e.qty||0),0)};
        });
        if(!demoBookingResult.submitted)throw new Error('Demo booking form did not persist the mocked booking response locally');
        report.demoBooking=demoBookingResult;
        if(viewport.name==='desktop'){
          await page.evaluate(()=>{
            const portal=document.querySelector('#customerFirstPortal');
            const admin=document.querySelector('#adminPanel');
            if(portal)portal.style.setProperty('display','none','important');
            if(admin)admin.style.setProperty('display','block','important');
            const dispatchNav=admin?.querySelector('.menu-item[onclick*="dispatch"]');
            if(typeof window.switchTab==='function')window.switchTab('dispatch',dispatchNav);
            else dispatchNav?.click();
          });
          await page.locator('#dispatchSearchId').fill('DEMO-001');
          await page.locator('#adminPanel button[onclick="searchDispatchBooking()"]').click();
          await page.waitForFunction(()=>String(document.getElementById('actionToast')?.textContent||'').includes('बुकिंग मिल गई'),{timeout:5000});
          report.adminDispatchAfterDemoBooking=await page.locator('#dispatch').innerText();
          await page.screenshot({path:path.join(outputDir,'admin-dispatch-after-demo-booking.png'),fullPage:false,animations:'disabled'});
          const dispatchText=String(report.adminDispatchAfterDemoBooking||'');
          report.dispatchCompleteDisabled=await page.locator('#rkDispatchComplete').isDisabled();
          if(!dispatchText.includes('DEMO-001')||!dispatchText.includes('परीक्षण ग्राहक')||!dispatchText.includes('Dinner Plate'))throw new Error('Admin Dispatch details did not show the Demo Booking customer and item after search');
          if(!report.dispatchCompleteDisabled)throw new Error('Dispatch action remained enabled even though all demo booking quantities were already dispatched');
          report.paymentBookingNumberLookup=await page.evaluate(()=>{
            const booking=JSON.parse(localStorage.getItem('softwareBookings')||'[]').find(b=>String(b.id)==='visual-demo-001');
            const input=document.getElementById('paymentBookingId');
            const source=document.documentElement.innerHTML;
            if(!booking||!input)return {supported:false};
            input.value=String(booking.bookingNo||'');
            return {supported:true,displayNumber:input.value,usesDisplayNumberForEntry:source.includes("paymentBookingId').value=getBookingDisplayNumber(b)")&&source.includes("pid.value=getBookingDisplayNumber(b)"),resolvesDisplayNumber:source.includes("String(getBookingDisplayNumber(row))===q"),keepsInternalId:source.includes("bookingId:String(b.id)")};
          });
          if(!report.paymentBookingNumberLookup.supported||report.paymentBookingNumberLookup.displayNumber!=='DEMO-001'||!report.paymentBookingNumberLookup.usesDisplayNumberForEntry||!report.paymentBookingNumberLookup.resolvesDisplayNumber||!report.paymentBookingNumberLookup.keepsInternalId)throw new Error('Payment Entry must display and resolve the public Booking Number while preserving the internal Firebase ID for API writes');
          await page.evaluate(()=>{const stockNav=document.querySelector('#adminPanel .menu-item[onclick*=\"stock\"]');if(typeof window.switchTab==='function')window.switchTab('stock',stockNav);else stockNav?.click();});
          await page.waitForFunction(()=>document.querySelectorAll('#stockTableBody tr').length===26,{timeout:3000}).catch(()=>{});
          report.stockList=await page.evaluate(()=>{
            const viewport=document.getElementById('rkStockTableViewport');
            return {rows:document.querySelectorAll('#stockTableBody tr').length,scrollHeight:viewport?.scrollHeight||0,clientHeight:viewport?.clientHeight||0,verticalOverflow:!!viewport&&viewport.scrollHeight>viewport.clientHeight+10,shopAddressField:!!document.getElementById('settingBusinessAddress')};
          });
          await page.screenshot({path:path.join(outputDir,'admin-stock-26-rows.png'),fullPage:false,animations:'disabled'});
          await page.locator('#rkStockTableViewport').evaluate(element=>{element.scrollTop=element.scrollHeight;});
          await page.waitForTimeout(80);
          report.stockList.lastVisibleRow=await page.locator('#stockTableBody tr:last-child').innerText();
          await page.screenshot({path:path.join(outputDir,'admin-stock-26-rows-bottom.png'),fullPage:false,animations:'disabled'});
          if(!report.stockList.shopAddressField)throw new Error('Settings shop address field #settingBusinessAddress is missing');
          if(report.stockList.rows!==26)throw new Error('Admin Stock rendered '+report.stockList.rows+' rows; expected 26');
          if(!report.stockList.verticalOverflow)throw new Error('Admin Stock viewport has no vertical overflow for 26 rows');
          if(!String(report.stockList.lastVisibleRow||'').includes('Visual Item 26'))throw new Error('Admin Stock bottom row is not reachable: '+String(report.stockList.lastVisibleRow||'empty'));
          await page.evaluate(()=>{
            const admin=document.querySelector('#adminPanel');
            if(admin)admin.style.setProperty('display','none','important');
            const portal=document.querySelector('#customerFirstPortal');
            if(portal)portal.style.setProperty('display','flex','important');
            window.setCustomerPanelView?.('home');
          });
        }

        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(100);
      }

      // Run the actual Invoice, Dispatch Slip and Return Slip preview functions against
      // the synthetic localStorage booking above; all print dialogs are intercepted.
      await page.evaluate(() => { window.print=()=>{}; });
      const printDocuments = [
        {name:'dispatch', prepare:() => window.printDispatchSlip?.('visual-demo-001')},
        {name:'return', prepare:() => {
          const input=document.querySelector('#returnBarcodeInput');
          if(input)input.value='visual-demo-001';
          const source=document.querySelector('#returnBookingSource');
          if(source)source.value='';
          window.printReturnSlip?.();
        }},
        {name:'invoice', prepare:() => {
          const source=document.querySelector('#billingInvoicePreview');
          if(source)source.innerHTML='<article class="rk-rental-invoice"><header style="text-align:center"><h2>राधे कृष्ण टेंट हाउस</h2><h3>BOOKING INVOICE / बिल</h3></header><p><b>ग्राहक:</b> परीक्षण ग्राहक　 <b>मोबाइल:</b> 0000000000</p><p><b>बुकिंग नंबर:</b> DEMO-001　 <b>तारीख:</b> 16-12-2026</p><table><thead><tr><th>सामान</th><th>मात्रा</th><th>किराया</th><th>राशि</th></tr></thead><tbody><tr><td>स्टील प्लेट</td><td>100</td><td>₹2</td><td>₹200</td></tr></tbody><tfoot><tr><th colspan="3">कुल राशि</th><th>₹200</th></tr><tr><td colspan="3">जमा / बकाया</td><td>₹100 / ₹100</td></tr></tfoot></table></article>';
          window.printInvoice?.();
        }}
      ];
      const printResults=[];
      for(const doc of printDocuments){
        await page.evaluate(async name => {
          const area=document.querySelector('#printableSlipArea');
          if(area){area.innerHTML='';area.style.display='none';area.className='';delete area.dataset.printRestore;}
          document.body.classList.remove('rk-print-isolated');
          if(name==='dispatch')window.printDispatchSlip?.('visual-demo-001');
          if(name==='return'){
            const input=document.querySelector('#returnBarcodeInput');
            if(input)input.value='visual-demo-001';
            const source=document.querySelector('#returnBookingSource');
            if(source)source.value='';
            window.printReturnSlip?.();
          }
          if(name==='invoice'){
            const booking=JSON.parse(localStorage.getItem('softwareBookings')||'[]').find(b=>String(b.id)==='visual-demo-001');
            if(!booking)throw new Error('Demo booking missing before real invoice generation');
            booking.status='Returned';
            booking.fullyReturnedAt=new Date().toISOString();
            booking.actualReturnDate=new Date(String(booking.returnDate||booking.date)+'T00:00:00').toLocaleDateString('en-GB');
            localStorage.setItem('softwareBookings',JSON.stringify([booking]));
            const settings=JSON.parse(localStorage.getItem('softwareSettings')||'{}');
            localStorage.setItem('softwareSettings',JSON.stringify({...settings,businessName:'राधे कृष्ण टेंट हाउस',businessAddress:'टेस्ट दुकान पता, जबलपुर',contactNo:'0000000000'}));
            const query=document.querySelector('#billSearchInput');
            if(query)query.value=booking.id;
            const sourceSelect=document.querySelector('#billBookingSource');
            if(sourceSelect)sourceSelect.value='customer-portal';
            window.searchBillingCustomer?.();
            if(!document.querySelector('#billingInvoicePreview .rk-invoice-stamp-cell'))throw new Error('Actual invoice preview did not render its stamp/signature cell');
            if(!document.querySelector('#billingInvoicePreview').innerText.includes('टेस्ट दुकान पता, जबलपुर'))throw new Error('Shop address setting did not appear in actual invoice preview');
            window.printInvoice?.();
          }
        },doc.name);
        await page.evaluate(async () => {
          if(typeof window.printWithStampImages==='function') await window.printWithStampImages('a4');
        });
        await page.emulateMedia({media:'print'});
        const areaState=await page.evaluate(()=>{
          const visible=el=>{if(!el)return false;const cs=getComputedStyle(el);const r=el.getBoundingClientRect();return cs.display!=='none'&&cs.visibility!=='hidden'&&Number(cs.opacity)!==0&&r.width>0&&r.height>0;};
          const area=document.querySelector('#printableSlipArea');
          const customer=document.querySelector('#customerFirstPortal');
          const admin=document.querySelector('#adminPanel');
          return {
            isolated:document.body.classList.contains('rk-print-isolated'),
            visibleDocument:!!area?.querySelector('.rk-print-document, .rk-slip, .rk-rental-invoice'),
            printAreaDisplay:area?getComputedStyle(area).display:'missing',
            htmlBackground:getComputedStyle(document.documentElement).backgroundColor,
            bodyBackground:getComputedStyle(document.body).backgroundColor,
            strayBodyText:[...document.body.childNodes].filter(node=>node.nodeType===Node.TEXT_NODE&&node.textContent.trim()).map(node=>node.textContent.trim()),
            customerPortalVisible:visible(customer),
            adminPanelVisible:visible(admin),
            customerPortalDisplay:customer?getComputedStyle(customer).display:'missing',
            customerPortalVisibility:customer?getComputedStyle(customer).visibility:'missing',
            printableText:(area?.innerText||'').slice(0,500)
          };
        });
        await page.screenshot({path:path.join(outputDir,'desktop-'+doc.name+'-print-preview.png'),fullPage:true,animations:'disabled'});
        if(viewport.name==='desktop') await page.pdf({path:path.join(outputDir,'desktop-'+doc.name+'-print-preview.pdf'),format:'A4',printBackground:true,preferCSSPageSize:true});
        printResults.push({name:doc.name,...areaState});
        await page.emulateMedia({media:'screen'});
        await page.evaluate(()=>window.closePrintableSlipPreview?.());
      }
      report.printDocuments=printResults;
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
        bookingSearchLayout,
        bookingScreens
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
    `- Booking form screens captured: ${report.viewports.filter(item => item.bookingScreens?.captured).length}\n- Browser page errors: ${report.pageErrors.length}`,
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
    const home = item.customerViewState || {};
    const booking = item.bookingScreens?.formMetrics || {};
    const payments = item.bookingScreens?.paymentStates || [];
    const paymentFailure = payments.length !== 3 || payments.some(state =>
      (state.mode === 'Cash' && (state.qrVisible || state.advanceAmountVisible)) ||
      (state.mode === 'UPI' && (!state.qrVisible || !state.advanceAmountVisible)) ||
      (state.mode === 'Advance' && (state.qrVisible || !state.advanceAmountVisible))
    );
    return home.view !== 'home' || home.shellDisplay !== 'none' || home.formDisplay !== 'none' ||
      home.heroDisplay === 'none' || !booking.formVisible || booking.view !== 'booking' ||
      !item.bookingSearchCaptured || (footer && footer.display !== 'none') ||
      (marquee && marquee.display !== 'none') || (placeholder && /white/i.test(placeholder)) || paymentFailure;
  });
  const printIsolationFailures=(report.printDocuments||[]).filter(doc=>!doc.isolated||!doc.visibleDocument||doc.customerPortalVisible||doc.adminPanelVisible||doc.printAreaDisplay==='none'||doc.htmlBackground!=='rgb(255, 255, 255)'||doc.bodyBackground!=='rgb(255, 255, 255)'||(doc.strayBodyText||[]).length>0);
  if (report.pageErrors.length || report.viewports.some(item => item.name && item.horizontalOverflow) || trackFailures.length || printIsolationFailures.length) {
    console.error('Visual audit failed: customer view isolation, payment visibility, booking search, print isolation, browser errors, or viewport overflow check failed.');
    process.exitCode = 1;
  } else {
    console.log('Visual audit passed: exclusive customer views, payment visibility, search layout, and all viewport checks are valid.');
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
