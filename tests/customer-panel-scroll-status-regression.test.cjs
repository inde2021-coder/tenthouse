const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync('backend/public/index.html','utf8');
const start=html.lastIndexOf('<style id="rk-customer-panel-scroll-status-fix-2026-12-16">');
const css=html.slice(start,html.indexOf('</style>',start));
test('customer brand header no longer sticks over booking fields',()=>assert.match(css,/\.rk-customer-brand\{position:relative!important;top:auto!important/));
test('Devanagari shop title is not clipped',()=>assert.match(css,/\.rk-customer-brand-copy\{overflow:visible!important/));
test('one bottom sync dot supports green, blue and red states',()=>{
 assert.equal((html.match(/id="rkCustomerConnectionDot"/g)||[]).length,1);
 assert.match(css,/#customerFirstPortal#customerFirstPortal > #rkCustomerConnectionDot#rkCustomerConnectionDot\{[\s\S]*?position:absolute!important[\s\S]*?bottom:16px!important/);
 assert.ok(html.includes('rk-customer-sync-dot-root-anchor-v1')&&html.includes('root.appendChild(dot)'));
 assert.match(css,/\.is-syncing\{background:#2563eb!important/);
 assert.match(css,/\.is-offline\{background:#dc2626!important/);
});
