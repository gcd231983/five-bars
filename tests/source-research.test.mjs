import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script,runInNewContext} from 'node:vm';
import {buildResearchAudit,researchStatus,renderResearchPage,publishedPriceRecheck}
 from '../scripts/source-research.mjs';
import {planCost,phoneCost,rankMatches,verificationState,offerSignature} from '../site/value-core.mjs';
import {simulateSwitch} from '../site/switch-core.mjs';
import {withTelloPromo} from './helpers/tello-promo-fixture.mjs';

import {activeResearchFixture} from './helpers/active-research-fixture.mjs';
import {expireKnownOffers} from '../scripts/auto-core.mjs';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const catalog=JSON.parse(read('tests/fixtures/catalog/deals.json'));
const rawResearch=JSON.parse(read('tests/fixtures/catalog/research-evidence.json'));
const research=activeResearchFixture(catalog,rawResearch);
const total=catalog.plans.length+catalog.phones.length;
const reviewedPricesOnFixtureDay=Object.values(research.records).filter(r=>r.priceRecheck?.observedOn==='2026-12-30').length;
const ledger={schema:1,offers:{}};
const date='2026-12-30';
const build=(changes={})=>buildResearchAudit({catalog,ledger,research,today:date,...changes});
const get=id=>catalog.plans.find(p=>p.id===id);
test('Plan baselines and device headlines remain separate from checkout verification',()=>{
 assert.equal(Object.keys(research.records).length,total-1);
 const audit=build();
 assert.equal(audit.summary.offers,total);
 assert.equal(audit.summary.researched,total-1);
 assert.equal(audit.summary.notResearched,1);
 assert.equal(audit.summary.availabilityHolds,4);
 assert.equal(audit.summary.publishedPartial,4);
 assert.equal(audit.summary.listingHolds,2);
 assert.equal(audit.summary.conflictingOrInvalid,1);
 assert.equal(audit.summary.publishedPriceMatches,total-7);
 assert.equal(audit.summary.manuallyFullyReviewed,0);
 assert.equal(audit.summary.needingFullTerms,total);
 assert.ok(audit.offers.every(x=>x.manualReview!=='verified'));
 assert.ok(audit.offers.some(x=>x.id==='tello'&&x.researchState==='published_match'));
 assert.ok(audit.offers.some(x=>x.id==='wm-st-a17'&&x.researchState==='aged'&&x.listingHold));
 assert.ok(audit.offers.some(x=>x.id==='boost-motog'&&x.researchState==='published_match'));
 assert.ok(audit.offers.some(x=>x.id==='visible-18pro'&&x.researchState==='conflict'));
 assert.ok(audit.offers.some(x=>x.id==='metro-16e'&&x.researchState==='published_match'));
 assert.ok(audit.offers.some(x=>x.id==='cricket-16e'&&x.researchState==='published_match'));
 assert.ok(audit.offers.some(x=>x.id==='total-a17'&&x.researchState==='published_match'));
});
test('official dated evidence is auditable, sourced with HTTPS, exact offer IDs, and unresolved customer conditions',()=>{
 for(const [id,record] of Object.entries(research.records)){
  const offer=get(id)||catalog.phones.find(p=>p.id===id);
  assert.ok(offer,'Research missing catalog offer '+id);
  assert.equal(record.carrier,offer.carrier);
  assert.ok(record.observedOn>=research.observedOn&&record.observedOn<=date,id+' source date must not be in the future');
  assert.ok(record.supportedFacts.length>=2,id+' should have source-backed facts');
  assert.ok(record.unresolved.length>=3,id+' should have open questions');
  assert.ok(record.sources.length>=1);
  for(const source of record.sources){
   const url=new URL(source.url);
   assert.equal(url.protocol,'https:');
   assert.ok(url.hostname.endsWith('att.com')||url.hostname.endsWith('verizon.com')||
    url.hostname.endsWith('t-mobile.com')||
    url.hostname.endsWith('usmobile.com')||
    url.hostname.endsWith('visible.com')||url.hostname.endsWith('tello.com')||
    url.hostname.endsWith('mintmobile.com')||url.hostname.endsWith('cricketwireless.com')||
    url.hostname.endsWith('totalwireless.com')||url.hostname.endsWith('h2owireless.com')||
    url.hostname.endsWith('metrobyt-mobile.com')||
    url.hostname.endsWith('boostmobile.com')||url.hostname.endsWith('good2gomobile.com')||
    url.hostname.endsWith('hellohelium.com')||url.hostname.endsWith('redpocket.com')||
    url.hostname.endsWith('ultramobile.com')||url.hostname.endsWith('mymobilex.com')||
    url.hostname.endsWith('fi.google.com')||url.hostname.endsWith('consumercellular.com')||
    url.hostname.endsWith('tracfone.com')||url.hostname.endsWith('straighttalk.com'),id+' unexpected domain');
   assert.ok(source.supports.length>20);
  }
  assert.equal(record.kind==='phone'?record.publishedDevicePrice:record.publishedMonthly,offer.price);
 }
});
test('Tello official documentation confirms new-line-only promotion without fabricating checkout fees',()=>{
 const offer=get('tello'),record=research.records.tello;
 assert.equal(offer.price,15);
 // The Nov 9 promotion is removed from the live catalog once it expires. While
 // present it must match the official terms; it must never outlive its end date.
 if(offer.promo){
  assert.deepEqual({price:offer.promo.price,months:offer.promo.months,req:offer.promo.req,ends:offer.promo.ends},
    {price:10,months:3,req:'new',ends:'2026-11-09'});
 }
 const promoOffer=withTelloPromo(catalog).plans.find(p=>p.id==='tello');
 assert.deepEqual({price:promoOffer.promo.price,months:promoOffer.promo.months,req:promoOffer.promo.req,ends:promoOffer.promo.ends},
   {price:10,months:3,req:'new',ends:'2026-11-09'});
 assert.equal(record.observedOn,'2026-12-30');
 assert.ok(record.sources.some(s=>s.url.includes('/halloween-deal-10gb-for-10-mo-first-3-months/')));
 assert.ok(record.sources.some(s=>s.url.includes('/broadband_facts/M00245106460000000000002FB')));
 assert.ok(record.supportedFacts.some(s=>s.includes('existing Tello customers adding a new line')));
 assert.ok(record.supportedFacts.some(s=>s.includes('up to $0.30')));
 assert.ok(record.unresolved.some(s=>s.includes('exact first bill')));
 assert.equal(offer.knownMonthlyFee,undefined,'variable cost recovery is NOT a fixed known fee');
 assert.equal(offer.knownActivationFee,undefined,'no invented checkout charge');
 assert.equal(verificationState(offer,ledger.offers?.tello,date).status,'unverified');
 assert.equal(researchStatus(offer,record,{today:date}).state,'published_match');
});

test('published Walmart Straight Talk A17 price is sourced, while checkout remains held',()=>{
 const p=catalog.phones.find(x=>x.id==='wm-st-a17'),r=research.records['wm-st-a17'];
 assert.equal(r.observedOn,'2026-11-03');
 assert.equal(r.publishedDevicePrice,0);
 assert.equal(r.publishedPlanMonthly,45);
 assert.equal(p.ends,'2027-01-10');
 assert.equal(researchStatus(p,r,{today:'2026-11-23'}).state,'published_match');
 assert.equal(researchStatus(p,r,{today:date}).state,'aged','a Walmart listing not re-read on Dec 30 must age out');
 assert.equal(researchStatus(p,r,{today:'2026-11-02'}).state,'invalid',
   'the November 3 observation must not be backdated');
 assert.ok(r.sources.some(x=>x.url.includes('straighttalk.com/all-phones/samsung-galaxy-a17-5g-prepaid')));
 assert.ok(r.supportedFacts.some(x=>x.includes('Walmart')));
 assert.ok(r.unresolved.some(x=>x.includes('itemized')));
 assert.ok(p.listingHold.length>50);
 assert.equal(phoneCost(p,{newCustomer:true,discountQualified:true}).due,null);
 assert.equal(verificationState(p,ledger.offers?.[p.id],date).status,'unverified');
});

test('Mint annual $360 upfront is never shown as $30 monthly cash due; $180 promo is disclosed but not assumed',()=>{
 const mint=get('mint');
 assert.equal(mint.price,30);
 assert.equal(mint.billingMonths,12);
 assert.equal(mint.billingUpfront,360);
 assert.equal(mint.family,undefined,'unverified family monthly billing removed');
 const c=planCost(mint,1,{today:date});
 assert.equal(c.annualPrepaid,true);
 assert.equal(c.upfrontDue,360);
 assert.equal(c.year,360);
 assert.equal(c.regularMonthTotal,30);
 assert.equal(planCost(mint,2,{today:date}),null);
 const report=simulateSwitch({
   catalog,type:'plan',id:'mint',
   scenario:{lines:1,currentMonthly:80,horizon:12,today:date,canPort:true,newCustomer:true}
 });
 assert.equal(report.chosen.upfrontDue,360);
 assert.equal(report.results[12].serviceTotal,360);
 assert.equal(report.results[24].serviceTotal,720);
 assert.ok(report.warnings.some(v=>v.includes('Annual prepay')));
 assert.ok(mint.extra.includes('$180')&&mint.extra.includes('not automatic promo eligibility'));
});
test('main page also excludes unsupported annual multi-line quotes rather than pretending monthly billing',()=>{
 const html=read('site/index.html');
 const calc=html.match(/^function planCalc\(p\)\{[\s\S]*?^\}/m)?.[0];
 const visible=html.match(/^function planVisible\(p\)\{[\s\S]*?^\}/m)?.[0];
 assert.ok(calc&&visible);
 const single=runInNewContext(calc+'; planCalc(mint);',{
  mint:get('mint'),state:{lines:1,t:{}},endInfo:()=>null
 });
 assert.equal(single.year,360);
 assert.equal(single.upfrontDue,360);
 const multiple=runInNewContext(calc+'; planCalc(mint);',{
  mint:get('mint'),state:{lines:2,t:{}},endInfo:()=>null
 });
 assert.equal(multiple,null);
 const v=runInNewContext(visible+'; planVisible(mint);',{
  mint:get('mint'),state:{lines:2,net:'any',provider:'any',t:{}},
  planCalc:()=>{throw Error('should be rejected before calculator');}
 });
 assert.equal(v,false);
});
test('catalog mutations, annual billing discrepancies or stale observations never retain a current evidence match',()=>{
 const rec=research.records.mint;
 assert.equal(researchStatus(get('mint'),rec,{today:date}).state,'published_match');
 const p={...get('mint'),billingUpfront:30};
 assert.equal(researchStatus(p,rec,{today:date}).state,'conflict');
 assert.equal(researchStatus({...get('mint'),price:35},rec,{today:date}).state,'conflict');
 assert.equal(researchStatus(get('mint'),rec,{today:'2027-01-21'}).state,'aged');
 assert.equal(researchStatus(get('mint'),rec,{today:'2026-12-29'}).state,'invalid');
 assert.equal(researchStatus(get('mint'),{...rec,sources:[{url:'javascript:alert(1)'}]},{today:date}).state,'invalid');
});
test('published source matches do not create human verification records',()=>{
 const offer=get('usm-starter');
 const signed=verificationState(offer,ledger.offers?.[offer.id],date);
 assert.equal(signed.status,'unverified');
 assert.equal(researchStatus(offer,research.records[offer.id],{today:date}).state,'published_match');
});
test('static public source audit prints active dated source cards and 1 unresearched retailer offer',()=>{
 const html=renderResearchPage({catalog,ledger,research,today:date});
 assert.equal((html.match(/class="guide research-article"/g)||[]).length,total-1);
 assert.match(html,/What our official sources actually confirm/);
 assert.match(html,/Research ledger started on 2026-11-02; each offer shows its own observation date/);
 assert.match(html,/Official published baseline/);
 assert.ok(html.includes('$360.00 due upfront for 12 months'),'Mint annual prepayment must be visible');
 assert.match(html,/Not yet confirmed at checkout/);
 assert.match(html,/human checkout-scenario reviews/);
 assert.match(html,/25/);
 assert.match(html,/Research next — prioritized source checklist/);
 assert.match(html,/Stock and checkout holds \(4\)/);
 assert.match(html,/Retail-specific price holds \(2\)/);
 assert.match(html,/SERVICE PRICE UNKNOWN/);
 assert.match(html,/report\.html\?offer=usm-starter/);
 assert.match(html,/Report a correction to this listing/);
 assert.match(html,/OUT OF STOCK on recorded date; no live checkout quote/);
 assert.ok(html.includes(reviewedPricesOnFixtureDay+' advertised prices rechecked on 2026-12-30'));
 assert.match(html,/id="research-redpocket-plus"/);
 assert.match(html,/Current advertised price needs review/);
 assert.ok(html.includes(reviewedPricesOnFixtureDay+' advertised prices rechecked'));
 assert.match(html,/Official conditional DEVICE HEADLINE \(not checkout\)/);
 assert.match(html,/\$100\.00 conditional later reward NOT deducted/);
 assert.doesNotMatch(html,/100% verified|Guaranteed savings|affiliate commission available/);
 const sandbox=structuredClone(catalog);
 sandbox.plans.find(x=>x.id==='mint').plan='<script>alert(1)</script>';
 const page=renderResearchPage({catalog:sandbox,ledger,research,today:date});
 assert.ok(page.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
 assert.ok(!page.includes('<script>alert(1)</script>'));
});
test('Switch & Save refuses sourced rate or annual cash discrepancies but never treats a match as checkout verification',()=>{
 const original=simulateSwitch({catalog,type:'plan',id:'mint',
  researchEvidence:research,
  scenario:{currentMonthly:60,lines:1,horizon:12,today:date}});
 assert.equal(original.chosen.serviceTotal,360);
 assert.ok(original.warnings.some(x=>x.includes('published official plan baseline')));
 assert.equal(original.confidence,'indicative_not_fully_verified');
 const bad=structuredClone(catalog);
 bad.plans.find(p=>p.id==='mint').billingUpfront=30;
 assert.throws(()=>simulateSwitch({catalog:bad,type:'plan',id:'mint',researchEvidence:research,
  scenario:{currentMonthly:60,lines:1,horizon:12,today:date}}),/official published-source research conflicts/i);
 const stale=simulateSwitch({catalog,type:'plan',id:'mint',researchEvidence:research,
  scenario:{currentMonthly:60,lines:1,horizon:12,today:'2027-01-21'}});
 assert.ok(stale.warnings.some(x=>x.includes('older than 21 days')));
});
test('Total BYO first month is modeled once across standalone and Switch & Save calculators',()=>{
 const p=get('total-max');
 const unconfirmed=planCost(p,1,{today:date});
 assert.equal(unconfirmed.monthTotal,30);
 assert.equal(unconfirmed.year,360);
 const cost=planCost(p,1,{today:date,discountQualified:true});
 assert.equal(cost.monthTotal,25);
 assert.equal(cost.upfrontDue,30);
 assert.equal(cost.year,305);
 const report=simulateSwitch({catalog,type:'plan',id:'total-max',researchEvidence:research,
  scenario:{lines:1,currentMonthly:60,horizon:12,today:date,discountQualified:true}});
 assert.equal(report.chosen.upfrontDue,30);
 assert.equal(report.results[12].serviceTotal,305);
 assert.equal(report.results[24].serviceTotal,605);
 assert.equal(report.results[36].serviceTotal,905);
 const page=read('site/index.html');
 const start=page.indexOf('function planCalc(p){');
 const end=page.indexOf('function planVisible(p){',start);
 assert.ok(start>=0 && end>start,'legacy plan calculator must remain embedded in site');
 const calc=page.slice(start,end);
 const main=runInNewContext(calc+'; planCalc(p);',{p,state:{lines:1,t:{discountqualified:true}},endInfo:()=>null});
 assert.equal(main.upfrontDue,30);
 assert.equal(main.year,305);
 assert.ok(renderResearchPage({catalog,ledger,research,today:date}).includes('$30.00 first month'));
 const bad={...p,firstMonthPrice:20};
 assert.equal(researchStatus(bad,research.records['total-max'],{today:date}).state,'conflict');
 assert.throws(()=>simulateSwitch({catalog:{...catalog,plans:catalog.plans.map(v=>v.id===p.id?bad:v)},
  type:'plan',id:p.id,researchEvidence:research,
  scenario:{lines:1,currentMonthly:60,horizon:12,today:date}}),/official published-source research conflicts/i);
});
test('published handset conditions do not certify checkout and changed terms block savings estimates',()=>{
 const cricket=catalog.phones.find(p=>p.id==='cricket-16e');
 assert.equal(researchStatus(cricket,research.records['cricket-16e'],{today:date}).state,'published_match');
 assert.equal(researchStatus({...cricket,prepay:2},research.records['cricket-16e'],{today:date}).state,'conflict');
 assert.equal(researchStatus({...cricket,price:49.99},research.records['cricket-16e'],{today:date}).state,'conflict');
 const report=simulateSwitch({catalog,type:'phone',id:'metro-16e',researchEvidence:research,
  scenario:{lines:1,currentMonthly:80,canPort:true,today:date,horizon:12}});
 assert.equal(report.chosen.upfrontDue,159.99);
 assert.equal(report.chosen.serviceTotal,720);
 assert.equal(report.chosen.newTotal,819.99);
 assert.equal(report.confidence,'indicative_not_fully_verified');
 assert.ok(report.warnings.some(w=>w.includes('conditional device headline')));
 const old=catalog.phones.find(p=>p.id==='metro-16e');
 const wrong={...old,firstMonthPlanPrice:55};
 assert.equal(researchStatus(wrong,research.records['metro-16e'],{today:date}).state,'conflict');
 assert.throws(()=>simulateSwitch({catalog:{...catalog,phones:catalog.phones.map(p=>p.id===old.id?wrong:p)},
  type:'phone',id:old.id,researchEvidence:research,
  scenario:{lines:1,currentMonthly:80,canPort:true,today:date,horizon:12}}),/official published-source research conflicts/i);
});
test('unreconfirmed Visible iPhone credits cannot leak through raw costs or public evidence',()=>{
 const offer=catalog.phones.find(x=>x.id==='visible-18pro');
 const record=research.records[offer.id];
 assert.equal(offer.credit,undefined,'unsupported live credit removed from raw catalog');
 assert.equal(phoneCost(offer).due,null);
 assert.equal(researchStatus(offer,record,{today:date}).state,'conflict');
 assert.equal(build().offers.find(x=>x.id===offer.id).publishedPriceRecheck,undefined);
 assert.throws(()=>simulateSwitch({catalog,type:'phone',id:offer.id,researchEvidence:research,
  scenario:{lines:1,currentMonthly:80,today:date,horizon:12}}),/published-source research conflicts/i);
});
test('Boost razr prepaid service is documented without promoting an online headline to a checkout sign-off',()=>{
 const offer=catalog.phones.find(x=>x.id==='boost-razr');
 const record=research.records[offer.id];
 assert.equal(record.publishedPrepayMonths,2);
 assert.equal(researchStatus(offer,record,{today:date}).state,'published_match');
 assert.equal(researchStatus({...offer,prepay:1},record,{today:date}).state,'conflict');
 const report=simulateSwitch({catalog,type:'phone',id:offer.id,researchEvidence:research,
  scenario:{lines:1,currentMonthly:100,canPort:true,today:date,horizon:12}});
 assert.equal(report.chosen.upfrontDue,159.99);
 assert.equal(report.confidence,'indicative_not_fully_verified');
});
test('Metro first bill and optional new-line Boost/Red Pocket discounts are checked against official sources',()=>{
 const metro=get('metro'),premium=get('metro-premium');
 assert.equal(metro.firstMonthPrice,30);
 assert.equal(planCost(metro,1,{today:date}).year,360);
 assert.equal(planCost(premium,1,{today:date}).year,720);
 assert.equal(planCost(metro,1,{today:date,discountQualified:true}).year,305);
 assert.equal(planCost(premium,1,{today:date,discountQualified:true}).year,665);
 assert.equal(researchStatus(metro,research.records.metro,{today:date}).state,'published_match');
 assert.equal(researchStatus({...metro,firstMonthPrice:25},research.records.metro,{today:date}).state,'conflict');
 assert.equal(get('boost').promo,undefined,'old generic promotion is no longer published');
 for(const [id,expected,regular] of [['boost',360,360],['redpocket-plus',230,240],['redpocket-premium',340,360]]){
  const offer=get(id),record=research.records[id];
  if(offer.promo) assert.equal(offer.promo.req,'new','first-month sale is only for new lines');
  assert.equal(researchStatus(offer,record,{today:date}).state,'published_match');
  assert.equal(planCost(offer,1,{today:date,newCustomer:true}).year,expected);
  assert.equal(planCost(offer,1,{today:date}).year,regular,'new-customer sale is not assumed');
 }
 const report=simulateSwitch({catalog,type:'plan',id:'boost',researchEvidence:research,
  scenario:{currentMonthly:80,lines:1,horizon:12,today:date,discountQualified:true}});
 assert.equal(report.chosen.serviceTotal,300);
});
test('US Mobile ended port-in intros are not modeled; regular price applies to every customer',()=>{
 for(const [id,regular] of [['usm-starter',300],['usm-premium',528]]){
  const offer=get(id),record=research.records[id];
  assert.equal(offer.promo,undefined,'ended port-in promotion must not remain in the catalog');
  assert.equal(record.publishedPromoRequirement,undefined);
  assert.equal(researchStatus(offer,record,{today:date}).state,'published_match');
  assert.equal(planCost(offer,1,{today:date}).year,regular);
  assert.equal(planCost(offer,1,{today:date,canPort:true,discountQualified:true}).year,regular);
  const base=simulateSwitch({catalog,type:'plan',id,researchEvidence:research,
   scenario:{lines:1,currentMonthly:80,horizon:12,today:date,canPort:true,discountQualified:true}});
  assert.equal(base.chosen.serviceTotal,regular);
  assert.equal(base.confidence,'indicative_not_fully_verified');
 }
});
test('Ultra 3/6/12-month prepaid options never appear as recurring intro discounts',()=>{
 for(const [id,price,annual] of [['ultra',49,588],['ultra-4',19,228]]){
  const offer=get(id),record=research.records[id];
  assert.equal(offer.promo,undefined);
  assert.equal(researchStatus(offer,record,{today:date}).state,'published_match');
  const cost=planCost(offer,1,{today:date,newCustomer:true,canPort:true});
  assert.equal(cost.year,annual);
  assert.equal(cost.upfrontDue,price);
  assert.equal(cost.promoUsed,false);
 }
 const page=renderResearchPage({catalog,ledger,research,today:date});
 assert.match(page,/multi-month prepaid/);
});
test('remaining official source records never imply autopay or customer-specific extras were fully checked',()=>{
 for(const id of ['mobilex-unlimited10','mobilex-unlimited30','fi','cc','tracfone','straighttalk']){
  const o=get(id),record=research.records[id];
  assert.equal(researchStatus(o,record,{today:date}).state,'published_match');
  assert.ok(record.unresolved.length>=3);
  assert.ok(record.sources.some(x=>x.url.startsWith('https://')));
 }
 assert.equal(get('fi').plan,'Unlimited Essentials');
 assert.equal(get('straighttalk').price,25,'regular plan excludes optional BYOP AutoPay discount');
 assert.equal(get('cc').price,20,'published AutoPay discounted rate requires confirmation');
 assert.equal(get('tracfone').price,45,'published Auto-Refill rate requires confirmation');
});
test('published non-discount pricing and fixed provider charges are independently signed and cannot be altered silently',()=>{
 for(const [id,standard,qualified] of [
  ['metro',360,305],['metro-premium',720,665],['total-max',360,305],
  ['cc',370,310],['tracfone',600,545]]){
  const p=get(id),r=research.records[id];
  assert.equal(researchStatus(p,r,{today:date}).state,'published_match',id);
  assert.equal(planCost(p,1,{today:date}).year,standard,id+' standard');
  assert.equal(planCost(p,1,{today:date,discountQualified:true}).year,qualified,id+' confirmed');
  assert.equal(researchStatus({...p,undiscountedPrice:p.undiscountedPrice+5},r,{today:date}).state,'conflict');
  assert.equal(researchStatus({...p,discountCondition:'invalid'},r,{today:date}).state,'conflict');
 }
 const cc=get('cc');
 assert.equal(planCost(cc,1,{today:date}).upfrontDue,40);
 assert.equal(planCost(cc,1,{today:date,discountQualified:true}).upfrontDue,35);
 assert.equal(researchStatus({...cc,knownMonthlyFee:0},research.records.cc,{today:date}).state,'conflict');
 assert.equal(researchStatus({...cc,knownActivationFee:0},research.records.cc,{today:date}).state,'conflict');
 assert.match(renderResearchPage({catalog,ledger,research,today:date}),/\$5\.00\/mo documented provider fees added to estimates/);
 const bad={...cc,knownMonthlyFee:0};
 assert.throws(()=>simulateSwitch({catalog:{...catalog,plans:catalog.plans.map(x=>x.id===bad.id?bad:x)},
  type:'plan',id:'cc',researchEvidence:research,scenario:{lines:1,currentMonthly:80,horizon:12,today:date}}),
  /official published-source research conflicts/i);
});
test('Total ALL ACCESS identity and first bill are published as chosen, not copied from an unrelated plan',()=>{
 const plan=get('total-all-access');
 assert.ok(plan);
 assert.equal(get('total-max-family'),undefined,'mixed-up MAX family entry was replaced');
 assert.equal(plan.plan,'Total ALL ACCESS');
 assert.equal(plan.price,60);
 assert.equal(plan.firstMonthPrice,65);
 assert.equal(plan.maxLines,1);
 assert.equal(planCost(plan,1,{today:date}).year,780);
 assert.equal(planCost(plan,1,{today:date,discountQualified:true}).year,725);
 assert.equal(planCost(plan,4,{today:date}),null);
 assert.equal(researchStatus(plan,research.records['total-all-access'],{today:date}).state,'published_match');
});

test('Metro Moto G first bill and ongoing service remain distinct source-bound amounts',()=>{
 const phone=catalog.phones.find(x=>x.id==='metro-motog');
 if(!phone){
  assert.ok(rawResearch.records['metro-motog']?.publishedEndDate,'missing Metro listing must have a documented expiry');
  return;
 }
 assert.equal(phone.planPrice,55);
 assert.equal(phone.firstMonthPlanPrice,60);
 assert.equal(researchStatus(phone,research.records['metro-motog'],{today:date}).state,'published_match');
 assert.equal(phoneCost(phone).due,60);
 assert.equal(phoneCost(phone).year,720,'AutoPay discount is not assumed');
 assert.equal(phoneCost(phone,{discountQualified:true}).year,665);
 const mismatch={...phone,firstMonthPlanPrice:65};
 assert.equal(researchStatus(mismatch,research.records['metro-motog'],{today:date}).state,'conflict');
 assert.throws(()=>simulateSwitch({catalog:{...catalog,phones:catalog.phones.map(x=>x.id===phone.id?mismatch:x)},
  type:'phone',id:phone.id,researchEvidence:research,
  scenario:{lines:1,currentMonthly:80,canPort:true,horizon:12,today:date}}),/official published-source research conflicts/i);
});
test('four unavailable handset promotions are not saleable, rankable or able to generate switch cash estimates',()=>{
 const unavailable=['cricket-razr','cricket-a37','cricket-power','cricket-motog'];
 const audit=build();
 assert.equal(audit.summary.availabilityHolds,4);
 for(const id of unavailable){
  const phone=catalog.phones.find(x=>x.id===id);
  assert.equal(phone.availability,'out_of_stock');
  assert.equal(phone.availabilityObservedOn,'2026-11-02',
    'rebuilding an audit must not refresh the original stock observation');
  assert.equal(phoneCost(phone).due,null);
  assert.equal(phoneCost(phone).year,null);
  assert.equal(phoneCost(phone).unavailable,true);
  assert.throws(()=>simulateSwitch({catalog,type:'phone',id,researchEvidence:research,
   scenario:{lines:1,currentMonthly:100,canPort:true,horizon:12,today:date}}),/out of stock/i);
  assert.ok(!rankMatches(catalog,{lines:1,canPort:true},date).phones.some(x=>x.id===id));
  if(research.records[id]){
   const record=research.records[id];
   assert.equal(record.publishedAvailability,'out_of_stock');
   assert.equal(researchStatus(phone,record,{today:date}).state,'published_match');
   assert.equal(researchStatus({...phone,availability:undefined},record,{today:date}).state,'conflict');
  }
 }
 const mint=catalog.phones.find(x=>x.id==='mint-p11');
 assert.equal(mint.bundle,12);
 assert.equal(phoneCost(mint,{newCustomer:true}).due,579);
 assert.match(mint.note,/\$399.*\$180/);
 const html=renderResearchPage({catalog,ledger,research,today:date});
 assert.match(html,/Financing priority/);
 assert.match(html,/Recheck stock at listed carrier page/);
});
test('unrelated phone offers remain not researched; official source research does not sneak into signed ledger',()=>{
 assert.equal(Object.keys(ledger.offers).length,0);
 assert.equal(researchStatus(catalog.phones[0],null,{today:date}).state,'not_researched');
 const fake=structuredClone(research);
 fake.records['missing-fake']={observedOn:date,publishedMonthly:0,sources:[]};
 assert.throws(()=>build({research:fake}),/missing offer/);
});


test('scoped advertised price recheck is fresh, bound to exact amounts, and never advances full terms or checkout',()=>{
 const offer=get('mint'),record=research.records.mint;
 assert.equal(publishedPriceRecheck(offer,record,date)?.observedOn,date);
 assert.equal(publishedPriceRecheck({...offer,billingUpfront:180},record,date),null);
 assert.equal(publishedPriceRecheck(offer,{...record,priceRecheck:{...record.priceRecheck,sourceUrl:'https://example.com/'}},date),null);
 assert.equal(publishedPriceRecheck(offer,record,'2026-12-15'),null);
 const audit=build();
 assert.equal(audit.latestPriceRecheckOn,date);
 assert.equal(audit.summary.latestPublishedPriceRechecks,reviewedPricesOnFixtureDay);
 assert.equal(audit.offers.find(x=>x.id==='mint').researchedOn,'2026-12-30');
 assert.equal(audit.summary.manuallyFullyReviewed,0);
 assert.equal(catalog.checked,'2026-12-30');
});

test('documented expired devices leave active catalog and report without breaking the audit',()=>{
 const id='metro-expiry-fixture',ends='2026-12-07',after='2026-12-08';
 const active={...catalog,phones:[...catalog.phones,{...catalog.phones.find(p=>p.id==='metro-a17'),id,ends}]};
 const evidence={...research,records:{...research.records,[id]:{...research.records['metro-a17'],publishedEndDate:ends}}};
 const {next:reduced,removed}=expireKnownOffers(active,after);
 assert.ok(removed.some(x=>x.id===id));
 assert.throws(()=>build({catalog:reduced,research:evidence,today:ends}),/references missing offer/);
 assert.ok(!build({catalog:reduced,research:evidence,today:after}).offers.some(x=>x.id===id));
 assert.doesNotMatch(renderResearchPage({catalog:reduced,ledger,research:evidence,today:after}),/data-offer-id="metro-expiry-fixture"/);
});

test('Metro extension survives the historical cutoff without claiming checkout or an inferred new date',()=>{
 const id='metro-motog',offer=catalog.phones.find(p=>p.id===id),record=rawResearch.records[id];
 if(!offer){ // A future documented expiry should not break the suite.
  assert.ok(record?.publishedEndDate);
  return;
 }
 if(record.publishedEndDate){ // Future dated replacement terms validate normally.
  assert.equal(offer.ends,record.publishedEndDate);
  return;
 }
 assert.equal(offer.ends,undefined);
 assert.ok(expireKnownOffers(catalog,'2027-01-15').next.phones.some(p=>p.id===id));
 assert.equal(publishedPriceRecheck(offer,record,date)?.observedOn,date);
 const row=build({today:date}).offers.find(x=>x.id===id);
 assert.equal(row.manualReview,'unverified');
 assert.match(offer.note,/number transfer/);
});

test('long multi-year promotions are source-bound: a changed promo conflicts and an out-of-range term is invalid',()=>{
 const offer=get('visible-pro'),record=research.records['visible-pro'];
 assert.deepEqual({price:offer.promo.price,months:offer.promo.months,req:offer.promo.req},{price:39,months:60,req:'new'});
 assert.equal(researchStatus(offer,record,{today:date}).state,'published_match');
 assert.equal(researchStatus({...offer,promo:{...offer.promo,price:29}},record,{today:date}).state,'conflict');
 assert.equal(researchStatus(offer,{...record,publishedPromoMonths:61},{today:date}).state,'invalid');
 assert.equal(planCost(offer,1,{today:date}).year,540,'new-member code is not assumed');
 assert.equal(planCost(offer,1,{today:date,newCustomer:true}).year,468);
});
test('an active intro promotion sets the first bill instead of the standard first-month charge',()=>{
 const metro=get('metro');
 assert.equal(metro.firstMonthPrice,30);
 const intro=planCost(metro,1,{today:date,newCustomer:true,discountQualified:true});
 assert.equal(intro.upfrontDue,15);
 assert.equal(intro.year,15*3+25*9);
 const standard=planCost(metro,1,{today:date,discountQualified:true});
 assert.equal(standard.upfrontDue,30);
 assert.equal(standard.year,30+25*11);
});
