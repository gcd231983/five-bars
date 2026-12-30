import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script,runInNewContext} from 'node:vm';
import {
  localDay, validDay, pastEnd, offerSignature, verificationState,
  planCost, phoneCost, rankMatches, normalizeCompare, comparisonPriceOverview
} from '../site/value-core.mjs';
import {checkoutRecord} from './helpers/checkout-fixtures.mjs';

const sample = {
  plans:[
    {id:'a',carrier:'A',plan:'Starter',net:'att',price:25,unl:true,pri:true,hot:'10GB',
      family:{'2':22,'3':20},promo:{price:15,months:6,req:'port'}},
    {id:'b',carrier:'B',plan:'Unlimited',net:'vzw',price:30,unl:true,pri:false},
    {id:'c',carrier:'C',plan:'Multi',net:'multi',price:18,unl:true,
      promo:{price:10,months:3,req:'port',familyEligible:true}},
    {id:'d',carrier:'D',plan:'Single',net:'att',price:12,unl:true},
  ],
  phones:[
    {id:'p1',phone:'Phone A',carrier:'A',net:'att',price:49.99,planPrice:60,stay:3,port:true},
    {id:'p2',phone:'Phone B',carrier:'B',net:'vzw',price:0,planPrice:50,port:false},
  ]
};

test('verified annual prepay terms lose review status when amount or billing period changes',()=>{
  const before={id:'yearly',carrier:'Example',plan:'Annual 1GB',price:5,
    billingMonths:12,billingUpfront:60,priceSourceDate:'2026-11-02',
    url:'https://example.org/annual'};
  const record=checkoutRecord(before,'2026-11-02','https://example.org/annual');
  assert.equal(verificationState(before,record,'2026-11-02').status,'verified');
  assert.equal(verificationState({...before,billingUpfront:120},record,'2026-11-02').status,'changed');
  assert.equal(verificationState({...before,billingMonths:1},record,'2026-11-02').status,'changed');
  assert.equal(verificationState({...before,priceSourceDate:'2026-11-03'},record,'2026-11-03').status,'changed');
});
test('Eastern date and end-date parser use strict calendar days',()=>{
  assert.equal(localDay(new Date('2026-11-02T01:47:36Z')),'2026-11-01');
  assert.equal(validDay('2026-02-29'),false);
  assert.equal(validDay('2028-02-29'),true);
  assert.equal(validDay('2026-11-01'),true);
  assert.equal(pastEnd('2026-10-31','2026-11-01'),true);
  assert.equal(pastEnd('2026-11-01','2026-11-01'),false);
});

test('expired Tello intro cannot be signed after deadline while the $15 plan remains independently reviewable',()=>{
 const offer={id:'tello',carrier:'Tello',plan:'Everyday 10GB',price:15,promo:{price:10,months:3,req:'new',ends:'2026-11-09'},url:'https://tello.com/buy/custom_plans'};
 const lastDay=checkoutRecord(offer,'2026-11-09',offer.url);
 assert.equal(verificationState(offer,lastDay,'2026-11-09').status,'verified');
 const after=checkoutRecord(offer,'2026-11-10',offer.url);
 assert.equal(verificationState(offer,after,'2026-11-10').status,'unverified');
 const regular={...offer,promo:undefined};
 assert.equal(verificationState(regular,checkoutRecord(regular,'2026-11-10',regular.url),'2026-11-10').status,'verified');
});
test('Tello intro cannot be signed after expiration; regular plan remains reviewable',()=>{
 const offer={id:'tello',carrier:'Tello',plan:'Everyday 10GB',price:15,promo:{price:10,months:3,req:'new',ends:'2026-11-09'},url:'https://tello.com/buy/custom_plans'};
 const finalDay=checkoutRecord(offer,'2026-11-09',offer.url);
 assert.equal(verificationState(offer,finalDay,'2026-11-09').status,'verified');
 const expired=checkoutRecord(offer,'2026-11-10',offer.url);
 assert.equal(verificationState(offer,expired,'2026-11-10').status,'unverified');
 const regular={...offer,promo:undefined};
 assert.equal(verificationState(regular,checkoutRecord(regular,'2026-11-10',regular.url),'2026-11-10').status,'verified');
});
test('unreviewed offers never acquire a verified label from link checks',()=>{
  const offer=sample.plans[0];
  assert.equal(verificationState(offer,undefined,'2026-11-01').status,'unverified');
  assert.equal(verificationState(offer,{scope:'link_reachable'},'2026-11-01').status,'unverified');
});
test('manual full-terms verification requires matching exact terms and a fresh date',()=>{
  const offer=sample.plans[0];
  const r=checkoutRecord(offer,'2026-10-25','https://example.com/offer');
  assert.equal(verificationState(offer,r,'2026-11-01').status,'verified');
  assert.equal(verificationState({...offer,price:26},r,'2026-11-01').status,'changed');
  assert.equal(verificationState(offer,r,'2026-11-20').status,'stale');
  assert.equal(verificationState(offer,{...r,verifiedAt:'2026-11-20'},'2026-11-01').status,'unverified');
  assert.equal(verificationState(offer,{...r,evidenceUrl:'http://example.com'},'2026-11-01').status,'unverified');
});
test('a URL and attestation alone cannot create a scenario-specific verified label',()=>{
 const offer=sample.plans[0];
 const minimal={scope:'full_terms',signature:offerSignature(offer),verifiedAt:'2026-11-02',
  evidenceUrl:'https://example.org/offer'};
 assert.equal(verificationState(offer,minimal,'2026-11-02').status,'unverified');
 const complete=checkoutRecord(offer,'2026-11-02','https://example.org/offer');
 assert.equal(verificationState(offer,complete,'2026-11-02').status,'verified');
 assert.match(verificationState(offer,complete,'2026-11-02').label,/checkout scenario/);
 const forged={...complete,checkout:{...complete.checkout,checks:{
  ...complete.checkout.checks,all_mandatory_taxes_and_carrier_fees:false}}};
 assert.equal(verificationState(offer,forged,'2026-11-02').status,'unverified');
 const PII={...complete,checkout:{...complete.checkout,accountNumber:'123456789'}};
 assert.equal(verificationState(offer,PII,'2026-11-02').status,'unverified');
 const wrongLines={...complete,checkout:{...complete.checkout,lineCount:6}};
 assert.equal(verificationState(offer,wrongLines,'2026-11-02').status,'unverified');
});
test('family discount is not silently multiplied across every line',()=>{
  const cost=planCost(sample.plans[0],2,{today:'2026-11-01'});
  assert.equal(cost.promoUsed,false);
  assert.equal(cost.promoFamilyUnconfirmed,true);
  assert.equal(cost.monthTotal,44);
  assert.equal(cost.year,528);
  const solo=planCost(sample.plans[0],1,{today:'2026-11-01',canPort:true});
  assert.equal(solo.promoUsed,true);
  assert.equal(solo.year,240);
  const confirmed=planCost({...sample.plans[0],promo:{price:15,months:6,familyEligible:true}},2,{today:'2026-11-01',canPort:true});
  assert.equal(confirmed.year,444);
});
test('documented provider fees and conditional payment discounts are counted without inventing unknown taxes',()=>{
 const plan={id:'cc',carrier:'Consumer Cellular',plan:'1GB',price:20,
  undiscountedPrice:25,discountCondition:'autopay_ebilling',
  knownMonthlyFee:5,knownActivationFee:10,maxLines:1};
 const defaultCost=planCost(plan,1,{today:'2026-11-02'});
 assert.equal(defaultCost.monthTotal,30);
 assert.equal(defaultCost.regularMonthTotal,30);
 assert.equal(defaultCost.upfrontDue,40);
 assert.equal(defaultCost.year,370);
 assert.equal(defaultCost.knownMonthlyFeeTotal,5);
 assert.equal(defaultCost.knownActivationFeeTotal,10);
 assert.equal(defaultCost.conditionalDiscountUnconfirmed,true);
 const confirmed=planCost(plan,1,{today:'2026-11-02',discountQualified:true});
 assert.equal(confirmed.monthTotal,25);
 assert.equal(confirmed.upfrontDue,35);
 assert.equal(confirmed.year,310);
 assert.equal(confirmed.conditionalDiscountUnconfirmed,false);
 const before={...plan,url:'https://www.consumercellular.com/shopping/choose/plan'};
 const record=checkoutRecord(before,'2026-11-02',before.url);
 assert.equal(verificationState(before,record,'2026-11-02').status,'verified');
 assert.equal(verificationState({...before,knownMonthlyFee:0},record,'2026-11-02').status,'changed');
 assert.equal(verificationState({...before,discountCondition:'autopay'},record,'2026-11-02').status,'changed');
 const catalog={plans:[plan],phones:[]};
 const unconfirmed=rankMatches(catalog,{lines:1},'2026-11-02');
 assert.equal(unconfirmed.plans[0].year,370);
 assert.ok(unconfirmed.messages.some(x=>x.includes('AutoPay')));
 const qualified=rankMatches(catalog,{lines:1,discountQualified:true},'2026-11-02');
 assert.equal(qualified.plans[0].year,310);
});
test('new-customer discount needs active confirmation in shared calculator and guided finder',()=>{
 const p={id:'new',carrier:'New Mobile',plan:'New only',net:'att',price:25,unl:true,
  promo:{price:10,months:6,req:'new'}};
 const normal=planCost(p,1,{today:'2026-11-02'});
 assert.equal(normal.promoUsed,false);
 assert.equal(normal.year,300);
 assert.equal(normal.promoSuppressedForNotNew,true);
 const eligible=planCost(p,1,{today:'2026-11-02',newCustomer:true});
 assert.equal(eligible.promoUsed,true);
 assert.equal(eligible.year,210);
 const catalog={plans:[p],phones:[]};
 const defaultRank=rankMatches(catalog,{network:'att',lines:1},'2026-11-02');
 assert.equal(defaultRank.plans[0].year,300);
 assert.ok(defaultRank.messages.some(x=>x.includes('New-customer introductory discounts')));
 const newRank=rankMatches(catalog,{network:'att',lines:1,newCustomer:true},'2026-11-02');
 assert.equal(newRank.plans[0].year,210);
});
test('port-in prices and phone promotions cannot rank as available without positive eligibility confirmation',()=>{
 const portPlan=sample.plans[0],promoPhone=sample.phones[0];
 const base=planCost(portPlan,1,{today:'2026-11-02'});
 assert.equal(base.year,300);
 assert.equal(base.promoUsed,false);
 assert.equal(base.promoSuppressedForUnconfirmedPort,true);
 const confirmed=planCost(portPlan,1,{today:'2026-11-02',canPort:true});
 assert.equal(confirmed.promoUsed,true);
 assert.equal(confirmed.year,240);
 const contradictory=planCost(portPlan,1,{today:'2026-11-02',canPort:true,cannotPort:true});
 assert.equal(contradictory.year,300);
 const catalog={plans:[portPlan],phones:[promoPhone]};
 const unconfirmed=rankMatches(catalog,{network:'att',lines:1},'2026-11-02');
 assert.equal(unconfirmed.plans[0].year,300);
 assert.equal(unconfirmed.phones.length,0);
 assert.ok(unconfirmed.messages.some(x=>x.includes('Port-in introductory discounts')));
 assert.ok(unconfirmed.messages.some(x=>x.includes('Port-in-only phone promotions')));
 const eligible=rankMatches(catalog,{network:'att',lines:1,canPort:true},'2026-11-02');
 assert.equal(eligible.plans[0].year,240);
 assert.deepEqual(eligible.phones.map(x=>x.id),[promoPhone.id]);
 const denied=rankMatches(catalog,{network:'att',lines:1,canPort:true,cannotPort:true},'2026-11-02');
 assert.equal(denied.plans[0].year,300);
 assert.equal(denied.phones.length,0);
 const html=readFileSync(new URL('../site/index.html',import.meta.url),'utf8');
 const fn=html.match(/^function planCalc\(p\)\{[\s\S]*?^\}/m)?.[0];
 assert.ok(fn);
 const c=(t)=>runInNewContext(fn+';planCalc(p);',{p:portPlan,state:{lines:1,t},endInfo:()=>null});
 assert.equal(c({}).year,300);
 assert.equal(c({canport:true}).year,240);
 assert.equal(c({canport:true,noport:true}).year,300);
});
test('ultra multi-month promotional equivalents are not used as monthly payments',()=>{
 const catalog=JSON.parse(readFileSync(new URL('./fixtures/catalog/deals.json',import.meta.url),'utf8'));
 const unlimited=catalog.plans.find(x=>x.id==='ultra'), four=catalog.plans.find(x=>x.id==='ultra-4');
 assert.equal(unlimited.promo,undefined);
 assert.equal(four.promo,undefined);
 assert.equal(planCost(unlimited,1,{today:'2026-11-02',newCustomer:true}).year,588);
 assert.equal(planCost(four,1,{today:'2026-11-02',newCustomer:true}).year,228);
 assert.equal(planCost(unlimited,1,{today:'2026-11-02'}).upfrontDue,49);
 assert.equal(planCost(four,1,{today:'2026-11-02'}).upfrontDue,19);
});
test('unknown family rates are extrapolations, never called confirmed',()=>{
  const c=planCost(sample.plans[3],3,{today:'2026-11-01'});
  assert.equal(c.estimatedFamilyPrice,true);
  assert.equal(c.familyKnown,false);
  assert.equal(c.year,432);
});
test('expired promos are excluded from current plan costs',()=>{
  const c=planCost({...sample.plans[0],promo:{price:1,months:12,ends:'2026-10-31'}},1,{today:'2026-11-01'});
  assert.equal(c.promoUsed,false);
  assert.equal(c.year,300);
});
test('phone costs separate first-payment estimate and future commitment',()=>{
  const c=phoneCost(sample.phones[0]);
  assert.ok(Math.abs(c.due-109.99)<.001);
  assert.ok(Math.abs(c.commitment-229.99)<.001);
  assert.ok(Math.abs(c.year-769.99)<.001);
});
test('conditional future rewards never lower guaranteed phone cashflow and differing first-month service counts once',()=>{
  const m={price:99.99,planPrice:50,firstMonthPlanPrice:55,stay:3,rebate:100};
  const core=phoneCost(m);
  assert.equal(core.due,154.99);
  assert.equal(core.commitment,254.99);
  assert.equal(core.year,704.99);
  assert.equal(core.netDevice,99.99);
  assert.equal(core.conditionalRewardsExcluded,true);
  const annual=phoneCost({price:0,planPrice:35,firstMonthPlanPrice:40});
  assert.equal(annual.due,40);
  assert.equal(annual.year,425);
  const prepaid=phoneCost({price:0,planPrice:60,prepay:3});
  assert.equal(prepaid.due,180);
  assert.equal(prepaid.year,720);
});
test('out-of-stock device offers withhold pricing and cannot be placed in a valid recommendation shortlist',()=>{
 const stock={id:'gone',carrier:'Cricket',phone:'Promo',net:'att',price:0,planPrice:60,
  port:true,availability:'out_of_stock',availabilityObservedOn:'2026-11-02'};
 assert.equal(phoneCost(stock).due,null);
 assert.equal(phoneCost(stock).year,null);
 assert.equal(phoneCost(stock).unavailable,true);
 const found=rankMatches({plans:[],phones:[stock]}, {lines:1,canPort:true},'2026-11-02');
 assert.equal(found.phoneMatches,0);
 assert.ok(found.messages.some(x=>x.includes('out of stock')));
 const reviewed=checkoutRecord(stock,'2026-11-02','https://cricketwireless.com/shop');
 assert.equal(verificationState(stock,reviewed,'2026-11-02').status,'unverified',
   'a sold-out handset cannot be certified from a generic manual statement');
 assert.equal(verificationState({...stock,availability:undefined},reviewed,'2026-11-02').status,'changed');
});
test('unquoted financed-device promotions never return zero checkout or twelve-month cash',()=>{
 for(const offer of [
  {id:'v',carrier:'Verizon',phone:'Premium',net:'vzw',price:0,planPrice:80,postpaid:true},
  {id:'a',carrier:'AT&T',phone:'Upgrade',net:'att',price:0,planPrice:null,postpaid:true},
  {id:'t',carrier:'T-Mobile',phone:'Trade',net:'tmo',price:199.99,planPrice:105,postpaid:true}
 ]){
  const c=phoneCost(offer);
  assert.equal(c.due,null);
  assert.equal(c.year,null);
  assert.equal(c.commitment,null);
  assert.equal(c.netDevice,null);
  assert.equal(c.financingUncertain,true);
 }
 const retail={id:'full',carrier:'Visible',phone:'iPhone 18 Pro',net:'vzw',
  price:1199,planPrice:45,credit:20,creditMonths:24,fullRetailRequired:true};
 assert.equal(phoneCost(retail).due,1244);
 assert.equal(phoneCost(retail).year,1739);
 const reviews=checkoutRecord(retail,'2026-11-02','https://visible.com/m/deals');
 assert.equal(verificationState(retail,reviews,'2026-11-02').status,'verified');
 assert.equal(verificationState({...retail,fullRetailRequired:false},reviews,'2026-11-02').status,'changed');
 const mixed={plans:[],phones:[retail,{id:'financed',carrier:'AT&T',phone:'Trade',net:'att',price:0,planPrice:80,postpaid:true}]};
 const found=rankMatches(mixed,{lines:1},'2026-11-02');
 assert.equal(found.phones[0].id,'full');
 assert.equal(found.phones[1].cost.financingUncertain,true);
 assert.equal(found.phones[1].year,null);
});
test('guided matching respects network, budget, port-in and needs',()=>{
  const r=rankMatches(sample,{lines:1,network:'att',budget:30,cannotPort:true,priority:true,hotspot:true},'2026-11-01');
  assert.deepEqual(r.plans.map(x=>x.id),['a']);
  assert.equal(r.plans[0].cost.promoUsed,false);
  assert.deepEqual(r.phones.map(x=>x.id),[]);
});
test('household matching puts known multi-line pricing ahead of estimates',()=>{
  const r=rankMatches(sample,{lines:3,network:'att'},'2026-11-01');
  assert.deepEqual(r.plans.slice(0,2).map(x=>x.id),['a','d']);
  assert.equal(r.plans[1].cost.estimatedFamilyPrice,true);
  assert.ok(r.messages.some(x=>x.includes('one-line')));
  assert.ok(r.messages.some(x=>x.includes('Introductory')));
});
test('existing page calculator agrees with core and refuses unconfirmed family intro pricing',()=>{
  const html=readFileSync(new URL('../site/index.html',import.meta.url),'utf8');
  const source=html.match(/^function planCalc\(p\)\{[\s\S]*?^\}/m)?.[0];
  assert.ok(source,'page calculator must exist');
  const plan=sample.plans[0];
  const browser=runInNewContext(source+'; planCalc(p);',{
    p:plan,state:{lines:2,t:{}},endInfo:()=>null
  });
  const core=planCost(plan,2,{today:'2026-11-01'});
  assert.equal(browser.year,core.year);
  assert.equal(browser.live,false);
  assert.equal(browser.promoFamilyUnconfirmed,true);
});

test('free-only handset filter does not mistake delayed rebates for no upfront device cost',()=>{
  const html=readFileSync(new URL('../site/index.html',import.meta.url),'utf8');
  const source=html.match(/^function phoneVisible\(d\)\{[\s\S]*?^\}/m)?.[0];
  assert.ok(source,'page phone filter exists');
  const check=d=>runInNewContext(source+'; phoneVisible(d);',{
    d,state:{net:'any',t:{free:true}},endInfo:()=>null
  });
  assert.equal(check({net:'att',price:99.99,rebate:100,postpaid:false}),false);
  assert.equal(check({net:'att',price:0,postpaid:true}),false);
  assert.equal(check({net:'att',price:0,postpaid:false}),true);
});
test('multi-line finder never claims handset prices fit an unknown family budget',()=>{
  const r=rankMatches(sample,{lines:2,network:'any',budget:100},'2026-11-01');
  assert.ok(r.messages.some(x=>x.includes('budget is not applied')));
});

test('comparison refuses mixed types, repeated IDs, and more than 3 entries',()=>{
  const entries=normalizeCompare([{type:'plan',id:'a'},{type:'plan',id:'a'},{type:'phone',id:'p1'},
    {type:'plan',id:'b'},{type:'plan',id:'c'},{type:'plan',id:'d'}],sample);
  assert.deepEqual(entries,[{type:'plan',id:'a'},{type:'plan',id:'b'},{type:'plan',id:'c'}]);
  assert.deepEqual(normalizeCompare([{type:'phone',id:'p2'},{type:'phone',id:'none'}],sample),[{type:'phone',id:'p2'}]);
});
test('new HTML keeps legacy JS parseable and exposes accessible finder/compare panels',()=>{
  const html=readFileSync(new URL('../site/index.html',import.meta.url),'utf8');
  const match=html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match);
  new Script(match[1]);
  for (const label of ['finder','compare']) {
    assert.match(html,new RegExp('id="t-'+label+'"'));
    assert.match(html,new RegExp('id="p-'+label+'"'));
    assert.match(html,new RegExp('aria-controls="p-'+label+'"'));
  }
  assert.match(html,/value-ui\.mjs/);
  assert.match(html,/data-verification/);
  assert.match(html,/Five Bars \| Find a better phone plan/);
  assert.doesNotMatch(html,/and want a free phone/);
});
test('pure client-side UI file contains no AI API or paid service dependency',()=>{
  const js=readFileSync(new URL('../site/value-ui.mjs',import.meta.url),'utf8');
  new Script(js.replace(/^import\s*\{[\s\S]*?\}\s*from\s*'\.\/value-core\.mjs';/m,'')
    .replace(/^import\s*\{reportLink\}\s*from\s*'\.\/report-core\.mjs';/m,''));
  assert.doesNotMatch(js,/anthropic|openai\.com|api\.key|claude\.use/i);
  assert.match(js,/aria-live="polite"/);
  assert.match(js,/localStorage/);
});
test('verification records are human-maintained and never populated by the source scanner',()=>{
  const r=JSON.parse(readFileSync(new URL('./fixtures/catalog/verifications.json',import.meta.url),'utf8'));
  assert.equal(r.schema,1);
  assert.ok(r.offers && !Array.isArray(r.offers) && typeof r.offers === 'object');
  const scanner=readFileSync(new URL('../scripts/auto-update.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(scanner,/writeJson\(manualReviewsFile|writeFile\(manualReviewsFile|review-offer\.mjs/);
  assert.match(scanner,/json\(manualReviewsFile/,'the scanner may read manual evidence without modifying it');
});

test('US Mobile port-in promos require separately confirmed AutoPay, preserving the regular price otherwise',()=>{
 const catalog=JSON.parse(readFileSync(new URL('./fixtures/catalog/deals.json',import.meta.url),'utf8'));
 for(const [id,promoPrice,regular] of [['usm-starter',15,25],['usm-premium',25,44]]){
  const real=catalog.plans.find(p=>p.id===id);
  assert.ok(real,id+' must exist');
  // Fixture: the real port-in intro ended Nov 30, 2026; keep the AutoPay+port rule covered.
  const offer={...real,promo:{price:promoPrice,months:6,req:'port',autopayRequired:true,
   text:'Fixture port-in promotion with AutoPay. Confirm at checkout'}};
  assert.equal(offer.promo.autopayRequired,true);
  assert.equal(offer.promo.req,'port');
  assert.equal(planCost(offer,1,{today:'2026-11-06',canPort:true}).nowPerLine,regular);
  assert.equal(planCost(offer,1,{today:'2026-11-06',discountQualified:true}).nowPerLine,regular);
  const blocked=planCost(offer,1,{today:'2026-11-06',canPort:true});
  assert.equal(blocked.promoUsed,false);
  assert.equal(blocked.promoSuppressedForUnconfirmedAutopay,true);
  const allowed=planCost(offer,1,{today:'2026-11-06',canPort:true,discountQualified:true});
  assert.equal(allowed.promoUsed,true);
  assert.equal(allowed.nowPerLine,promoPrice);
  assert.equal(allowed.regularPerLine,regular);
  assert.equal(allowed.year,promoPrice*6+regular*6);
  const finder=rankMatches({plans:[offer],phones:[]},{network:'multi',lines:1,canPort:true},'2026-11-06');
  assert.equal(finder.plans[0].cost.promoUsed,false);
  assert.ok(finder.messages.some(m=>m.includes('AutoPay-required introductory')));
 }
});

test('price-only comparison reports lowest selected estimate without mistaking it for best plan',()=>{
 const catalog=JSON.parse(readFileSync(new URL('./fixtures/catalog/deals.json',import.meta.url),'utf8'));
 const names=['cc','cricket-supreme','tello-power'];
 const choices=names.map(id=>catalog.plans.find(plan=>plan.id===id));
 assert.ok(choices.every(Boolean));
 const result=comparisonPriceOverview('plan',choices,1,{},'2026-11-06');
 assert.deepEqual(result,{lowest:240,highest:720,range:480,cheapestIndices:[2],tied:false});
 assert.equal(planCost(choices[0],1,{today:'2026-11-06'}).knownActivationFeeTotal,10,
   'Consumer Cellular model includes a one-time published activation fee');
 assert.equal(planCost(choices[0],1,{today:'2026-11-06'}).monthTotal,30,
   'Known recurring carrier fees are already in the monthly estimate');
 assert.equal(comparisonPriceOverview('plan',choices,2,{},'2026-11-06'),null,
   'Do not name a winning quote when any selected offer is single-line-only');
 const unknown=[{price:15},{price:20}];
 assert.equal(comparisonPriceOverview('plan',unknown,2,{},'2026-11-06'),null,
   'Do not rank extrapolated multi-line prices as confidently comparable');
 const tied=comparisonPriceOverview('plan',[{price:20},{price:20}],1,{},'2026-11-06');
 assert.deepEqual(tied.cheapestIndices,[0,1]);
 assert.equal(tied.tied,true);
});
test('price-only comparison withholds ranking for financing, expired and held handsets',()=>{
 const a={price:0,planPrice:60,stay:3,prepay:0};
 const b={price:20,planPrice:50,stay:3,prepay:0};
 assert.ok(comparisonPriceOverview('phone',[a,b],1,{},'2026-11-06'));
 assert.equal(comparisonPriceOverview('phone',[{...a,postpaid:true},b],1,{},'2026-11-06'),null);
 assert.equal(comparisonPriceOverview('phone',[{...a,listingHold:true},b],1,{},'2026-11-06'),null);
 assert.equal(comparisonPriceOverview('phone',[{...a,ends:'2026-11-05'},b],1,{},'2026-11-06'),null);
 assert.equal(comparisonPriceOverview('phone',[{...a,availability:'out_of_stock'},b],1,{},'2026-11-06'),null);
});


test('Finder gives shoppers all 38 plans and unlimited-only results beyond the top five',()=>{
 const catalog=JSON.parse(readFileSync(new URL('./fixtures/catalog/deals.json',import.meta.url),'utf8'));
 const all=rankMatches(catalog,{lines:1,dataPreference:'any'},'2026-11-06');
 assert.equal(catalog.plans.length,38);
 assert.equal(all.planMatches,38);
 assert.equal(all.plans.length,38,'Core must not truncate before the Show all button');
 const unlimited=rankMatches(catalog,{lines:1,dataPreference:'unlimited'},'2026-11-06');
 assert.equal(unlimited.planMatches,24);
 assert.equal(unlimited.plans.length,24);
 assert.ok(unlimited.plans.every(({offer})=>offer.unl===true),
  'No 1GB or 5GB limited plan can appear in unlimited results');
 assert.ok(unlimited.plans.some(({offer})=>offer.id==='cricket-supreme'));
 const limited=rankMatches(catalog,{lines:1,dataPreference:'limited'},'2026-11-06');
 assert.equal(limited.planMatches,14);
 assert.ok(limited.plans.every(({offer})=>offer.unl!==true));
 const withBudget=rankMatches(catalog,{lines:1,dataPreference:'unlimited',budget:15},'2026-11-06');
 assert.ok(withBudget.plans.every(({offer})=>offer.unl===true));
 assert.ok(withBudget.planMatches<=unlimited.planMatches);
});
test('Finder returns every eligible phone match without a hidden five-item ceiling',()=>{
 const catalog=JSON.parse(readFileSync(new URL('./fixtures/catalog/deals.json',import.meta.url),'utf8'));
 const ranked=rankMatches(catalog,{lines:1,newCustomer:true,canPort:true},'2026-11-06');
 assert.equal(ranked.phones.length,ranked.phoneMatches);
 assert.ok(ranked.phones.length>5);
 assert.equal(new Set(ranked.phones.map(p=>p.id)).size,ranked.phoneMatches);
});
