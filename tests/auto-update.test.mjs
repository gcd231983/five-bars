import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  isExpired, expireKnownOffers, phoneCosts, readBoundedHtml,
  parseBoostCandidates, reviewBoostCandidates, offerDiff, safeSourceUrl,
} from '../scripts/auto-core.mjs';

const original = () => ({
  checked: '2026-10-29',
  plans: [
    { id: 'visible', promo: { price: 12.50, ends: '2026-10-29' }, price: 25 },
    { id: 'tello', promo: { price: 10, ends: '2026-11-09' }, price: 15 },
  ],
  phones: [
    { id: 'expired', price: 0, ends: '2026-10-31' },
    { id: 'ongoing', price: 10 },
    { id: 'future', price: 40, ends: '2027-01-31' },
  ],
});

test('strict expiration keeps an offer valid through its last advertised day', () => {
  assert.equal(isExpired('2026-11-01', '2026-11-01'), false);
  assert.equal(isExpired('2026-10-31', '2026-11-01'), true);
  assert.equal(isExpired(null, '2026-11-01'), false);
});

test('expiration rules remove only known-expired promos and phone offers', () => {
  const before = original();
  const result = expireKnownOffers(before, '2026-11-01');
  assert.equal(result.next.plans[0].promo, undefined);
  assert.equal(result.next.plans[1].promo.price, 10);
  assert.deepEqual(result.next.phones.map(p => p.id), ['ongoing', 'future']);
  assert.deepEqual(result.removed.map(p => p.id), ['expired']);
  assert.equal(before.plans[0].promo.price, 12.5, 'input not mutated');
  assert.equal(result.next.checked, '2026-10-29', 'do not fake full review');
});

test('Tello published November 9 deadline retires ONLY introductory pricing on November 10 Eastern date', () => {
  const before=original();
  const tello=before.plans.find(plan=>plan.id==='tello');
  tello.promo={price:10,months:3,req:'new',ends:'2026-11-09',
    officialDeadlineEvidence:{sourceUrl:'https://blog.tello.com/news/halloween-deal-10gb-for-10-mo-first-3-months/',observedOn:'2026-11-02'}};
  const finalDay=expireKnownOffers(before,'2026-11-09');
  assert.equal(finalDay.next.plans.find(plan=>plan.id==='tello').promo.price,10);
  const nextDay=expireKnownOffers(before,'2026-11-10');
  const saved=nextDay.next.plans.find(plan=>plan.id==='tello');
  assert.ok(saved,'never delete the standard Everyday 10GB plan');
  assert.equal(saved.price,15,'the regular rate remains $15/month');
  assert.equal(saved.promo,undefined,'expired introductory price and dated evidence removed together');
  assert.deepEqual(nextDay.changed.filter(change=>change.id==='tello').map(change=>change.field),['promo']);
  assert.equal(nextDay.removed.some(item=>item.id==='tello'),false);
  assert.ok(before.plans.find(plan=>plan.id==='tello').promo,'input remains unchanged');
});

test('Boost text yields review candidates when price, plan, and port language appear nearby', () => {
  const html = `<html><body>
  <h2>SHOP OUR DEALS</h2>
  <h2>iPHONE 16e</h2><p>$29.99 <s>$599.99</s></p><p>With our Unlimited Premium Plan and when you keep your number</p>
  <h2>Free Phones When You Switch</h2>
  <p>Get the moto g - 2026 for</p><p>$0.00 <s>$299.99</s></p><p>On our $60 Unlimited Premium Plan and keep your number.</p>
  <h3>Galaxy A17 5G</h3><p>for</p><p>$19.99 <s>$269.99</s></p><p>On our $50 Unlimited+ Plan and keep your number.</p>
  <h3>moto g play - 2026 for</h3><p>$0.00 <s>$249.99</s></p><p>On our $50 Unlimited+ Plan and keep your number.</p>
  </body></html>`;
  const deals = parseBoostCandidates(html);
  assert.equal(deals['boost-motog']?.price, 0);
  assert.equal(deals['boost-motog']?.planPrice, 60);
  assert.equal(deals['boost-a17']?.price, 19.99);
  assert.equal(deals['boost-gplay']?.price, 0);
  assert.equal(deals['boost-16e'], undefined, 'unknown plan cost, do not guess');
});

test('does not emit a candidate when listing has wrong plan or no port language', () => {
  const html = '<h3>Galaxy A17 5G</h3><p>for</p><p>$0</p><p>On our $60 Unlimited Premium Plan and keep your number.</p>';
  assert.equal(parseBoostCandidates(html)['boost-a17'], undefined);
  const html2 = '<h3>Galaxy A17 5G</h3><p>for</p><p>$0</p><p>On our $50 Unlimited+ Plan.</p>';
  assert.equal(parseBoostCandidates(html2)['boost-a17'], undefined);
});

test('all price candidates require review without changing or adding offers', () => {
  const data = { phones: [
    { id: 'boost-a17', carrier: 'Boost Mobile', port: true, planPrice: 50, price: 0, stay: 3 },
    { id: 'boost-motog', carrier: 'Boost Mobile', port: true, planPrice: 60, price: 0 },
  ] };
  const before = structuredClone(data);
  const reviews = reviewBoostCandidates(data, {
    'boost-a17': { price: 19.99, planPrice: 50 },
    'boost-motog': { price: 0, planPrice: 60 },
    'boost-gplay': { price: 500, planPrice: 50 },
  }, 'https://www.boostmobile.com/deals');
  assert.deepEqual(data, before, 'changed, unchanged, and new candidates never alter the catalog');
  assert.deepEqual(reviews.map(x => x.id), ['boost-a17', 'boost-motog', 'boost-gplay']);
  assert.ok(reviews.every(x => x.type === 'review_required' && x.verified === false));
  assert.equal(reviews[0].candidatePrice, 19.99);
  assert.equal(reviews[1].currentPrice, 0, 'unchanged price still requires review');
  assert.equal(reviews[2].currentPrice, null, 'unknown offer is not inserted');
});

test('mixed-product text cannot silently introduce an unverified promotion', () => {
  const html = '<article><h3>Galaxy A17 5G</h3><p>for $0</p><p>Requires trade-in.</p></article>' +
    '<article><h3>Unrelated handset</h3><p>On our $50 Unlimited+ Plan and keep your number.</p></article>';
  const data = { phones: [{ id: 'boost-a17', carrier: 'Boost Mobile', port: true, planPrice: 50, price: 49.99 }] };
  const before = structuredClone(data);
  const candidates = parseBoostCandidates(html);
  assert.equal(candidates['boost-a17'].price, 0, 'heuristic still sees the ambiguous text');
  const reviews = reviewBoostCandidates(data, candidates, 'https://www.boostmobile.com/deals');
  assert.deepEqual(data, before, 'ambiguous candidate cannot overwrite verified pricing');
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].verified, false);
  assert.match(reviews[0].reason, /manual review/);
});

test('scanner publishes review alerts without verified-price claims or catalog mutations', async t => {
  const fixture = await mkdtemp(join(tmpdir(), 'five-bars-scan-'));
  try {
    await mkdir(join(fixture, 'scripts'));
    await mkdir(join(fixture, 'site/data'), { recursive: true });
    for (const name of ['auto-core.mjs', 'auto-update.mjs', 'price-evidence.mjs', 'mvno-evidence.mjs', 'review-queue.mjs', 'source-research.mjs', 'alert-engine.mjs', 'source-health.mjs']) {
      await copyFile(new URL('../scripts/' + name, import.meta.url), join(fixture, 'scripts', name));
    }

    await copyFile(new URL('../site/value-core.mjs',import.meta.url),join(fixture,'site/value-core.mjs'));
    const data = {
      checked: '2026-10-29', sources: [{ name: 'Boost', url: 'https://www.boostmobile.com/deals' }],
      plans: Array.from({ length: 8 }, (_, i) => ({ id: 'plan-' + i, price: 25, url: 'https://example.com/plans' })),
      phones: Array.from({ length: 8 }, (_, i) => ({
        id: i === 0 ? 'boost-a17' : 'phone-' + i,
        price: 19.99, planPrice: 50, carrier: 'Boost Mobile', port: true,
        url: 'https://example.com/phones',
      })),
    };
    await writeFile(join(fixture, 'site/data/deals.json'), JSON.stringify(data));
    // The unchanged price must still be unverified. All fetches are local mocks.
    const html = '<html><body><h3>Galaxy A17 5G</h3><p>for $19.99</p><p>On our $50 Unlimited+ Plan and keep your number.</p></body></html>';
    t.mock.method(globalThis, 'fetch', async url => ({
      ok: true, status: 200, url, headers: new Headers({ 'content-type': 'text/html' }),
      body: new Response(html).body,
    }));
    await import(pathToFileURL(join(fixture, 'scripts/auto-update.mjs')).href);
    const saved = JSON.parse(await readFile(join(fixture, 'site/data/deals.json'), 'utf8'));
    const status = JSON.parse(await readFile(join(fixture, 'site/data/status.json'), 'utf8'));
    const proof = JSON.parse(await readFile(join(fixture, 'site/data/price-evidence.json'), 'utf8'));
    const history = JSON.parse(await readFile(join(fixture, 'site/data/price-history.json'), 'utf8'));
    const mvnoProof = JSON.parse(await readFile(join(fixture, 'site/data/mvno-evidence.json'), 'utf8'));
    const mvnoHistory = JSON.parse(await readFile(join(fixture, 'site/data/mvno-history.json'), 'utf8'));
    const queue=JSON.parse(await readFile(join(fixture,'site/data/review-queue.json'),'utf8'));
    const alertsFeed=JSON.parse(await readFile(join(fixture,'site/data/alerts.json'),'utf8'));
    assert.deepEqual(saved, data);
    assert.deepEqual(status.automaticChanges, []);
    assert.equal(status.summary.sourcesAccessBlocked,0,'mocked successful scan has no access blocks');
    assert.equal(status.summary.sourcesUnavailableFor7Days,0);
    assert.equal(status.sources[0].lastReachableAt,status.generatedAt);
    assert.equal(status.sources[0].failureReason,null);
    assert.equal(status.summary.priceCandidatesForReview, 1);
    assert.equal(proof.schema,1);
    assert.equal(proof.summary.offersChecked,1);
    assert.equal(proof.summary.headlineMatches,0,'a short headline cannot claim full price/plan proof');
    assert.equal(proof.offers['boost-a17'].fullTermsVerified,false);
    assert.equal(proof.offers['boost-a17'].state,'not_found');
    assert.deepEqual(history.offers,{},'unmatched snippets cannot create price observations');
    assert.equal(mvnoProof.summary.plansChecked,0);
    assert.deepEqual(mvnoHistory.offers,{},'fixture has no scoped MVNO plans');
    assert.equal(status.summary.mvnoHeadlineMatches,0);
    assert.equal(queue.schema,1);
    assert.equal(queue.summary.offers,16);
    assert.equal(queue.summary.withoutCurrentManualReview,16);
    assert.equal(status.summary.offersNeedingReview,queue.summary.needAttention);
    assert.equal(queue.items.length,16);
    assert.equal(alertsFeed.schema,1);
    assert.equal(alertsFeed.summary.active,0,'mocked source failures and routine missing reviews must not send owner alerts');
    assert.deepEqual(alertsFeed.events,[]);
    assert.equal(status.summary.actionablePriceAlerts,0);
    assert.equal(status.summary.pricesMatchedOnCarrierPage, undefined);
    assert.equal(status.offers['boost-a17'].state, 'source_reachable');
    assert.equal(status.offers['boost-a17'].sourceUrl,'https://example.com/phones');
    assert.equal(status.offers['boost-a17'].lastReachableAt,status.generatedAt);
    assert.equal(status.offers['boost-a17'].unavailableSince,null);
    assert.equal(status.offers['boost-a17'].priceEvidenceState,'not_found');
    assert.equal(status.summary.officialHeadlineMatches,0);
    assert.equal(status.offers['boost-a17'].reviewRequired, true);
    assert.ok(Object.values(status.offers).every(offer => offer.state !== 'price_and_plan_checked'));
    assert.ok(status.alerts.some(alert => alert.id === 'boost-a17' && alert.verified === false));
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

test('phone upfront and commitment are different; a future-service requirement is not prepaid cash', () => {
  const c = phoneCosts({ price: 49.99, planPrice: 60, stay: 3 });
  assert.ok(Math.abs(c.dueToday - 109.99) < .001);
  assert.ok(Math.abs(c.minCommitment - 229.99) < .001);
  assert.ok(Math.abs(c.firstYear - 769.99) < .001);
  assert.equal(c.firstMonthAssumed, true);
});

test('rebate does not reduce payment due at checkout; prepaid months do', () => {
  const metro = phoneCosts({ price: 99.99, rebate: 100, planPrice: 55, stay: 3 });
  assert.ok(Math.abs(metro.dueToday - 154.99) < .001);
  assert.ok(Math.abs(metro.minCommitment - 264.99) < .001);
  assert.equal(metro.netDevice, 99.99);
  const cricket = phoneCosts({ price: 29.99, planPrice: 60, prepay: 3 });
  assert.ok(Math.abs(cricket.dueToday - 209.99) < .001);
});

test('bundled services and monthly credits do not double charge included months', () => {
  assert.equal(phoneCosts({ price: 579, bundle: 12 }).firstYear, 579);
  assert.equal(phoneCosts({ price: 480, bundle: 6, planPrice: 40 }).firstYear, 720);
  assert.equal(phoneCosts({ price: 1199, planPrice: 45, credit: 20, creditMonths: 24 }).firstYear, 1739);
  assert.equal(phoneCosts({ price: 349, planPrice: null }).dueToday, null);
});

test('automatic device math withholds financing and trade-in cash totals',()=>{
 for(const offer of [
  {price:0,planPrice:80,postpaid:true,credit:25,creditMonths:36},
  {price:199.99,planPrice:null,postpaid:true}
 ]){
  const c=phoneCosts(offer);
  assert.equal(c.dueToday,null);
  assert.equal(c.minCommitment,null);
  assert.equal(c.firstYear,null);
  assert.equal(c.netDevice,null);
  assert.equal(c.financingUncertain,true);
 }
});
test('stock-unavailable device estimates are withheld rather than published as free handset cash',()=>{
 const d=phoneCosts({price:0,planPrice:60,availability:'out_of_stock'});
 assert.equal(d.dueToday,null);
 assert.equal(d.firstYear,null);
 assert.equal(d.minCommitment,null);
 assert.equal(d.unavailable,true);
});
test('catalog diff records expiry and price change, not mere last-check timestamps', () => {
  const before = original();
  const after = expireKnownOffers(before, '2026-11-01').next;
  assert.deepEqual(offerDiff(before, after), { added: [], removed: ['expired'], changed: ['visible'] });
});

test('only public HTTPS source URLs are accepted', () => {
  assert.equal(safeSourceUrl('https://www.boostmobile.com/deals'), true);
  assert.equal(safeSourceUrl('http://example.com'), false);
  assert.equal(safeSourceUrl('https://127.0.0.1/'), false);
  assert.equal(safeSourceUrl('https://user:pass@example.com'), false);
});

test('readBoundedHtml rejects oversized parsed sources but reads a bounded prefix for reachability', async () => {
  const makeResponse = (chunks, onCancel = () => {}) => ({
    body: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(Buffer.from(chunk));
        controller.close();
      },
      cancel: onCancel,
    }),
  });
  await assert.rejects(
    readBoundedHtml(makeResponse(['<html>', 'a'.repeat(200), '</html>']), { maxBytes: 100 }),
    /1\.5 MB safety limit/
  );
  let cancelled = false;
  const html = await readBoundedHtml(
    makeResponse(['<html><title>Google Fi Wireless</title>', 'b'.repeat(200), '</html>'], () => { cancelled = true; }),
    { maxBytes: 64, stopAtMax: true }
  );
  assert.equal(Buffer.byteLength(html), 64);
  assert.match(html, /Google Fi Wireless/);
  assert.equal(cancelled, true);
});
