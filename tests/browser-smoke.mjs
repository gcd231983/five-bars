// Browser acceptance checks for the Five Bars static site.
// Run using: npm install --no-save playwright@1.56.1
//            (Requires Google Chrome installed locally or on the CI runner.)
//            node tests/browser-smoke.mjs
import {strict as assert} from 'node:assert';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {extname,resolve,dirname,join,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {TELLO_NOV9_PROMO} from './helpers/tello-promo-fixture.mjs';
import {fixtureResponse,fixtureBrowser,fixtureData,FIXTURE_NOW} from './helpers/fixture-site.mjs';

const site=process.env.FIVE_BARS_SITE_DIR?resolve(process.env.FIVE_BARS_SITE_DIR):
  resolve(dirname(fileURLToPath(import.meta.url)),'../site');
// Data comes from the frozen catalog fixture (see tests/helpers/fixture-site.mjs).
const researchAudit=fixtureData('research-audit.json');
const auditSummary=researchAudit.summary;
const mime={'.html':'text/html; charset=utf-8','.json':'application/json; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.xml':'application/xml; charset=utf-8','.txt':'text/plain; charset=utf-8'};
const server=createServer(async (req,res)=>{
  try {
    const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    const absolute=resolve(site,'.'+pathname+(pathname==='/'?'index.html':''));
    if(absolute!==site && !absolute.startsWith(site+sep))throw Error('Invalid path');
    const fixture=await fixtureResponse(pathname,site);
    if(fixture){
      res.writeHead(200,{'content-type':fixture.type,'cache-control':'no-store'});
      return res.end(fixture.body);
    }
    const data=await readFile(absolute);
    res.writeHead(200,{'content-type':mime[extname(absolute)]||'application/octet-stream','cache-control':'no-store'});
    res.end(data);
  } catch {
    res.writeHead(404,{'content-type':'text/plain'});
    res.end('Not found');
  }
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const base='http://127.0.0.1:'+server.address().port+'/';
const browser=fixtureBrowser(await chromium.launch({headless:true,channel:'chrome',args:['--no-sandbox']}));
const output=resolve(dirname(fileURLToPath(import.meta.url)),'../browser-artifacts');
await mkdir(output,{recursive:true});
let errors=[];
async function openSection(page,section){
  const tab=page.locator('#t-'+section);
  if(await tab.isVisible())return tab.click();
  const menu=page.locator('#fb-tabs-more');
  assert.equal(await menu.isVisible(),true,'Mobile tools menu must be available for '+section);
  await menu.locator('summary').click();
  await menu.locator('[data-more-tab="'+section+'"]').click();
  assert.equal(await page.locator('#p-'+section).isVisible(),true);
}
try {
  for (const [view,viewport] of Object.entries({
    mobile:{width:390,height:844},desktop:{width:1280,height:840}
  })) {
    const context=await browser.newContext({viewport,locale:'en-US'});
    const assetVersions=new Set();
    const observeResponse=response=>{
      if(response.url().startsWith(base)&&response.status()>=400)errors.push(view+': HTTP '+response.status()+' '+response.url());
      if(process.env.FIVE_BARS_SITE_DIR&&response.url().startsWith(base)){
        const url=new URL(response.url());
        if(/\.(?:m?js|css)$/.test(url.pathname)){
          const version=url.searchParams.get('v');
          if(!/^[a-f0-9]{16}$/.test(version||''))errors.push(view+': unversioned release asset '+url.pathname);
          assetVersions.add(version);
        }
      }
    };
    // Exercise the generated favicon URLs without depending on Google's CDN.
    await context.route(url=>url.origin==='https://www.google.com'&&url.pathname==='/s2/favicons',route=>route.fulfill({
      contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'
    }));
    context.on('response',observeResponse);
    // Run the new public shopping paths in a fresh browser context so their
    // preferences do not affect the catalog/evidence fixtures below.
    const journeyContext=await browser.newContext({viewport,locale:'en-US'});
    journeyContext.on('response',observeResponse);
    const journey=await journeyContext.newPage();
    journey.on('pageerror',e=>errors.push(view+' shopping paths: '+e.message));
    await journey.goto(base);
    const goals=journey.getByRole('navigation',{name:'What would you like to do?'});
    await goals.getByRole('link',{name:/Lower my bill/}).click();
    assert.equal(await journey.locator('#p-plans').isVisible(),true);
    assert.equal(await journey.locator('#fb-plans-order').inputValue(),'reg');
    await journey.locator('#fb-plans-network').selectOption('tmo');
    await journey.locator('#fb-plans-search').fill('Tello');
    const planButtons=journey.locator('#plans-list [data-compare-id]');
    assert.ok(await planButtons.count()>=2,'Choose from more than one matching Tello plan');
    const firstId=await planButtons.first().getAttribute('data-compare-id');
    await planButtons.first().click();
    const tray=journey.locator('#fb-compare-tray');
    assert.equal(await journey.locator('#p-plans').isVisible(),true,'First pick does not move shoppers off their filtered results');
    assert.match(await tray.innerText(),/1 of 3 selected/);
    assert.ok(await journey.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),view+': selected tray fits the page');
    await tray.getByRole('button',{name:'Add another',exact:true}).click();
    assert.equal(await journey.locator('#fb-compare-search').isVisible(),true);
    await journey.getByRole('button',{name:'Keep browsing'}).click();
    assert.equal(await journey.locator('#p-plans').isVisible(),true);
    assert.equal(await journey.locator('#fb-plans-search').inputValue(),'Tello');
    assert.equal(await journey.locator('#fb-plans-network').inputValue(),'tmo');
    assert.equal(await journey.locator('#fb-plans-order').inputValue(),'reg');
    assert.equal(await journey.locator(`[data-compare-id="${firstId}"]:visible`).first().getAttribute('aria-pressed'),'true');
    await planButtons.nth(1).click();
    await tray.getByRole('button',{name:'Compare 2 offers'}).click();
    assert.equal(await journey.locator('.fb-compare-highlight').count(),2);
    await journey.locator('.fb-compare-clear').click();
    await journey.locator('#t-finder').click();
    await goals.getByRole('link',{name:/Keep my phone and switch/}).click();
    assert.equal(await journey.locator('#p-switch').isVisible(),true);
    assert.equal(await journey.locator('#fb-switch-type').inputValue(),'plan');
    await journey.locator('#fb-switch-type').selectOption('phone');
    await journey.locator('#t-finder').click();
    await goals.getByRole('link',{name:/Keep my phone and switch/}).click();
    assert.equal(await journey.locator('#fb-switch-type').inputValue(),'plan','Explicit keep-phone choice overrides a previous device selection');
    await journey.locator('#t-finder').click();
    await goals.getByRole('link',{name:/Get a new phone/}).click();
    assert.equal(await journey.locator('#p-phones').isVisible(),true);
    assert.equal(await journey.locator('#sort').inputValue(),'due');
    assert.ok(await journey.locator('#phones-list .row').count()>0);
    await journey.locator('#t-finder').click();
    await journey.getByRole('link',{name:/Browse all plans Open the full catalog/}).click();
    assert.equal(await journey.locator('#fb-plans-network').inputValue(),'any');
    assert.equal(await journey.locator('#fb-plans-search').inputValue(),'');
    assert.equal(await journey.locator('#fb-plans-order').inputValue(),'year');
    await journeyContext.close();
    // Playwright clock is shared by every page in a context. Keep the seasonal
    // rollover test isolated from live-date scan freshness fixtures below.
    const holidayContext=await browser.newContext({viewport,locale:'en-US',fixtureClock:false});
    holidayContext.on('response',observeResponse);
    const holiday=await holidayContext.newPage();
    holiday.on('pageerror',e=>errors.push(view+': '+e.message));
    await holiday.clock.install({time:new Date('2026-11-27T15:58:00Z')});
    await holiday.goto(base);
    const saleLink=holiday.getByRole('link',{name:'Black Friday 2026: compare phone and plan deals'});
    assert.equal(await saleLink.isVisible(),true,view+': seasonal page must be reachable from homepage');
    await saleLink.click();
    await holiday.locator('#holiday-controls').waitFor();
    assert.equal(await holiday.getByRole('heading',{name:'Announced · not yet open'}).isVisible(),true);
    assert.equal(await holiday.locator('#holiday-usm-premium').getByText('$288',{exact:false}).count(),0);
    await holiday.locator('#holiday-carrier').selectOption('US Mobile');
    await holiday.clock.fastForward(180000);
    await holiday.locator('#holiday-usm-premium .holiday-price').waitFor();
    assert.match(await holiday.locator('#holiday-usm-premium .holiday-price').textContent(),/\$288 prepaid/);
    await holiday.clock.fastForward(13*60*60*1000);
    await holiday.getByRole('heading',{name:'Advertised period ended'}).waitFor();
    assert.equal(await holiday.locator('#holiday-usm-premium .holiday-price').count(),0);
    await holiday.locator('#holiday-carrier').selectOption('all');
    await holiday.locator('#holiday-filter').selectOption('instant');
    assert.equal(await holiday.locator('#holiday-metro-free-a16').isVisible(),true);
    assert.equal(await holiday.locator('#holiday-tm-iphone-18-pro').count(),0);
    assert.ok(await holiday.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),view+': seasonal page horizontal overflow');
    await holidayContext.close();
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(view+': '+e.message));
    // Deterministic browser fixtures: demonstrate partial proof without implying
    // that any live offer has independently verified checkout terms.
    const checkedAt=new Date(FIXTURE_NOW).toISOString();
    await page.route('**/data/verifications.json',route=>route.fulfill({
      status:200,contentType:'application/json',body:JSON.stringify({schema:1,offers:{}})}));
    const evidence={
      schema:1,generatedAt:checkedAt,source:'https://www.boostmobile.com/deals',
      summary:{headlineMatches:1,priceMismatches:1,needReview:1},
      offers:{
        'boost-motog':{state:'headline_matched',scope:'advertised_device_and_plan_headline',
          observedPrice:0,observedPlanPrice:60,note:'Official page matches these headline fields; other terms are NOT verified.'},
        'boost-a17':{state:'headline_mismatch',scope:'advertised_device_and_plan_headline',
          observedPrice:19.99,observedPlanPrice:50,note:'Official device-price headline differs; review needed.'}
      }
    };
    const history={schema:1,offers:{
      'boost-a17':[{date:'2026-10-31',price:0,planPrice:50,source:'https://www.boostmobile.com/deals'},
        {date:'2026-11-02',price:19.99,planPrice:50,source:'https://www.boostmobile.com/deals'}]
    }};
    const mvno={
      schema:1,generatedAt:checkedAt,summary:{headlineMatches:2,priceMismatches:1,sourceUnavailable:0,needReview:1},
      offers:{
        'helium-air':{state:'headline_matched',scope:'official_plan_rate_and_billing_term_headline',observedPrice:15,observedUpfront:null,billingMonths:1,sourceUrl:'https://support.hellohelium.com/en/articles/17734883-plans-pricing',note:'Official plan rate matched; full terms NOT verified.'},
        'helium-infinity':{state:'headline_mismatch',scope:'official_plan_rate_and_billing_term_headline',observedPrice:35,observedUpfront:null,billingMonths:1,sourceUrl:'https://support.hellohelium.com/en/articles/17734883-plans-pricing',note:'Official plan price differs from the catalog.'},
        'good2go-annual1':{state:'headline_matched',scope:'official_plan_rate_and_billing_term_headline',observedPrice:5,observedUpfront:60,billingMonths:12,sourceUrl:'https://annualplans.good2gomobile.com/home-page',note:'Official annual payment $60 matches the listed monthly equivalent; full terms NOT verified.'},
        'h2o-10gb':{state:'headline_matched',scope:'official_plan_rate_and_billing_term_headline',observedPrice:20,observedUpfront:null,billingMonths:1,sourceUrl:'https://www.h2owireless.com/',note:'Official homepage featured monthly rate matched; full terms NOT verified.'},
        'h2o-unlimited':{state:'headline_matched',scope:'official_plan_rate_and_billing_term_headline',observedPrice:30,observedUpfront:null,billingMonths:1,sourceUrl:'https://www.h2owireless.com/',note:'Official homepage unlimited plan monthly rate matched; full terms NOT verified.'}
      }
    };
    const mvnoHistory={schema:1,offers:{
      'helium-infinity':[{date:'2026-11-01',price:30,source:'https://support.hellohelium.com/en/articles/17734883-plans-pricing'},{date:'2026-11-02',price:35,source:'https://support.hellohelium.com/en/articles/17734883-plans-pricing'}],
      'good2go-annual1':[{date:'2026-11-02',price:5,upfront:60,billingMonths:12,source:'https://annualplans.good2gomobile.com/home-page'}]
    }};
    const alertFeed={
      schema:1,generatedAt:checkedAt,today:'2026-11-02',
      summary:{active:2,critical:1,high:1,historical:1},
      events:[
        {key:'conflict:plan:helium-infinity:2026-11-02',type:'conflict',active:true,notify:true,severity:'critical',
          title:'Helium Mobile Infinity — official rate differs',carrier:'Helium Mobile',offerId:'helium-infinity',
          description:'Catalog rate conflicts with a partial official headline observation. Not a checkout quote.',
          action:'Check the current carrier offer.',sourceUrl:'https://support.hellohelium.com/en/articles/17734883-plans-pricing'},
        {key:'deadline:plan:tello:2026-11-09',type:'deadline',active:true,notify:true,severity:'high',
          title:'Tello introductory promotion ends November 9',carrier:'Tello',offerId:'tello',
          description:'Catalog end date is coming soon, pending carrier confirmation.',
          action:'Confirm current eligibility and expiration.',sourceUrl:'https://tello.com/buy/custom_plans'},
        {key:'rate-change:phone:boost-motog:2026-11-01',type:'rate-change',active:false,severity:'high',
          title:'Old observed rate change',offerId:'boost-motog'}
      ]
    };
    const reviewQueue={schema:1,generatedAt:checkedAt,
      summary:{offers:78,needAttention:3,critical:1,high:1,medium:1,routine:0,withoutCurrentManualReview:78,blockedProviders:2},
      blockedProviders:[{carrier:'Tello',affected:1},{carrier:'Red Pocket Mobile',affected:1}],
      items:[
        {id:'helium-infinity',carrier:'Helium Mobile',offer:'Infinity Unlimited',kind:'plan',priority:'critical',manualReviewStatus:'unverified',
         reasons:['Official price differs from the catalog.'],link:'https://support.hellohelium.com/en/articles/17734883-plans-pricing'},
        {id:'tello',carrier:'Tello',offer:'Everyday 10GB',kind:'plan',priority:'high',manualReviewStatus:'unverified',
         reasons:['Promotion ends soon.'],link:'https://tello.com/buy/custom_plans'},
        {id:'redpocket-plus',carrier:'Red Pocket Mobile',offer:'Plus 20GB',kind:'plan',priority:'medium',manualReviewStatus:'unverified',
         reasons:['Carrier purchase page could not be checked automatically.'],link:'https://my.redpocket.com/plans'}
      ]
    };
    await page.route('**/data/status.json',async route=>{
      const response=await route.fetch();
      const saved=await response.json();
      saved.generatedAt=checkedAt;
      saved.offers ||= {};
      saved.offers['usm-starter']={
        ...(saved.offers['usm-starter']||{}),
        state:'source_unavailable',checkedAt,note:'HTTP 403',
      };
      saved.offers['boost-a17']={
        ...(saved.offers['boost-a17']||{}),
        state:'source_reachable',
        priceEvidenceState:'headline_mismatch',
        reviewRequired:true,
      };
      saved.offers['helium-infinity']={
        ...(saved.offers['helium-infinity']||{}),
        state:'source_reachable',
        mvnoPriceEvidenceState:'headline_mismatch',
        reviewRequired:true,
      };
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(saved)});
    });
    await page.route('**/data/price-evidence.json',route=>route.fulfill({
      status:200,contentType:'application/json',body:JSON.stringify(evidence)}));
    await page.route('**/data/price-history.json',route=>route.fulfill({
      status:200,contentType:'application/json',body:JSON.stringify(history)}));
    await page.route('**/data/mvno-evidence.json',route=>route.fulfill({
      status:200,contentType:'application/json',body:JSON.stringify(mvno)}));
    await page.route('**/data/mvno-history.json',route=>route.fulfill({
      status:200,contentType:'application/json',body:JSON.stringify(mvnoHistory)}));
    await page.route('**/data/review-queue.json',route=>route.fulfill({
      status:200,contentType:'application/json',body:JSON.stringify(reviewQueue)}));
    await page.route('**/data/alerts.json',route=>route.fulfill({
      status:200,contentType:'application/json',body:JSON.stringify(alertFeed)}));
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.locator('#fb-finder-form').waitFor({timeout:15000});
    // Restored original five ascending bars must be visible in the masthead
    // on every route, even when the hero is hidden on secondary tool pages.
    const brand=page.locator('.fb-topnav .fb-site-brand');
    assert.equal(await brand.isVisible(),true,'Five Bars original logo must be visible');
    assert.equal(await brand.locator('svg.fb-original-bars rect').count(),5);
    const barHeights=await brand.locator('svg.fb-original-bars rect')
      .evaluateAll(rects=>rects.map(r=>Number(r.getAttribute('height'))));
    assert.deepEqual(barHeights,[10,18,26,35,44],
      'Use exactly the original five ascending bar shapes, not a new logo');
    assert.match(await brand.innerText(),/Five Bars/);
    assert.equal(await page.locator('.fb-welcome').isVisible(),true,
      'New homepage must lead with a focused starting point');
    assert.equal(await page.locator('.fb-site-brand').count(),1,
      'One consistent visible brand in place of duplicate header labels');
    const compact=view==='mobile';
    assert.equal(await page.locator('#fb-tabs-more').isVisible(),compact,
      'Mobile navigation must use a short primary strip and a More menu');
    if(compact){
      for(const tab of ['finder','plans','phones','compare'])
        assert.equal(await page.locator('#t-'+tab).isVisible(),true,'Primary section should never be clipped or hidden: '+tab);
      assert.equal(await page.locator('#t-pricewatch').isVisible(),false,
        'Secondary tools belong in the explicit More menu on phones');
    }
    assert.match(await page.locator('#fb-finder-affiliate-note').innerText(),/does not currently report commission-based rankings/i);
    await page.locator('#scan-status').waitFor({state:'attached'});
    await page.waitForFunction(()=>document.querySelector('#scan-status')?.textContent?.includes('public sources'));
    assert.match(await page.locator('#scan-status').innerText(),/Some public sources could not be reached|No public sources reachable|Public source reachability checks completed|Scan is stale|No scan report available|No public sources checked/);

    await page.waitForFunction(()=>document.querySelector('#src-date')?.textContent?.includes('Catalog reference date'));
    const freshness=await page.locator('#fb-catalog-freshness').evaluate(node=>({
      hidden:node.hidden,text:node.textContent,
      catalogDay:document.querySelector('#src-date')?.textContent
    }));
    assert.ok(freshness.text.includes('Carrier checkout')||freshness.hidden,
      'Stale-data warning must explain that checkout prices are not verified');
    const catalogChecked=fixtureData('deals.json').checked;
    const checkedAge=Math.floor((Date.parse(FIXTURE_NOW)-Date.parse(catalogChecked+'T12:00:00Z'))/86400000);
    if(checkedAge>7){
      assert.equal(freshness.hidden,false,'Catalog older than seven days must show a visible warning');
      assert.ok(freshness.text.includes('Full catalog review: '+catalogChecked));
      assert.equal(await page.locator('#fb-catalog-freshness a').getAttribute('href'),'source-research.html');
      if(auditSummary.latestPublishedPriceRechecks>0)
        assert.match(freshness.text,new RegExp('Published prices rechecked for '+auditSummary.latestPublishedPriceRechecks+' of '+auditSummary.offers+' offers'));
    }

    await page.waitForFunction(()=>
      document.querySelector('#fb-finder-form button[type="submit"]')?.disabled===false,
      {timeout:15000});
    await page.locator('#r-usm-starter').waitFor({state:'attached',timeout:15000});
    // The page can restore a previously saved section after async catalog
    // boot. Open Finder explicitly before testing its optional evidence panel.
    await page.locator('#t-finder').click();
    assert.equal(await page.locator('.fb-mobile-evidence summary').isVisible(),true);
    assert.equal(await page.locator('.fb-mobile-evidence').getAttribute('open'),null,
      'Long pricing evidence should be collapsed by default on both mobile and desktop');
    await page.locator('.fb-mobile-evidence summary').click();
    const evidenceSnapshot=await page.locator('#fb-evidence-summary-copy').innerText();
    assert.match(evidenceSnapshot,new RegExp(auditSummary.researched+' of '+auditSummary.offers+' offers have dated public-source research'));
    assert.ok(evidenceSnapshot.includes(auditSummary.manuallyFullyReviewed+' independently documented full-checkout reviews'));
    assert.ok(evidenceSnapshot.includes(auditSummary.listingHolds+' retailer checkout offers on hold'));
    await page.locator('.fb-mobile-evidence summary').click();
    assert.equal(await page.locator('a.fb-skip-link[href="#main-content"]').count(),1);
    assert.equal(await page.locator('main#main-content').count(),1);
    await page.locator('a.fb-skip-link').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>document.activeElement?.id),'main-content',
      'keyboard skip navigation must move focus into the main content');
    await page.locator('#t-finder').click();
    assert.equal(await page.locator('.fb-tab-swipe').isVisible(),false,
      'Mobile tab instructions should not crowd the page');
    await page.locator('#t-finder').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#p-plans').isVisible(),true,'Arrow key activates next tab');
    await page.keyboard.press('Home');
    assert.equal(await page.locator('#p-finder').isVisible(),true,'Home returns to first tab');

    // Reproduce a real shopping journey with copied links and browser history.
    // Old behavior changed panels without changing the URL and ignored
    // same-page hash changes, making bookmarks and Back unpredictable.
    const routingPage=await context.newPage();
    routingPage.on('pageerror',e=>errors.push(view+' section routing: '+e.message));
    await routingPage.goto(base+'#phones',{waitUntil:'domcontentloaded'});
    await routingPage.locator('#p-phones').waitFor({state:'visible',timeout:15000});
    assert.equal(new URL(routingPage.url()).hash,'#phones');
    await routingPage.locator('#t-compare').click();
    assert.equal(new URL(routingPage.url()).hash,'#compare',
      'Switching to comparison writes a shareable URL');
    assert.equal(await routingPage.locator('#p-compare').isVisible(),true);
    await routingPage.goBack();
    await routingPage.locator('#p-phones').waitFor({state:'visible',timeout:15000});
    assert.equal(new URL(routingPage.url()).hash,'#phones',
      'Browser Back must restore the previously viewed phone offers');
    await routingPage.goForward();
    await routingPage.locator('#p-compare').waitFor({state:'visible',timeout:15000});
    assert.equal(new URL(routingPage.url()).hash,'#compare');
    await routingPage.evaluate(()=>{location.hash='#plans';});
    await routingPage.locator('#p-plans').waitFor({state:'visible',timeout:15000});
    await routingPage.goto(base+'#t-phones',{waitUntil:'domcontentloaded'});
    await routingPage.locator('#p-phones').waitFor({state:'visible',timeout:15000});
    assert.equal(new URL(routingPage.url()).hash,'#t-phones',
      'Existing guide links using #t-phones remain compatible');
    await routingPage.goto(base+'#switch-save',{waitUntil:'domcontentloaded'});
    await routingPage.locator('#p-switch').waitFor({state:'visible',timeout:15000});
    await routingPage.locator('.fb-site-brand').click();
    await routingPage.locator('#p-finder').waitFor({state:'visible',timeout:15000});
    assert.equal(new URL(routingPage.url()).hash,'#finder',
      'The original Five Bars brand should always take shoppers home');
    await routingPage.close();

    if(view==='mobile'){
      // Exercise the actual three-stage mobile journey before running the existing
      // full-form price and eligibility regression scenarios.
      assert.equal(await page.locator('.fb-wizard-progress').innerText(),'Step 1 of 3');
      assert.equal(await page.locator('#fb-device').isVisible(),false);
      await page.locator('.fb-wizard-next').click();
      assert.equal(await page.locator('#fb-device').isVisible(),true);
      await page.locator('.fb-wizard-next').click();
      assert.equal(await page.locator('#fb-port-status').isVisible(),true);
      assert.equal(await page.locator('#fb-finder-form button[type="submit"]').isVisible(),true);
      await page.locator('.fb-wizard-back').click();
      assert.equal(await page.locator('#fb-budget').isVisible(),true);
      await page.locator('.fb-wizard-back').click();
      assert.equal(await page.locator('#fb-net').isVisible(),true);
      // Existing pricing scenarios manipulate controls from several stages;
      // expand the steps only for those legacy scenarios.
      await page.locator('.fb-wizard-step').evaluateAll(nodes=>nodes.forEach(n=>n.hidden=false));
      await page.locator('#fb-finder-form button[type="submit"]').evaluate(node=>node.hidden=false);
      await page.addStyleTag({content:'.fb-wizard-step[hidden]{display:block!important} #fb-finder-form>button[type="submit"][hidden]{display:block!important}'});
    }
    // The full plan catalog must not be silently capped at five, and the
    // Finder's unlimited request must never admit a cheap capped-data plan.
    assert.equal(await page.locator('#fb-data-preference').inputValue(),'unlimited');
    await page.locator('#fb-provider').selectOption('any');
    await page.locator('#fb-net').selectOption('any');
    await page.locator('#fb-device').selectOption('byop');
    await page.locator('#fb-budget').fill('');
    await page.locator('#fb-finder-form button[type="submit"]').click();
    const unlimitedResults=page.locator('#fb-finder-results .fb-result:not(.fb-phone-result)');
    assert.ok(await unlimitedResults.count()>5,'Unlimited results must include options beyond the first five');
    assert.equal(await unlimitedResults.filter({hasText:'Cricket — Supreme Unlimited'}).count(),1);
    assert.match(await page.locator('.fb-finder-browse-summary').innerText(),/Showing all \d+ matching unlimited plans from 38 catalog listings/);
    const allUnlimited=await unlimitedResults.count();
    assert.equal(await page.locator('#fb-finder-results .fb-result:not(.fb-phone-result):visible').count(),allUnlimited,
      'Every matching unlimited plan should be visible without searching for a Show all button');
    assert.equal(await page.locator('.fb-more-plans').count(),0,'No hidden plan list expansion should be needed');
    assert.equal(await page.locator('.fb-finder-data-toggle[aria-pressed="true"]').innerText(),'Unlimited data only');
    const displayedUnlimited=await unlimitedResults.allInnerTexts();
    assert.ok(!displayedUnlimited.some(s=>/Consumer Cellular — Basic 1GB/.test(s)),
      '1GB capped plans cannot be recommended for an unlimited request');
    // Deliberately broaden from Unlimited to all data tiers to test catalog
    // access; a source-conflicted price may still be present but under review.
    await page.getByRole('button',{name:'All data allowances',exact:true}).click();
    assert.equal(await page.locator('#fb-data-preference').inputValue(),'any');
    assert.equal(await page.locator('.fb-finder-data-toggle[aria-pressed="true"]').innerText(),'All data allowances');
    assert.match(await page.locator('.fb-finder-browse-summary').innerText(),/from 38 catalog listings/);
    await page.locator('.fb-browse-all').click();
    assert.equal(await page.locator('#p-plans').isVisible(),true);
    assert.equal(await page.locator('#plans-list li.row').count(),38,
      'Full catalog must show all 38 listings after explicit reset');
    assert.match(await page.locator('#fb-plans-catalog-count').innerText(),/Showing 38 of 38/);
    const catalogSearch=page.locator('#fb-plans-search');
    assert.equal(await catalogSearch.isVisible(),true,
      'Every shopper must see a plan search without opening hidden advanced filters');
    assert.equal(await page.locator('#fb-plans-network').isVisible(),true);
    assert.equal(await page.locator('#fb-plans-order').isVisible(),true);
    await catalogSearch.fill('Tello');
    const telloCatalogCards=page.locator('#plans-list li.row');
    const telloCatalogCount=await telloCatalogCards.count();
    assert.ok(telloCatalogCount>0&&telloCatalogCount<38,
      'Search should filter the displayed catalog rather than hiding offers after five');
    assert.ok((await telloCatalogCards.allInnerTexts()).every(t=>t.includes('Tello')),
      'Carrier search results should all match the requested provider');
    assert.match(await page.locator('#fb-plans-catalog-count').innerText(),/matching plans out of 38 eligible listings/);
    assert.equal(await page.locator('#fb-plans-clear-search').isVisible(),true);
    await catalogSearch.fill('no-such-carrier-ever-12345');
    assert.equal(await page.locator('#plans-list li.row').count(),0);
    assert.match(await page.locator('#plans-list li.empty').innerText(),/No plans match/);
    await page.locator('#fb-plans-clear-search').click();
    assert.equal(await catalogSearch.inputValue(),'');
    assert.equal(await page.locator('#plans-list li.row').count(),38,
      'Clearing a search should restore the full catalog');
    assert.equal(await page.locator('#fb-plans-clear-search').isVisible(),false);
    await page.locator('#fb-plans-network').selectOption('att');
    const attCatalogCount=await page.locator('#plans-list li.row').count();
    assert.ok(attCatalogCount>0&&attCatalogCount<38,
      'Network selection should narrow the list without altering the catalog');
    assert.equal(await page.locator('#net').inputValue(),'att',
      'Visible network control must use the same underlying conservative filter');
    await page.locator('#fb-plans-network').selectOption('any');
    assert.equal(await page.locator('#plans-list li.row').count(),38);
    await page.locator('#fb-plans-order').selectOption('reg');
    assert.equal(await page.locator('#sort').inputValue(),'reg',
      'Visible sort must stay synchronized with existing ranking options');
    await page.locator('#fb-plans-order').selectOption('year');
    await catalogSearch.fill('Cricket');
    await page.locator('#fb-plans-show-unlimited').click();
    assert.equal(await catalogSearch.inputValue(),'',
      'Explicit browse all unlimited should clear the prior search instead of hiding matches');
    assert.equal(await page.locator('#plans-list li.row').count(),24);
    await page.locator('#fb-plans-show-all').click();
    assert.equal(await page.locator('#plans-list li.row').count(),38);
    await page.locator('#fb-plans-show-unlimited').click();
    assert.equal(await page.locator('#plans-list li.row').count(),24);
    assert.match(await page.locator('#fb-plans-catalog-count').innerText(),/Showing 24 of 38/);
    await page.locator('#fb-plans-show-all').click();
    assert.equal(await page.locator('#plans-list li.row').count(),38);
    await page.locator('#fb-plans-refine-filters').click();
    assert.equal(await page.locator('.fb-advanced-filters').getAttribute('open'),'');
    await page.locator('.fb-advanced-filters summary').click();
    await page.locator('#t-finder').click();
    await page.locator('#fb-data-preference').selectOption('unlimited');

    // Port-in promotions are omitted from quotes until a person confirms eligibility.
    assert.equal(await page.locator('#fb-port-status').inputValue(),'unknown');
    await page.locator('#fb-net').selectOption('any');
    await page.locator('#fb-provider').selectOption('US Mobile');
    await page.locator('#fb-device').selectOption('byop');
    await page.locator('#fb-finder-form button[type="submit"]').click();
    const starter=page.locator('#fb-finder-results .fb-result:not(.fb-phone-result)')
      .filter({hasText:'Unlimited Starter'}).first();
    assert.equal(await starter.count(),1,'Selected plan must be visible in finder');
    const visibleProof=starter.locator(':scope > .fb-badges');
    assert.equal(await visibleProof.count(),1,
      'Manual-review and automated-link warnings must be outside collapsed details');
    assert.equal(await visibleProof.isVisible(),true);
    assert.match(await visibleProof.innerText(),/Checked on carrier site|Last checked/i);
    assert.doesNotMatch(await visibleProof.innerText(),/Offer link not checked automatically/i,
      'blocked automated link checks are not shown on cards');
    const caveats=page.locator('#fb-finder-results .fb-finder-caveats');
    assert.equal(await caveats.isVisible(),true,'Eligibility details remain accessible');
    await caveats.locator('summary').click();
    assert.match(await caveats.innerText(),/Port-in-only phone promotions are excluded/i);
    const allResultCards=await page.locator('#fb-finder-results .fb-result').count();
    const visibleResultCards=await page.locator('#fb-finder-results .fb-result:visible').count();
    assert.ok(visibleResultCards<=allResultCards,'Results must not duplicate offers');
    assert.ok(visibleResultCards>=1,'At least one matching result should be visible');
    assert.equal(
      await page.locator('#fb-finder-results .fb-result:not(.fb-phone-result):visible').count(),
      await page.locator('#fb-finder-results .fb-result:not(.fb-phone-result)').count(),
      'Every result matching an explicit provider must be visible');
    assert.equal(await page.locator('.fb-more-plans').count(),0);
    assert.ok(await page.locator('#fb-finder-results .fb-provider-mark').count()>0);
    const iconSources=await page.locator('#fb-finder-results .fb-provider-icon').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('src')));
    assert.ok(iconSources.every(src=>src.startsWith('https://www.google.com/s2/favicons?domain=')),
      'Provider icons must use canonical carrier domain favicons');
    assert.ok(iconSources.some(src=>src.includes('domain=usmobile.com')),
      'US Mobile must use its canonical site, not a reseller or referral host');
    assert.ok(await page.locator('#fb-finder-results .fb-provider-initials').count()>0);
    const phoneResults=page.locator('#fb-finder-results .fb-phone-result');
    const phoneCount=await phoneResults.count();
    assert.equal(await page.locator('#fb-finder-results .fb-phone-result:visible').count(),phoneCount,
      'All matching phone offers must be visible by default, not hidden after five cards');
    assert.equal(await page.locator('#fb-finder-results .fb-more-phones').count(),0);
    assert.equal(await page.locator('#fb-finder-results .fb-results-plan-grid .fb-result:not(.fb-phone-result)').count(),
      await page.locator('#fb-finder-results .fb-result:not(.fb-phone-result)').count(),
      'Every finder plan should live in the new scan-friendly recommendation grid');
    assert.ok(await page.locator('#fb-finder-results .fb-result-keyfacts').count()>0,
      'Finder cards should show useful data and network facts without opening details');
    assert.match(await page.locator('#fb-finder-results').innerText(),/\$300\.00 estimated first year/);
    await page.locator('#fb-port-status').selectOption('yes');
    await page.locator('#fb-finder-form button[type="submit"]').click();
    assert.match(await page.locator('#fb-finder-results').innerText(),/\$300\.00 estimated first year/,
      'Port eligibility alone must not unlock an AutoPay-required offer');
    await page.locator('#fb-discount-qualified').check();
    await page.locator('#fb-finder-form button[type="submit"]').click();
    assert.match(await page.locator('#fb-finder-results').innerText(),/\$300\.00 estimated first year/,
      'US Mobile\'s port-in intro ended Nov 30, 2026, so confirmations do not lower the price');
    await page.locator('#fb-port-status').selectOption('no');
    await page.locator('#fb-finder-form button[type="submit"]').click();
    assert.match(await page.locator('#fb-finder-results').innerText(),/\$300\.00 estimated first year/);
    await page.locator('#fb-port-status').selectOption('unknown');
    await page.locator('#fb-discount-qualified').uncheck();
    await page.locator('#fb-device').selectOption('either');
    // MVNO expansion: find an exact provider, and verify annual billing on mobile and desktop.
    await page.locator('#fb-data-preference').selectOption('any');
    await page.locator('#fb-net').selectOption('att');
    await page.locator('#fb-provider').selectOption('Consumer Cellular');
    await page.locator('#fb-lines').selectOption('1');
    await page.locator('#fb-budget').fill('');
    await page.locator('#fb-finder-form button[type="submit"]').click();
    assert.match(await page.locator('#fb-finder-results').innerText(),/\$370\.00 estimated first year/);
    const feeDetails=page.locator('#fb-finder-results .fb-result-details').first();
    await feeDetails.locator('summary').click();
    assert.match(await feeDetails.innerText(),/\$10\.00 activation fee/);
    await page.locator('#fb-discount-qualified').check();
    await page.locator('#fb-finder-form button[type="submit"]').click();
    assert.match(await page.locator('#fb-finder-results').innerText(),/\$310\.00 estimated first year/);
    await page.locator('#fb-discount-qualified').uncheck();
    await page.locator('#fb-provider').selectOption('any');
    await page.locator('#fb-net').selectOption('tmo');
    await page.locator('#fb-provider').selectOption('Tello');
    await page.locator('#fb-lines').selectOption('1');
    await page.locator('#fb-budget').fill('');
    await page.locator('#fb-finder-form button[type="submit"]').click();
    assert.ok((await page.locator('#fb-finder-results .fb-result').count())>=3,
      'Tello should appear with multiple official-priced tiers');
    assert.ok((await page.locator('#fb-finder-results .fb-result').first().innerText()).includes('Tello'),
      'provider filter should remove non-Tello plans');

    await page.locator('#fb-net').selectOption('any');
    await page.locator('#fb-provider').selectOption('Good2Go Mobile');
    await page.locator('#fb-finder-form button[type="submit"]').click();
    const annualText=await page.locator('#fb-finder-results').innerText();
    assert.match(annualText,/\$60\.00 UPFRONT/i,'annual plan must expose $60 upfront');
    assert.match(annualText,/Annual prepaid — not monthly billing/i);
    assert.match(annualText,/Phone offers \(0 match the selected filters\)/,
      'provider preference must exclude other carriers handset promotions');
    await page.screenshot({path:join(output,view+'-mvno-annual.png'),fullPage:true});
    await page.locator('#fb-finder-results .fb-result').first().getByRole('button',{name:/Add to compare/i}).click();
    assert.equal(await page.locator('#p-finder').isVisible(),true,
      'Adding a first offer must leave the shopper browsing, not jump to a one-column table');
    assert.equal(await page.locator('#fb-compare-tray').isVisible(),true);
    assert.match(await page.locator('#fb-compare-tray').innerText(),/1 of 3 selected/i);
    await page.locator('#fb-compare-tray .fb-tray-open').click();
    assert.equal(await page.locator('#p-compare').isVisible(),true);
    assert.equal(await page.locator('#fb-compare-root table').count(),0,
      'One selected offer should prompt a second selection instead of showing a giant table');
    assert.match(await page.locator('#fb-compare-root').innerText(),/Add at least one more offer/i);
    await page.locator('#fb-compare-search').fill('US Mobile');
    assert.ok((await page.locator('.fb-compare-pick').count())>0,
      'Searchable comparison picker must find US Mobile without leaving Compare');
    await page.locator('.fb-compare-pick').first().getByRole('button',{name:/Add/}).click();
    assert.equal(await page.locator('.fb-compare-highlight').count(),2,
      'Adding a second plan inside Compare must show a readable two-card summary');
    assert.equal(await page.locator('#fb-compare-search').inputValue(),'',
      'Adding a searched offer should clear stale carrier search for the next comparison');
    assert.ok((await page.locator('.fb-compare-pick').count())>0,
      'The third comparison slot should show choices without searching again');
    assert.ok((await page.locator('.fb-compare-pick').first().innerText()).length>0,
      'Unfiltered comparison choices must be readable immediately after adding');
    await page.locator('.fb-compare-details summary').click();
    assert.match(await page.locator('#fb-compare-root').innerText(),/Billing \/ upfront amount/i);
    assert.match(await page.locator('#fb-compare-root').innerText(),/\$60\.00 upfront for 12 months/i);
    await page.locator('#t-finder').click();
    await page.locator('#fb-provider').selectOption('any');
    await page.locator('#fb-net').selectOption('att');
    await page.locator('#fb-lines').selectOption('2');
    await page.locator('#fb-budget').fill('80');
    await page.locator('#fb-finder-form button[type="submit"]').click();
    const options=page.locator('#fb-finder-results .fb-result');
    const optionCount=await options.count();
    assert.ok(optionCount>0,'Finder should show options on '+view+
      '. UI says: '+(await page.locator('#fb-finder-results').innerText())+
      '. JavaScript errors: '+errors.join('; '));
    assert.match(await page.locator('#fb-finder-results').innerText(),/estimated/i);
    const width=await page.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(width<=viewport.width+2,'Finder causes unwanted document overflow on '+view+': '+width);
    await page.screenshot({path:join(output,view+'-finder.png'),fullPage:true});
    await options.first().getByRole('button',{name:/Add to compare/i}).click();
    assert.equal(await page.locator('#p-finder').isVisible(),true,
      'Adding a third offer must not interrupt browsing');
    assert.match(await page.locator('#fb-compare-tray').innerText(),/3 of 3 selected/i);
    await page.locator('#fb-compare-tray .fb-tray-open').click();
    assert.equal(await page.locator('#p-compare').isVisible(),true);
    assert.equal(await page.locator('.fb-compare-highlight').count(),3,
      'Three choices must remain available in side-by-side summary');
    const familySelector=page.locator('#fb-compare-root .fb-compare-household select');
    assert.equal(await familySelector.inputValue(),'2','finder household size is preserved in comparisons');
    await page.locator('.fb-compare-details summary').click();
    assert.match(await page.locator('#fb-compare-root').innerText(),/12-month total \(2 lines\)/);
    await familySelector.selectOption('3');
    await page.locator('.fb-compare-details summary').click();
    assert.match(await page.locator('#fb-compare-root').innerText(),/12-month total \(3 lines\)/);
    await page.locator('#fb-compare-root .fb-compare-household select').selectOption('2');
    assert.ok(await page.evaluate(v=>document.documentElement.scrollWidth<=v+2,viewport.width),
      'New comparison workspace must not overflow the mobile viewport');
    await page.screenshot({path:join(output,view+'-comparison.png'),fullPage:true});

    // Actual reported shopper screenshot: a 1GB plan, unlimited plan and
    // 20GB plan must show meaningful fit differences alongside price.
    const decisionPage=await context.newPage();
    decisionPage.on('pageerror',e=>errors.push(view+' decision comparison: '+e.message));
    await decisionPage.addInitScript(()=>{
      localStorage.setItem('fivebars-compare-v1',JSON.stringify([
        {type:'plan',id:'cc'},{type:'plan',id:'cricket-supreme'},
        {type:'plan',id:'tello-power'}
      ]));
      localStorage.setItem('fivebars-household-compare-v1',
        JSON.stringify({lines:1,cannotPort:false,canPort:false,
          newCustomer:false,discountQualified:false,fromFinder:false}));
    });
    await decisionPage.goto(base+'#compare',{waitUntil:'domcontentloaded'});
    await decisionPage.waitForFunction(()=>
      document.querySelectorAll('.fb-compare-highlight').length===3);
    assert.equal(await decisionPage.locator('.fb-compare-chips').isVisible(),false,
      'Repeated selected chips should be collapsed when cards already show the offers');
    assert.equal(await decisionPage.locator('.fb-compare-card-remove').count(),3,
      'Cards should provide direct removal without reopening the selected list');
    const insight=await decisionPage.locator('.fb-compare-insight').innerText();
    assert.match(insight,/Tello — Power 20GB.*\$240\.00/s);
    assert.match(insight,/Difference between the highest and lowest estimates: \$480\.00/);
    assert.match(insight,/not a service recommendation|Lowest price does not mean best fit/i);
    const consumer=decisionPage.locator('.fb-compare-highlight').filter({hasText:'Consumer Cellular'});
    assert.match(await consumer.innerText(),/1GB/);
    assert.match(await consumer.innerText(),/AT&T/);
    assert.match(await consumer.innerText(),/\$370\.00/);
    assert.match(await consumer.innerText(),/\$30\.00\/mo for 12 months/);
    assert.match(await consumer.innerText(),/\$10\.00 known one-time activation/);
    assert.match(await consumer.innerText(),/\$5\.00\/mo published carrier fees included/);
    const cricket=decisionPage.locator('.fb-compare-highlight').filter({hasText:'Cricket'});
    assert.match(await cricket.innerText(),/Unlimited/);
    assert.match(await cricket.innerText(),/\$720\.00/);
    const telloComparisonCard=decisionPage.locator('.fb-compare-highlight').filter({hasText:'Tello'});
    assert.match(await telloComparisonCard.innerText(),/20GB/);
    assert.match(await telloComparisonCard.innerText(),/T-Mobile/);
    assert.match(await telloComparisonCard.innerText(),/\$240\.00/);
    await decisionPage.screenshot({path:join(output,view+'-decision-first-comparison.png'),fullPage:true});
    assert.ok(await decisionPage.evaluate(width=>document.documentElement.scrollWidth<=width+2,viewport.width),
      'Decision-first comparison must fit '+view+' width');
    await consumer.locator('.fb-compare-card-remove').click();
    assert.equal(await decisionPage.locator('.fb-compare-highlight').count(),2);
    await decisionPage.locator('.fb-compare-edit summary').click();
    assert.equal(await decisionPage.locator('.fb-compare-chips').isVisible(),true,
      'Selected choices remain editable on demand');
    await decisionPage.close();

    await page.locator('#fb-compare-root .fb-compare-clear').click();
    await page.locator('#t-plans').click();
    assert.equal(await page.locator('#p-plans').isVisible(),true);
    assert.ok(await page.locator('#plans-list .fb-review').count()>0,'verification labels on plan rows');
    const disputed=page.locator('#r-helium-infinity');
    assert.match(await disputed.locator('.price .now').innerText(),/Price under review/);
    assert.equal(await disputed.locator('button[data-compare-type]').count(),0,'disputed plan cannot be compared at stale price');
    assert.match(await disputed.locator('[data-verification]').innerText(),/Official plan rate differs/);
    const h2oEvidence=page.locator('#r-h2o-unlimited [data-verification]');
    assert.doesNotMatch(await h2oEvidence.innerText(),/Official plan rate matches/,'routine matches are not shown as a badge');
    // Actual release evidence can already be aged, or can cross its boundary
    // while this test runs. The focused midnight replay below checks both labels.
    const h2oSource=h2oEvidence.getByRole('link');
    const h2oArtifact=researchAudit.offers.find(x=>x.id==='h2o-unlimited');
    assert.ok(['published_match','aged'].includes(h2oArtifact?.researchState),'release must contain dated H2O source evidence');
    if(h2oArtifact.researchState==='aged')assert.match((await h2oSource.innerText()).trim(),/^Last checked /);
    else assert.match((await h2oSource.innerText()).trim(),/^Checked on carrier site /);
    assert.equal(await h2oSource.getAttribute('href'),'source-research.html#research-h2o-unlimited');
    assert.match(await h2oSource.getAttribute('title'),/confirm the final price at checkout/i);
    // Earlier in this test we deliberately cleared all catalog filters.
    // Reapply Unlimited-only before checking that its toggle reveals capped plans.
    await page.locator('#fb-plans-show-unlimited').click();
    await page.locator('.fb-advanced-filters summary').click();
    // Consumer Cellular 1GB is excluded by the active Unlimited-only filter.
    await page.getByRole('button',{name:'Unlimited data',exact:true}).click();
    await page.locator('#carrier').selectOption('Consumer Cellular');
    assert.match(await page.locator('#r-cc .price .now').innerText(),/\$25/);
    assert.match(await page.locator('#r-cc').innerText(),/Includes \$5\/mo carrier fees/);
    await page.getByRole('button',{name:'I meet AutoPay / eBilling / Auto-Refill conditions'}).click();
    assert.match(await page.locator('#r-cc .price .now').innerText(),/\$20/);
    await page.getByRole('button',{name:'I meet AutoPay / eBilling / Auto-Refill conditions'}).click();
    assert.match(await page.locator('#r-cc .price .now').innerText(),/\$25/);
    await page.getByRole('button',{name:'Unlimited data',exact:true}).click();
    await page.locator('#carrier').selectOption('Boost Mobile');
    assert.match(await page.locator('#r-boost .price .now').innerText(),/\$30/);
    await page.getByRole('button',{name:'I qualify for a new-customer or eligible new-line offer'}).click();
    assert.match(await page.locator('#r-boost .price .now').innerText(),/\$30/,
      'Confirming new line must not restore the retired $10 promotion');
    await page.getByRole('button',{name:'I qualify for a new-customer or eligible new-line offer'}).click();
    await page.getByRole('button',{name:'I meet AutoPay / eBilling / Auto-Refill conditions'}).click();
    assert.match(await page.locator('#r-boost .price .now').innerText(),/\$25/,
      'Only confirmed AutoPay unlocks the published Boost discount');
    await page.getByRole('button',{name:'I meet AutoPay / eBilling / Auto-Refill conditions'}).click();
    await page.locator('#carrier').selectOption('US Mobile');
    assert.match(await page.locator('#r-usm-starter .price .now').innerText(),/\$25/);
    await page.getByRole('button',{name:'I confirm eligible number transfer'}).click();
    assert.match(await page.locator('#r-usm-starter .price .now').innerText(),/\$25/,
      'Confirming port alone must leave US Mobile at the regular rate');
    await page.getByRole('button',{name:'I meet AutoPay / eBilling / Auto-Refill conditions'}).click();
    assert.match(await page.locator('#r-usm-starter .price .now').innerText(),/\$25/,
      'US Mobile\'s port-in intro ended Nov 30, 2026; no confirmation brings it back');
    await page.getByRole('button',{name:'Can’t move my number'}).click();
    assert.match(await page.locator('#r-usm-starter .price .now').innerText(),/\$25/);
    await page.getByRole('button',{name:'Can’t move my number'}).click();
    await page.getByRole('button',{name:'I meet AutoPay / eBilling / Auto-Refill conditions'}).click();
    await page.locator('#carrier').selectOption('Ultra Mobile');
    assert.match(await page.locator('#r-ultra .price .now').innerText(),/\$49/);
    await page.getByRole('button',{name:'I qualify for a new-customer or eligible new-line offer'}).click();
    assert.match(await page.locator('#r-ultra .price .now').innerText(),/\$49/,
      'multi-month prepaid discounts cannot be quoted as monthly intro rates');
    await page.getByRole('button',{name:'I qualify for a new-customer or eligible new-line offer'}).click();
    await page.locator('#carrier').selectOption('any');
    assert.doesNotMatch(await disputed.locator('.foot').innerText(),/12 months \(est\.\)/);
    await page.locator('#plans-list .fb-compare-btn').first().click();
    assert.equal(await page.locator('#p-plans').isVisible(),true);
    assert.equal(await page.locator('#fb-compare-tray').isVisible(),true);
    assert.match(await page.locator('#fb-compare-tray').innerText(),/1 of 3 selected/i);
    await page.evaluate(()=>window.fiveBarsCompare('phone','boost-motog'));
    assert.match(await page.locator('#fb-compare-tray').innerText(),/You are comparing plans/i,
      'Selecting a different product type must not silently erase the plan selection');
    await page.locator('#fb-compare-tray .fb-tray-open').click();
    assert.equal(await page.locator('#fb-compare-root .fb-compare-chip').count(),3);
    await page.locator('#fb-compare-root .fb-compare-clear').click();
    await page.locator('#t-phones').click();
    assert.ok(await page.locator('#phones-list .row').count()>0);
    const boostPhone=page.locator('#r-boost-motog');
    assert.match(await boostPhone.innerText(),/Needs a \$65\/mo plan/);
    assert.match(await boostPhone.innerText(),/Plan price shown without AutoPay/);
    await page.getByRole('button',{name:'I meet AutoPay / eBilling / Auto-Refill conditions'}).click();
    assert.match(await boostPhone.innerText(),/Needs a \$60\/mo plan/);
    assert.doesNotMatch(await boostPhone.innerText(),/Plan price shown without AutoPay/);
    await page.getByRole('button',{name:'I meet AutoPay / eBilling / Auto-Refill conditions'}).click();
    assert.match(await boostPhone.innerText(),/Needs a \$65\/mo plan/);
    assert.match(await page.locator('#r-total-a36').innerText(),/Must move your number/);
    assert.match(await page.locator('#r-tracfone-a17').innerText(),/Includes \$135 of service paid upfront/);
    const vzFree=page.locator('#r-vzpre-a17');
    assert.match(await vzFree.innerText(),/Confirm a new line to see costs/);
    await page.getByRole('button',{name:'I confirm qualifying new-line activation'}).click();
    assert.match(await vzFree.innerText(),/Due today \(est\.\): \$60/);
    await page.getByRole('button',{name:'I confirm qualifying new-line activation'}).click();
    assert.match(await vzFree.innerText(),/Confirm a new line to see costs/);
    for(const id of ['cricket-power','cricket-motog']){
      const held=page.locator('#r-'+id);
      assert.match(await held.innerText(),/Out of stock/);
      assert.equal(await held.locator('button[data-compare-type]').count(),0);
    }
    assert.doesNotMatch(await page.locator('#r-boost-motog [data-verification]').innerText(),
      /Official headline (matches|differs)/i,'a routine match shows only the checked date');
    assert.match(await page.locator('#r-boost-a17 [data-verification]').innerText(),
      /Official headline differs/i);
    assert.match(await page.locator('#r-boost-a17 .price .now').innerText(),
      /Price under review/,'conflicting official price must never display as Free');
    assert.match(await page.locator('#r-boost-a17').innerText(),
      /we're rechecking it/i);
    const financed=page.locator('#r-vz-18pro');
    for(const id of ['wm-vzpre-a17','wm-st-a17']){
      const held=page.locator('#r-'+id);
      assert.match(await held.locator('.price .now').innerText(),/Price under review/);
      assert.match(await held.innerText(),/Store price under review/i);
      assert.doesNotMatch(await held.locator('.price').innerText(),/was\s+\$99\.88|Free/i,
        'held retailer headlines must not expose bogus strike-through savings or a free device');
      assert.equal(await held.locator('button[data-compare-type]').count(),0,
        'retailer hold may not open cost comparisons');
      assert.doesNotMatch(await held.locator('.foot').innerText(),/Due today \(est\.\)|First year \(est\.\)/i);
    }
    assert.match(await financed.innerText(),/Financing.*quote required/i);
    assert.match(await financed.innerText(),/check the carrier for your monthly cost/i);
    assert.doesNotMatch(await financed.innerText(),/Due today \(est\.\)|First year \(est\.\)/i);
    assert.equal(await page.locator('#r-boost-a17').locator('button[data-compare-type]').count(),0,
      'disputed offer cannot be compared at stale catalog price');
    const phoneOverflow=await page.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(phoneOverflow<=viewport.width+2,
      'Price-under-review row must not cause page overflow on '+view+': '+phoneOverflow);
    await openSection(page,'pricewatch');
    assert.equal(await page.locator('#p-pricewatch').isVisible(),true);
    const alerts=page.locator('#fb-action-alerts');
    assert.equal(await alerts.locator('.fb-action-card').count(),2,'only actionable alerts may appear');
    assert.match(await alerts.innerText(),/1 critical price conflicts/i);
    assert.match(await alerts.innerText(),/Tello introductory promotion ends November 9/);
    assert.match(await alerts.innerText(),/not a checkout quote/i);
    assert.ok(await alerts.getByText('View GitHub alerts').count()>=1,'link to notification issues is visible');
    assert.equal(await page.locator('#fb-price-watch-root .fb-watch-card:not(.fb-mvno-card)').count(),2,
      'Boost cards still appear in price-watch fixture');
    assert.equal(await page.locator('#fb-price-watch-root .fb-mvno-card').count(),5,
      'Five MVNO test records including both official H2O homepage prices should appear');
    assert.match(await page.locator('#fb-price-watch-root').innerText(),/MVNO service-plan rate monitoring/);
    assert.match(await page.locator('#fb-price-watch-root').innerText(),/\$60\.00 annual payment/);
    assert.match(await page.locator('#fb-price-watch-root').innerText(),/\$35\.00\/mo/);
    const review=page.locator('#fb-review-queue');
    assert.equal(await review.locator('.fb-review-item').count(),3);
    assert.match(await review.innerText(),/1 critical, 1 high, 1 medium/i);
    await review.locator('select').selectOption('high');
    assert.equal(await review.locator('.fb-review-item').count(),1,'filter must narrow queue by priority');
    assert.match(await review.locator('.fb-review-item').innerText(),/Tello/);
    await review.locator('select').selectOption('all');
    assert.equal(await review.locator('.fb-review-item').count(),3);
    const reviewOverflow=await page.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(reviewOverflow<=viewport.width+2,'review dashboard must fit '+view+' width');
    assert.match(await page.locator('#fb-price-watch-root').innerText(),
      /A match never proves full eligibility/i);
    assert.ok(await page.locator('#fb-price-watch-root svg.fb-watch-chart').count()>0,
      'observed price history is plotted');
    assert.match(await page.locator('#fb-price-watch-root').innerText(),
      /19\.99/,'observed mismatch is visible');
    await page.screenshot({path:join(output,view+'-price-watch.png'),fullPage:true});
    await page.locator('#t-phones').click();
    assert.match(await page.locator('#phones-list').innerText(),/Due today \(est\.\)/);
    for(const id of ['cricket-razr','cricket-a37','cricket-power','cricket-motog']){
      const card=page.locator('#r-'+id);
      assert.match(await card.innerText(),/Out of stock/i);
      assert.doesNotMatch(await card.innerText(),/First year \(est\.\)/);
      assert.equal(await card.locator('button[data-compare-type]').count(),0);
      assert.equal(await card.locator('.fb-switch-button').count(),0);
    }
    assert.match(await page.locator('#r-mint-p11').innerText(),/phone \+ 12 months service/);
    await page.locator('#phones-list .fb-compare-btn').first().click();
    assert.equal(await page.locator('#p-phones').isVisible(),true);
    assert.equal(await page.locator('#fb-compare-tray').isVisible(),true);
    await page.locator('#fb-compare-tray .fb-tray-open').click();
    assert.equal(await page.locator('#fb-compare-root table').count(),0,
      'The first phone must not create an unusable one-column table');
    assert.ok((await page.locator('.fb-compare-picks .fb-compare-pick').count())>0);
    await page.locator('.fb-compare-picks .fb-compare-pick-add').first().click();
    assert.equal(await page.locator('.fb-compare-highlight').count(),2);
    await page.locator('.fb-compare-details summary').click();
    assert.ok((await page.locator('#fb-compare-root').innerText()).includes('Due today (est.)'));
    await page.locator('.fb-compare-picks .fb-compare-pick-add').first().click();
    assert.equal(await page.locator('.fb-compare-highlight').count(),3,
      'A third phone must be addable entirely inside Compare');
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#fb-compare-root table').waitFor({state:'attached',timeout:15000});
    await page.locator('#t-compare').click();
    assert.equal(await page.locator('.fb-compare-highlight').count(),3,
      'Three distinct comparison selections must survive reload');

    // Local-only watchlist: save, filter target, mark reviewed, export/import and reload.
    await page.locator('#t-plans').click();
    const watchButton=page.locator('#r-usm-starter .fb-watch-toggle');
    await watchButton.waitFor();
    await watchButton.click();
    assert.equal(await page.locator('#p-watchlist').isVisible(),true);
    const watchRoot=page.locator('#fb-watchlist-root');
    assert.equal(await watchRoot.locator('.fb-watch-saved-card').count(),1);
    assert.match(await watchRoot.innerText(),/Unlimited Starter/);
    const input=watchRoot.locator('.fb-watch-saved-card input');
    await input.fill('25');
    await watchRoot.locator('.fb-watch-saved-card').getByRole('button',{name:'Save target'}).click();
    assert.match(await watchRoot.innerText(),/Unlimited Starter meets target/);
    assert.match(await watchRoot.innerText(),/Catalog price meets your target/);
    await watchRoot.getByRole('button',{name:'Mark all current alerts reviewed'}).click();
    assert.match(await watchRoot.innerText(),/0 new or unreviewed item\(s\)/);

    await page.locator('#fb-watch-carrier').selectOption('Tello');
    await watchRoot.getByRole('button',{name:'Add provider watch'}).click();
    assert.equal(await watchRoot.locator('.fb-watch-saved-card').count(),2);
    assert.match(await watchRoot.innerText(),/Tello introductory promotion ends November 9/);
    assert.match(await watchRoot.innerText(),/1 new or unreviewed item\(s\)/);
    await watchRoot.getByRole('button',{name:'Export JSON'}).click();
    const backup=await page.locator('#fb-watch-backup').inputValue();
    const exported=JSON.parse(backup);
    assert.equal(exported.schema,1);
    assert.equal(exported.watches.length,2);
    await watchRoot.locator('.fb-watch-saved-card').first().getByRole('button',{name:'Remove'}).click();
    assert.equal(await watchRoot.locator('.fb-watch-saved-card').count(),1);
    await page.locator('#fb-watch-backup').fill(backup);
    await watchRoot.getByRole('button',{name:'Import JSON'}).click();
    assert.equal(await watchRoot.locator('.fb-watch-saved-card').count(),2);
    assert.match(await watchRoot.innerText(),/Stored on this device only/);
    const watchOverflow=await page.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(watchOverflow<=viewport.width+2,'watchlist must not overflow '+view+' viewport');
    await page.screenshot({path:join(output,view+'-watchlist.png'),fullPage:true});
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#fb-watchlist-root .fb-watch-saved-card').first().waitFor({timeout:15000});
    assert.equal(await page.locator('#fb-watchlist-root .fb-watch-saved-card').count(),2,
      'watchlist survives reload via localStorage');
    // Five Bars Switch & Save: conservative quoted monthly totals, upfront costs and safe sharing.
    await page.locator('#t-plans').click();
    const switchButton=page.locator('#r-usm-starter .fb-switch-button');
    await switchButton.waitFor();
    await switchButton.click();
    assert.equal(await page.locator('#p-switch').isVisible(),true);
    assert.equal(await page.locator('#fb-switch-offer').inputValue(),'usm-starter');
    await page.locator('#fb-switch-current').fill('80');
    await page.locator('[name="payoff"]').fill('120');
    await page.locator('[name="switchFees"]').fill('30');
    await page.locator('[name="extraMonthly"]').fill('5');
    await page.locator('#fb-switch-form button[type="submit"]').click();
    const switchResult=page.locator('#fb-switch-results');
    assert.match(await switchResult.innerText(),/Current 12-month spending/);
    assert.match(await switchResult.innerText(),/Switched cost estimate/);
    assert.ok((await switchResult.locator('.fb-switch-metric').count())>=4);
    assert.equal(await switchResult.locator('tbody tr').count(),3);
    assert.match(await switchResult.innerText(),/complete offer has NOT received/i);
    assert.match(await switchResult.innerText(),/cash|initial payment/i);
    await switchResult.getByRole('button',{name:'Share private-safe link'}).click();
    await page.waitForTimeout(100);
    const urlShown=await page.locator('#fb-switch-copy').count()
      ?await page.locator('#fb-switch-copy').inputValue()
      :'';
    if(urlShown){
      assert.match(urlShown,/switch=plan%3Ausm-starter/);
      assert.doesNotMatch(urlShown,/payoff=|bill=|monthlyfees=|fees=/);
    }
    const mobileOverflow=await page.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(mobileOverflow<=viewport.width+2,'Switch & Save exceeds '+view+' viewport');
    await page.screenshot({path:join(output,view+'-switch-save.png'),fullPage:true});
    await page.locator('#fb-switch-type').selectOption('phone');
    assert.equal(await page.locator('#fb-switch-offer option[value="mint-s26fe"]').count(),0);
    await page.locator('#fb-switch-offer').selectOption('cricket-16e');
    assert.equal(await page.locator('#fb-switch-lines').inputValue(),'1');
    await page.locator('#fb-switch-canport').check();
    await page.locator('#fb-switch-form button[type="submit"]').click();
    assert.match(await switchResult.innerText(),/prepaid service/i,'phone promotion prepay is disclosed');
    await page.locator('#fb-switch-canport').uncheck();
    await page.locator('#fb-switch-form button[type="submit"]').click();
    assert.match(await page.locator('#fb-switch-message').innerText(),/confirmed eligible number transfer/i);
    for(const name of ['editorial.html','privacy.html','disclosures.html','switching-guide.html']){
      const result=await page.request.get(new URL(name,base).href);
      assert.equal(result.status(),200,name+' must be served');
      assert.match(await result.text(),/<title>/);
    }
    // Editorial carrier comparisons are fully rendered HTML with source links.
    const articles=await context.newPage();
    articles.on('pageerror',e=>errors.push(view+' editorial: '+e.message));
    await articles.goto(new URL('carrier-comparisons.html',base).href,{waitUntil:'domcontentloaded'});
    const hubBrand=await articles.locator('header nav a').first().evaluate(node=>({
      image:getComputedStyle(node,'::before').backgroundImage,
      body:getComputedStyle(document.body).backgroundColor
    }));
    assert.ok(hubBrand.image.includes('five-bars-mark.svg'),
      'Curated guides should use the original five-bar mark in their masthead');
    assert.equal(hubBrand.body,'rgb(9, 20, 29)',
      'Curated guides must use the same dark background as the homepage');
    assert.match(await articles.locator('h1').innerText(),/Compare wireless carriers/);
    assert.equal(await articles.locator('.guide').count(),7,'Seven curated carrier comparisons should exist');
    assert.match(await articles.locator('main').innerText(),/unverified starting point/i);
    await articles.locator('a[href="compare/us-mobile-vs-visible.html"]').click();
    assert.match(await articles.locator('h1').innerText(),/US Mobile vs Visible/);
    assert.ok(await articles.locator('table').count()>=2,'Single-line comparison must be readable without JS');
    assert.match(await articles.locator('main').innerText(),/not verified checkout pricing/i);
    assert.match(await articles.locator('main').innerText(),/\$300\.00/);
    assert.ok(await articles.locator('a[href*="usmobile.com"]').count()>=1);
    const articleOverflow=await articles.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(articleOverflow<=viewport.width+2,'Comparison page must fit '+view+' viewport');
    await articles.screenshot({path:join(output,view+'-carrier-comparison.png'),fullPage:true});
    await articles.goto(base,{waitUntil:'domcontentloaded'});
    await articles.getByRole('navigation',{name:'Site navigation'}).getByRole('link',{name:'Articles',exact:true}).click();
    assert.equal(await articles.getByRole('heading',{name:'Articles',exact:true}).isVisible(),true);
    await articles.getByRole('link',{name:'Is a $0 phone worth switching plans for?'}).click();
    assert.equal(await articles.getByRole('heading',{name:'The 24-month receipt'}).isVisible(),true);
    assert.ok(await articles.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),view+': Switch Receipt must fit viewport');
    const workbook=articles.getByRole('link',{name:'Download Excel workbook'});
    assert.notEqual(await workbook.getAttribute('download'),null);
    const workbookResponse=await context.request.get(new URL(await workbook.getAttribute('href'),articles.url()).href);
    assert.ok(workbookResponse.ok(),view+': download should be served');
    assert.equal((await workbookResponse.body()).subarray(0,4).toString('hex'),'504b0304');
    await articles.getByRole('link',{name:'Open Switch & Save'}).click();
    await articles.locator('#p-switch').waitFor({state:'visible'});
    await articles.locator('#t-finder').click();
    const feature=articles.locator('.fb-featured-receipt');
    assert.equal(await feature.isVisible(),true,view+': first receipt is featured on the homepage');
    await feature.getByRole('link',{name:'Is a $0 phone worth switching plans for?'}).click();
    await articles.getByRole('link',{name:'Browse advertised free-phone deals'}).click();
    await articles.getByRole('link',{name:'Read the 24-month free-phone vs. unlocked example'}).click();
    assert.equal(await articles.getByRole('heading',{name:'The 24-month receipt'}).isVisible(),true);
    assert.ok(await articles.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),view+': cross-linked article must fit viewport');

    await articles.goto(new URL('about.html',base).href,{waitUntil:'domcontentloaded'});
    const aboutBrand=await articles.locator('header nav a').first().evaluate(node=>({
      image:getComputedStyle(node,'::before').backgroundImage,
      body:getComputedStyle(document.body).backgroundColor
    }));
    assert.ok(aboutBrand.image.includes('five-bars-mark.svg'),
      'About, support and policy pages should share the original header mark');
    assert.equal(aboutBrand.body,'rgb(9, 20, 29)');
    await articles.close();

    // Human reviewer dashboard is read-only and never falsely signs off offers.
    const editor=await context.newPage();
    editor.on('pageerror',e=>errors.push(view+' editor: '+e.message));
    await editor.goto(new URL('review-workbench.html',base).href,{waitUntil:'domcontentloaded'});
    assert.equal(await editor.locator('meta[name="robots"]').getAttribute('content'),'noindex,nofollow');
    await editor.locator('.fb-review-offer').first().waitFor({timeout:15000});
    assert.match(await editor.locator('#fb-review-summary').innerText(),/total catalog offers in the review queue/);
    assert.equal(await editor.locator('.fb-review-offer').count(),10,
      'Launch reviewer scope must include ten real checkout scenarios, not all-plan selections');
    assert.equal(await editor.locator('[data-offer-id="cricket-16e"]').count(),1,
      'Prepaid zero-dollar handset must appear in the initial reviewer scope');
    assert.equal(await editor.locator('[data-offer-id="vz-18pro"]').count(),1,
      'Financed postpaid handset must appear in the initial reviewer scope');
    assert.match(await editor.locator('[data-offer-id="vz-18pro"]').innerText(),
      /gross retail balance|conditional monthly bill credits/i);
    assert.match(await editor.locator('[data-offer-id="tello"]').innerText(),
      /published promotion ends|after the published promotion ends/i);
    await editor.locator('#fb-review-carrier').selectOption('Tello');
    const tello=editor.locator('.fb-review-offer');
    assert.ok(await tello.count()>=1,'Tello should be filterable for manual review');
    const published=tello.first().locator('.fb-research-evidence');
    assert.ok(await published.count()===1,'Tello official publication research should appear separately from human signoff');
    await published.locator('summary').click();
    assert.match(await published.innerText(),/official published source links/i);
    assert.match(await published.innerText(),/November 9, 2026|checkout review/i);
    await tello.first().locator('details').last().locator('summary').click();
    assert.ok(await tello.first().locator('.fb-review-steps input[type="checkbox"]').count()>=8);
    await tello.first().locator('.fb-review-steps input[type="checkbox"]').first().check();
    assert.match(await tello.first().innerText(),/1 of 10 items checked/);
    assert.ok(await tello.first().getByRole('button',{name:'Copy structured checkout JSON for GitHub review'}).count()===1);
    await tello.first().getByRole('button',{name:'Copy structured checkout JSON for GitHub review'}).click();
    assert.match(await editor.locator('#fb-editor-notice').innerText(),/Complete real checkout evidence first/i);
    assert.match(await editor.locator('#fb-editor-notice').innerText(),/no offer has been approved/i);
    assert.match(await editor.locator('main').innerText(),/NOT proof of verification/);
    assert.equal(await editor.locator('button').filter({hasText:/automatically verify/i}).count(),0);
    const editorOverflow=await editor.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(editorOverflow<=viewport.width+2,'Editor checklist must fit '+view+' viewport');
    await editor.screenshot({path:join(output,view+'-editor-review.png'),fullPage:true});
    await editor.close();

    // Dated public official-source evidence: published baseline != human checkout review.
    const research=await context.newPage();
    research.on('pageerror',e=>errors.push(view+' source research: '+e.message));
    await research.goto(new URL('source-research.html',base).href,{waitUntil:'domcontentloaded'});
    assert.match(await research.locator('h1').innerText(),/official sources actually confirm/i);
    assert.equal(await research.locator('.research-article').count(),auditSummary.researched);
    assert.ok((await research.locator('main').innerText()).includes(auditSummary.manuallyFullyReviewed+' of '+auditSummary.offers+' listings have valid, documented human checkout-scenario reviews'));
    assert.match(await research.locator('main').innerText(),/2.*without documented official-source research/s);
    assert.match(await research.locator('main').innerText(),/Stock and checkout holds \(4\)/);
    assert.match(await research.locator('main').innerText(),/Retail-specific price holds \(2\)/);
    const retailSection=research.locator('main').getByText('Separate dated page observation',{exact:false});
    assert.equal(await retailSection.count(),2);
    assert.match(await research.locator('main').innerText(),/Observed retailer ONLINE device price: \$99\.88/);
    assert.match(await research.locator('main').innerText(),/NOT a verified activation offer/);
    assert.match(await research.locator('[data-offer-id="tmo-18pro"]').innerText(),/SERVICE PRICE UNKNOWN/);
    const mint=research.locator('[data-offer-id="mint"]');
    assert.match(await mint.innerText(),/\$360\.00 due upfront for 12 months/);
    assert.match(await mint.innerText(),/\$180/);
    assert.ok(await mint.locator('a[href*="mintmobile.com"]').count()>=2);
    const metro=research.locator('[data-offer-id="metro-16e"]');
    assert.match(await metro.innerText(),/conditional DEVICE HEADLINE/i);
    assert.match(await metro.innerText(),/\$100\.00 conditional later reward NOT deducted/);
    const stylus=research.locator('[data-offer-id="cricket-stylus"]');
    assert.match(await stylus.innerText(),/2 service months prepaid/);
    const boostRazr=research.locator('[data-offer-id="boost-razr"]');
    assert.match(await boostRazr.innerText(),/2 service months prepaid/);
    assert.match(await boostRazr.innerText(),/\$65\.00\/mo WITHOUT AutoPay; discount NOT assumed/);
    assert.match(await research.locator('[data-offer-id="tracfone-a17"]').innerText(),/\$135\.00 fixed upfront service total/);
    assert.match(await research.locator('[data-offer-id="total-a36"]').innerText(),/qualifying number transfer/);
    const visible=research.locator('[data-offer-id="visible-18pro"]');
    assert.match(await visible.innerText(),/Current advertised price needs review/);
    assert.match(await visible.innerText(),/Rate WITHHELD/);
    const metroRecord=research.locator('[data-offer-id="metro"]');
    assert.match(await metroRecord.innerText(),/\$30\.00 first month/);
    const redPocket=research.locator('[data-offer-id="redpocket-plus"]');
    assert.match(await redPocket.innerText(),/generic new-line discounts are not assumed/i);
    assert.match(await research.locator('[data-offer-id="good2go-annual1"]').innerText(),/\$60\.00 due upfront/);
    const ultra=research.locator('[data-offer-id="ultra"]');
    assert.match(await ultra.innerText(),/\$49\.00 regular per month/);
    assert.match(await ultra.innerText(),/NOT month-to-month introductory discounts/);
    assert.match(await research.locator('[data-offer-id="fi"]').innerText(),/Unlimited Essentials/);
    assert.match(await research.locator('[data-offer-id="tracfone"]').innerText(),/October 26, 2026/);
    assert.match(await research.locator('[data-offer-id="cc"]').innerText(),/\$5\.00\/mo documented provider fees/);
    assert.match(await research.locator('[data-offer-id="straighttalk"]').innerText(),/requires first-month Auto Pay/i);
    const metroCard=research.locator('[data-offer-id="metro-motog"]');
    if(researchAudit.offers.some(offer=>offer.id==='metro-motog')){
      assert.match(await metroCard.innerText(),/\$60\.00 first service bill/);
    }else{
      assert.equal(await metroCard.count(),0,'retired Metro offer must not appear as active evidence');
    }
    assert.match(await research.locator('[data-offer-id="cricket-razr"]').innerText(),/OUT OF STOCK on recorded date/);
    assert.match(await research.locator('[data-offer-id="total-all-access"]').innerText(),/\$65\.00 first month/);
    const researchOverflow=await research.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(researchOverflow<=viewport.width+2,'Research audit should not overflow '+view+' width');
    await research.screenshot({path:join(output,view+'-source-audit.png'),fullPage:true});
    await research.close();

    // Current engineering progress must not be presented as commercial or checkout approval.
    const launch=await context.newPage();
    launch.on('pageerror',e=>errors.push(view+' launch readiness: '+e.message));
    await launch.goto(new URL('launch-readiness.html',base).href,{waitUntil:'domcontentloaded'});
    assert.match(await launch.locator('h1').innerText(),/Five Bars launch readiness/);
    assert.match(await launch.locator('main').innerText(),/Public beta, not a certified checkout service/i);
    assert.match(await launch.locator('main').innerText(),/Current human checkout scenarios/);
    assert.match(await launch.locator('main').innerText(),/Private consumer support/);
    assert.match(await launch.locator('main').innerText(),/Executed affiliate approvals/);
    assert.equal(await launch.locator('ol li').count(),6);
    const launchOverflow=await launch.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(launchOverflow<=viewport.width+2,'Readiness page should fit '+view);
    await launch.screenshot({path:join(output,view+'-launch-readiness.png'),fullPage:true});
    await launch.close();

    // Reader correction assistant: no PII, no background POST and no public
    // GitHub issue until the visitor explicitly chooses to submit it.
    const report=await context.newPage();
    report.on('pageerror',e=>errors.push(view+' corrections: '+e.message));
    await report.goto(new URL('report.html?offer=usm-starter',base).href,{waitUntil:'domcontentloaded'});
    await report.locator('#fb-report-form:not([hidden])').waitFor({timeout:15000});
    assert.equal(await report.locator('#fb-report-offer').inputValue(),'usm-starter');
    assert.equal(await report.locator('#fb-report-result').isHidden(),true);
    await report.locator('#fb-report-category').selectOption('price');
    await report.locator('#fb-report-source').fill('https://www.usmobile.com/plans');
    await report.locator('#fb-report-details').fill('The carrier page lists a first-month payment that appears higher than the Five Bars service estimate.');
    await report.locator('#fb-report-public').check();
    await report.getByRole('button',{name:'Prepare report draft'}).click();
    assert.equal(await report.locator('#fb-report-result').isVisible(),true);
    assert.match(await report.locator('#fb-report-draft').inputValue(),/Offer ID:\*\* usm-starter/);
    assert.match(await report.locator('#fb-report-draft').inputValue(),/NOT verified/);
    const issue=await report.locator('#fb-issue-open').getAttribute('href');
    assert.equal(issue,'https://github.com/gcd231983/five-bars/issues/new?template=offer-correction.yml');
    assert.doesNotMatch(issue,/body=|The carrier page lists/);
    await report.locator('#fb-report-details').fill('My contact email is reader@example.com. The plan is wrong.');
    assert.equal(await report.locator('#fb-report-result').isHidden(),true);
    await report.getByRole('button',{name:'Prepare report draft'}).click();
    assert.match(await report.locator('#fb-report-status').innerText(),/private/i);
    assert.equal(await report.locator('#fb-report-result').isHidden(),true);
    const reportWidth=await report.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(reportWidth<=viewport.width+2,'Correction assistant must fit '+view+' width');
    await report.screenshot({path:join(output,view+'-reader-correction.png'),fullPage:true});
    await report.close();

    // Mint annual-plan cash must NEVER be disguised as ordinary month-to-month billing.
    // A full reload intentionally resets progressive-disclosure controls; reopen for filtering.
    await page.locator('#t-plans').click();
    assert.equal(await brand.isVisible(),true,'Brand remains on top when navigating to Plans');
    assert.equal(await page.locator('.fb-welcome').isVisible(),false,
      'Shopping catalog should not repeat the marketing hero');
    assert.equal(await page.locator('#plans-list').evaluate(el=>getComputedStyle(el).display),'grid',
      'Catalog browsing uses a responsive card grid, not oversized full-width rows');
    await page.locator('.fb-advanced-filters summary').click();
    await page.locator('#carrier').selectOption('Mint Mobile');
    await page.locator('#lines').selectOption('1');
    assert.match(await page.locator('#r-mint').innerText(),/Pay \$360(?:\.00)? upfront for 12 months/);
    await page.locator('#lines').selectOption('2');
    assert.equal(await page.locator('#r-mint').count(),0,'no fabricated multi-line monthly Mint quote');
    await page.locator('#lines').selectOption('1');
    await openSection(page,'switch');
    await page.locator('#fb-switch-type').selectOption('plan');
    await page.locator('#fb-switch-offer').selectOption('mint');
    await page.locator('[name="payoff"]').fill('0');
    await page.locator('[name="switchFees"]').fill('0');
    await page.locator('[name="extraMonthly"]').fill('0');
    await page.locator('#fb-switch-form button[type="submit"]').click();
    assert.match(await page.locator('#fb-switch-results').innerText(),/\$360\.00/);
    assert.match(await page.locator('#fb-switch-results').innerText(),/\$720\.00/);
    await page.locator('#t-plans').click();
    await page.locator('#carrier').selectOption('Total Wireless');
    assert.match(await page.locator('#r-total-max').innerText(),/First payment \$30(?:\.00)?/i);
    assert.match(await page.locator('#r-total-max').innerText(),/12 months \(est\.\): \$360/);
    await page.getByRole('button',{name:'I meet AutoPay / eBilling / Auto-Refill conditions'}).click();
    assert.match(await page.locator('#r-total-max').innerText(),/12 months \(est\.\): \$305/);
    await openSection(page,'switch');
    await page.locator('#fb-switch-offer').selectOption('total-max');
    await page.locator('#fb-switch-discountqualified').check();
    await page.locator('#fb-switch-form button[type="submit"]').click();
    assert.match(await page.locator('#fb-switch-results').innerText(),/\$305\.00/);
    assert.match(await page.locator('#fb-switch-results').innerText(),/\$605\.00/);
    await page.locator('#t-plans').click();
    await page.locator('#carrier').selectOption('any');
    await page.locator('#net').selectOption('any');
    for(const id of ['wm-st-a17','cricket-razr','vz-18pro','boost-a17']){
      await page.locator('#t-phones').click();
      await page.locator('#r-'+id+' .fb-watch-toggle').click();
      const card=page.locator('[data-watch-key="phone:'+id+'"]');
      await card.locator('input').fill('2000');
      await card.getByRole('button',{name:'Save target'}).click();
      assert.match(await card.innerText(),/Price unavailable for target matching/);
      assert.doesNotMatch(await card.innerText(),/Advertised device price: \$/);
    }
    assert.doesNotMatch(await page.locator('#fb-watchlist-root').innerText(),/(Galaxy|razr|iPhone)[^\n]*meets target/i);
    await page.locator('#t-plans').click();
    await page.locator('#r-total-max .fb-watch-toggle').click();
    const totalWatch=page.locator('[data-watch-key="plan:total-max"]');
    await totalWatch.locator('input').fill('20');
    await totalWatch.getByRole('button',{name:'Save target'}).click();
    assert.match(await totalWatch.innerText(),/Standard catalog monthly price: \$30\.00/);
    assert.doesNotMatch(await page.locator('#fb-watchlist-root').innerText(),/Total MAX[^\n]*meets target/i);
    await page.screenshot({path:join(output,view+'-watchlist-safeguards.png'),fullPage:true});
    const satellite=await context.newPage();
    satellite.on('pageerror',e=>errors.push(view+': satellite '+e.message));
    await satellite.goto(base+'satellite.html');
    await satellite.locator('label[for="phone-iphone14"]').click();
    await satellite.locator('label[for="carrier-att"]').click();
    assert.ok(await satellite.getByLabel('iPhone 14 or newer').isChecked());
    assert.ok(await satellite.getByLabel('AT&T', {exact:true}).isChecked());
    assert.match(await satellite.locator('#result').innerText(),/Apple|iMessage/);
    await satellite.locator('label[for="carrier-tmoMix"]').click();
    assert.match(await satellite.locator('#result').innerText(),/one of your Picks/);
    assert.ok(await satellite.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'satellite page fits viewport');
    await satellite.getByRole('link',{name:'Switch & Save',exact:true}).click();
    await satellite.locator('#p-switch').waitFor({state:'visible'});
    await satellite.close();
    // A complete external monitoring outage must NOT be invisible to shoppers.
    // Simulate the response locally; never claim these are real carrier prices.
    const blackoutPage=await context.newPage();
    blackoutPage.on('pageerror',e=>errors.push(view+' monitoring blackout: '+e.message));
    await blackoutPage.route('**/data/status.json',async route=>{
      const response=await route.fetch();
      const snapshot=await response.json();
      snapshot.generatedAt=new Date(FIXTURE_NOW).toISOString();
      snapshot.summary={...snapshot.summary,
        sourcesChecked:18,sourcesReachable:0,sourceBlackout:true};
      await route.fulfill({status:200,contentType:'application/json',
        body:JSON.stringify(snapshot)});
    });
    await blackoutPage.goto(base,{waitUntil:'domcontentloaded'});
    await blackoutPage.waitForFunction(()=>
      document.querySelector('#fb-catalog-freshness')?.textContent?.includes('Public-source monitoring blackout'));
    assert.equal(await blackoutPage.locator('#fb-catalog-freshness').isVisible(),true,
      'a recent but completely blocked scan must still warn on the homepage');
    await blackoutPage.waitForFunction(()=>
      document.querySelector('#fb-finder-form button[type="submit"]')?.disabled===false);
    await blackoutPage.locator('#fb-finder-form').evaluate(form=>
      form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
    assert.match(await blackoutPage.locator('#fb-finder-results').innerText(),
      /PUBLIC-SOURCE MONITORING UNAVAILABLE.*No monitored source responded/is);
    assert.match(await blackoutPage.locator('#fb-finder-results').innerText(),
      /Listed prices and eligibility remain unconfirmed/);
    await blackoutPage.close();
    // Cached comparisons must not resurrect an expired phone promotion when
    // the local browser has old saved selections or an old catalog snapshot.
    const expiredCompare=await context.newPage();
    expiredCompare.on('pageerror',e=>errors.push(view+' expired compare: '+e.message));
    await expiredCompare.addInitScript(()=>{
      localStorage.setItem('fivebars-compare-v1',
        JSON.stringify([{type:'phone',id:'boost-p10a'}]));
    });
    await expiredCompare.route('**/data/deals.json',async route=>{
      const response=await route.fetch();
      const snapshot=await response.json();
      const offer=snapshot.phones.find(x=>x.id==='boost-p10a');
      assert.ok(offer,'expired comparison fixture phone must exist');
      offer.ends='2000-01-01';
      await route.fulfill({status:200,contentType:'application/json',
        body:JSON.stringify(snapshot)});
    });
    await expiredCompare.goto(base,{waitUntil:'domcontentloaded'});
    await expiredCompare.waitForFunction(()=>
      document.querySelector('#fb-finder-form button[type="submit"]')?.disabled===false);
    assert.match(await expiredCompare.locator('#fb-compare-root').innerText(),
      /Select Compare on any plan or phone offer to start/);
    assert.doesNotMatch(await expiredCompare.locator('#fb-compare-root').innerText(),
      /Google Pixel 10a/i,'expired saved handset must not be restored');
    let expiredDialog='';
    expiredCompare.on('dialog',async d=>{
      expiredDialog=d.message();await d.dismiss();
    });
    await expiredCompare.evaluate(()=>window.fiveBarsCompare('phone','boost-p10a'));
    assert.match(expiredDialog,/passed its published end date/i);
    assert.doesNotMatch(await expiredCompare.locator('#fb-compare-root').innerText(),
      /Google Pixel 10a/i,'manual comparison attempts must not bypass expiry');
    await expiredCompare.close();

    // Replay release evidence that was generated before the Eastern midnight.
    // The real UI must age that still-open artifact locally and keep recent
    // scoped price evidence separate from the old broader source record.
    const evidenceContext=await browser.newContext({viewport,locale:'en-US'});
    evidenceContext.on('response',observeResponse);
    try {
      const aged=await evidenceContext.newPage();
      aged.on('pageerror',e=>errors.push(view+' evidence rollover: '+e.message));
      await aged.clock.setFixedTime(new Date('2026-11-24T04:58:00Z'));
      let auditFetches=0;
      const fixture=structuredClone(researchAudit);
      fixture.asOf='2026-11-23';
      const row=fixture.offers.find(x=>x.id==='h2o-unlimited');
      assert.ok(row,'H2O evidence fixture must refer to an actual release catalog row');
      Object.assign(row,{researchedOn:'2026-11-02',researchState:'published_match',
        researchLabel:'Official published baseline matched on 2026-11-02',
        publishedPriceRecheck:{observedOn:'2026-11-23',sourceUrl:'https://www.h2owireless.com/plan/monthly'}});
      await aged.route('**/data/research-audit.json',route=>{
        auditFetches++;
        return route.fulfill({json:fixture});
      });
      await aged.route('**/data/verifications.json',route=>route.fulfill({json:{schema:1,offers:{}}}));
      await aged.goto(new URL('#plans',base).href,{waitUntil:'domcontentloaded'});
      const evidence=aged.locator('#r-h2o-unlimited [data-verification]');
      const source=evidence.getByRole('link');
      await source.filter({hasText:'Checked on carrier site Nov 2, 2026'}).waitFor();
      assert.equal(await source.getAttribute('href'),'source-research.html#research-h2o-unlimited');
      const originalFetches=auditFetches;
      await aged.clock.setFixedTime(new Date('2026-11-24T05:02:00Z'));
      await aged.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await source.filter({hasText:'Last checked Nov 2, 2026'}).waitFor();
      assert.doesNotMatch(await evidence.innerText(),/Checked on carrier site/);
      assert.equal(auditFetches,originalFetches,'cutoff must use the already-open research evidence without a refetch');
    } finally {
      await evidenceContext.close();
    }

    // Simulate a tab left open across the published Eastern midnight.
    // The catalog still contains the expired intro until the next scan;
    // local date logic must stop advertising it immediately.
    const rolloverContext=await browser.newContext({viewport,locale:'en-US',fixtureClock:false});
    rolloverContext.on('response',observeResponse);
    const rollover=await rolloverContext.newPage();
    rollover.on('pageerror',e=>errors.push(view+' calendar rollover: '+e.message));
    await rollover.clock.install({time:new Date('2026-11-10T04:58:00Z')});
    // The live catalog drops the promo once the daily scan expires it, so
    // replay the dated official Nov 9 terms for this rollover scenario.
    await rollover.route('**/data/deals.json',async route=>{
      const response=await route.fetch();
      const snapshot=await response.json();
      const offer=snapshot.plans.find(x=>x.id==='tello');
      assert.ok(offer,'Tello rollover fixture plan must exist');
      offer.promo=structuredClone(TELLO_NOV9_PROMO);
      await route.fulfill({status:200,contentType:'application/json',
        body:JSON.stringify(snapshot)});
    });
    await rollover.goto(base,{waitUntil:'domcontentloaded'});
    await rollover.locator('#t-plans').click();
    await rollover.locator('.fb-advanced-filters summary').click();
    const unlimited=rollover.getByRole('button',{name:'Unlimited data',exact:true});
    if(await unlimited.getAttribute('aria-pressed')==='true')await unlimited.click();
    const newLine=rollover.getByRole('button',{name:'I qualify for a new-customer or eligible new-line offer'});
    if(await newLine.getAttribute('aria-pressed')!=='true')await newLine.click();
    await rollover.locator('#carrier').selectOption('Tello');
    assert.match(await rollover.locator('#r-tello .price .now').innerText(),/\$10/,
      'eligible new-line promo is active through Nov 9 Eastern');
    await rollover.clock.setFixedTime(new Date('2026-11-10T05:02:00Z'));
    await rollover.evaluate(()=>window.dispatchEvent(new Event('focus')));
    assert.match(await rollover.locator('#r-tello .price .now').innerText(),/\$15/,
      'the already-open page must remove expired intro rate after midnight Eastern');
    await rolloverContext.close();
    // Restore deliberately stale local-storage comparisons: held retailer,
    // sold-out device, newly disputed official headline, and one safe offer.
    const cachePage=await context.newPage();
    cachePage.on('pageerror',e=>errors.push(view+' saved comparison: '+e.message));
    await cachePage.addInitScript(()=>{
      localStorage.setItem('fivebars-compare-v1',JSON.stringify([
        {type:'phone',id:'wm-st-a17'},
        {type:'phone',id:'cricket-razr'},
        {type:'phone',id:'boost-a17'},
        {type:'phone',id:'saved-safe-fixture'}
      ]));
    });
    // Keep the surviving handset synthetic: no live promotion has to remain
    // available forever for this cached-selection regression to work.
    await cachePage.route('**/data/deals.json',async route=>{
      const response=await route.fetch(),data=await response.json();
      data.phones.push({id:'saved-safe-fixture',carrier:'Metro by T-Mobile',
        phone:'Saved test handset',os:'android',net:'tmo',price:25,planPrice:40,
        port:false,lock:0,url:'https://www.metrobyt-mobile.com/'});
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
    });
    await cachePage.route('**/data/price-evidence.json',async route=>{
      const response=await route.fetch(),data=await response.json();
      data.offers ||= {};
      data.offers['boost-a17']={
        ...(data.offers['boost-a17']||{}),state:'headline_mismatch'
      };
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
    });
    await cachePage.goto(base,{waitUntil:'domcontentloaded'});
    await cachePage.waitForFunction(()=>document.querySelector('#fb-finder-form button[type="submit"]')?.disabled===false);
    await cachePage.waitForFunction(()=>
      JSON.parse(localStorage.getItem('fivebars-compare-v1')||'[]').length===1);
    const retained=await cachePage.evaluate(()=>
      JSON.parse(localStorage.getItem('fivebars-compare-v1')||'[]'));
    assert.deepEqual(retained,[{type:'phone',id:'saved-safe-fixture'}],
      'stored unavailable or price-conflicted offers must be removed before comparing');
    const chosenText=await cachePage.locator('#fb-compare-root .fb-compare-chips').innerText();
    assert.match(chosenText,/Saved test handset/i);
    assert.doesNotMatch(chosenText,/Straight Talk at Walmart|razr|Boost Mobile/i,
      'Dropped unsafe saved selections must not remain in the chosen slots');
    assert.match(await cachePage.locator('#fb-compare-root').innerText(),
      /conflicting-price or removed saved comparisons were cleared/i);
    await cachePage.close();
    if(process.env.FIVE_BARS_SITE_DIR){
      // An old open page must notify, never automatically discard form input.
      // The mocked manifest is NOT a simulated carrier price verification.
      const oldTab=await context.newPage();
      oldTab.on('pageerror',e=>errors.push(view+' release notice: '+e.message));
      await oldTab.route('**/release.json',async route=>{
        const response=await route.fetch();
        const latest=await response.json();
        latest.contentHash=latest.contentHash==='0000000000000000'?
          '1111111111111111':'0000000000000000';
        await route.fulfill({status:200,contentType:'application/json',
          body:JSON.stringify(latest)});
      });
      await oldTab.goto(base,{waitUntil:'domcontentloaded'});
      await oldTab.locator('#fb-release-notice').waitFor({state:'visible',timeout:15000});
      assert.match(await oldTab.locator('#fb-release-notice').innerText(),
        /A newer Five Bars release is available/i);
      assert.match(await oldTab.locator('#fb-release-notice').innerText(),
        /Unsaved form entries may be lost/);
      await oldTab.evaluate(()=>window.__unsavedInputMarker='still here');
      await oldTab.waitForTimeout(100);
      assert.equal(await oldTab.evaluate(()=>window.__unsavedInputMarker),'still here',
        'detecting new data must never silently reload shopper inputs');
      assert.equal(await oldTab.locator('#fb-release-reload').isVisible(),true);
      await Promise.all([
        oldTab.waitForEvent('framenavigated',{timeout:10000}),
        oldTab.locator('#fb-release-reload').click()
      ]);
      await oldTab.close();
    }
    if(process.env.FIVE_BARS_SITE_DIR)assert.equal(assetVersions.size,1,'all styles and modules use the same release version');
    await context.close();
  }
  assert.deepEqual(errors,[],'no JavaScript page errors');
  console.log('PASS: mobile/desktop finder, verification, compare, saved state and layout');
} finally {
  await browser.close();
  await new Promise(done=>server.close(done));
}
