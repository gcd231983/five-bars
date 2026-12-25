// Five Bars deterministic data helpers. No AI, APIs, or packages required.

export function easternDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now);
}

export function isExpired(date, today) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date < today;
}

export function expireKnownOffers(data, today) {
  const next = structuredClone(data);
  const removed = [];
  const changed = [];
  for (const p of next.plans) {
    if (p.promo && isExpired(p.promo.ends, today)) {
      delete p.promo;
      changed.push({ id: p.id, field: 'promo', reason: 'Published end date passed' });
    }
  }
  next.phones = next.phones.filter(p => {
    if (isExpired(p.ends, today)) {
      removed.push({ id: p.id, reason: 'Published deal end date passed' });
      return false;
    }
    return true;
  });
  return { next, removed, changed };
}

export function phoneCosts(d, options = {}) {
  if(d.listingHold)return {dueToday:null,minCommitment:null,firstYear:null,netDevice:null,
    listingHold:true,conditionalRewardsExcluded:true};
  if(d.availability==='out_of_stock')return {dueToday:null,minCommitment:null,firstYear:null,netDevice:null,
    unavailable:true,rebate:0,firstMonthAssumed:false,conditionalRewardsExcluded:true};
  const device=Number(d.price);
  const conditional=Number.isFinite(d.undiscountedPlanPrice)&&d.planDiscountCondition==='autopay';
  const plan=Number.isFinite(d.planPrice)?Number(conditional&&options.discountQualified!==true?d.undiscountedPlanPrice:d.planPrice):null;
  if(d.postpaid===true)return {dueToday:null,minCommitment:null,firstYear:null,netDevice:null,
    rebate:Math.max(0,Number(d.rebate)||0),firstMonthAssumed:false,
    conditionalRewardsExcluded:true,financingUncertain:true};
  if(d.newLineRequired===true && options.newCustomer!==true)
    return {dueToday:null,minCommitment:null,firstYear:null,netDevice:device,
      requiresNewLine:true,conditionalRewardsExcluded:true};
  const prepay=Math.max(0,Number(d.prepay)||0);
  const stay=Math.max(0,Number(d.stay)||0);
  const bundle=Math.max(0,Number(d.bundle)||0);
  const rebate=Math.max(0,Number(d.rebate)||0);
  const first=plan===null?null:(Number.isFinite(d.firstMonthPlanPrice)?Number(d.firstMonthPlanPrice):plan);
  // Rewards, credits, and conditional rebates cannot be counted as guaranteed cash.
  const prepaidMonths=Math.max(1,prepay);
  const prepaidService=Number.isFinite(d.prepaidServiceTotal)?d.prepaidServiceTotal:
    plan===null?null:first+plan*(prepaidMonths-1);
  const dueToday=bundle?device:prepaidService===null?null:device+prepaidService;
  const minCommitment=bundle?device:plan===null?null:device+prepaidService+plan*(Math.max(1,prepay,stay)-prepaidMonths);
  const firstYear=bundle?(bundle>=12?device:plan===null?null:device+plan*(12-bundle)):
    (plan===null?null:device+prepaidService+plan*(12-prepaidMonths));
  return {dueToday,minCommitment,firstYear,netDevice:device,rebate,
    firstMonthAssumed:!bundle&&!prepay,conditionalRewardsExcluded:!!(rebate||Number(d.credit)>0)};
}
function decodeHtml(html) {
  return html
    .replace(/<(script|style|noscript|svg|head)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(?:h[1-6]|p|div|li|section|article|tr)>/gi, '\n')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"').replace(/&rsquo;|&#8217;/gi, '\u2019')
    .replace(/\r/g, '').replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n');
}

// These heuristics find candidates for human review only. Nearby text may
// belong to a different product, and neither eligibility nor full terms can
// be verified from a headline. Never use these candidates to update offers.
const BOOST_RULES = [
  { id: 'boost-motog', model: /(?:get\s+the\s+)?moto\s+g\s*[-\u2013]?\s*2026\s+for\s*/i, plan: 60 },
  { id: 'boost-a17', model: /galaxy\s+a17\s+5g\s+(?:for\s*)?/i, plan: 50 },
  { id: 'boost-gplay', model: /moto\s+g\s+play\s*[-\u2013]?\s*2026\s+for\s*/i, plan: 50 },
];

export function parseBoostCandidates(html) {
  const text = decodeHtml(html);
  const prices = {};
  for (const rule of BOOST_RULES) {
    const match = rule.model.exec(text);
    if (!match) continue;
    // Nearby price, plan, and transfer language is a review lead, not proof
    // that all of those terms apply to this product.
    const snippet = text.slice(match.index + match[0].length, match.index + match[0].length + 230);
    const first = snippet.match(/^\s*\$([0-9]{1,4}(?:\.[0-9]{1,2})?)/);
    const planMatch = snippet.match(/(?:on\s+our|with\s+our)[\s\S]{0,22}?\$(\d+(?:\.\d{1,2})?)\s*(?:unlimited|plan)/i)
      || snippet.match(/on\s+our\s+\$(\d+(?:\.\d{1,2})?)[^\n]{0,50}?plan/i);
    const keepNumber = /(?:keep\s+your\s+number|when\s+you\s+switch)/i.test(snippet);
    if (!first || !planMatch || !keepNumber) continue;
    const price = Number(first[1]);
    const plan = Number(planMatch[1]);
    if (Number.isFinite(price) && price >= 0 && price <= 3000 && plan === rule.plan) {
      prices[rule.id] = { price, planPrice: plan, evidence: snippet.replace(/\s+/g, ' ').slice(0, 155) };
    }
  }
  return prices;
}

export function reviewBoostCandidates(data, scraped, sourceUrl) {
  return Object.entries(scraped).map(([id, item]) => {
    const d = data.phones.find(p => p.id === id);
    return {
      id, type: 'review_required', verified: false,
      reason: 'Unverified price candidate; product association and complete eligibility require manual review. Catalog unchanged.',
      currentPrice: d?.price ?? null,
      candidatePrice: item.price, candidatePlanPrice: item.planPrice,
      source: sourceUrl, evidence: item.evidence || null,
    };
  });
}

export function offerDiff(previous, next) {
  const before = new Map([...previous.plans, ...previous.phones].map(p => [p.id, JSON.stringify(p)]));
  const after = new Map([...next.plans, ...next.phones].map(p => [p.id, JSON.stringify(p)]));
  return {
    added: [...after.keys()].filter(k => !before.has(k)),
    removed: [...before.keys()].filter(k => !after.has(k)),
    changed: [...after.keys()].filter(k => before.has(k) && before.get(k) !== after.get(k)),
  };
}

// Do not let fetch() automatically follow an external site's HTTP redirect
// before the destination has been checked. This is important in a GitHub
// runner: public carrier URLs are not allowed to redirect to loopback,
// private services, HTTP, authenticated URLs, or nonstandard ports.
export async function fetchPublicResponse(url,{fetcher=fetch,headers={},signal,maxRedirects=5}={}){
  if(!safeSourceUrl(url))return {response:null,error:'Non-public or invalid HTTPS URL'};
  const visited=new Set();
  let target=url;
  for(let hop=0;hop<=maxRedirects;hop++){
    if(visited.has(target))return {response:null,error:'Redirect loop detected'};
    visited.add(target);
    const response=await fetcher(target,{headers,signal,redirect:'manual'});
    if(response.status>=300&&response.status<400){
      const location=response.headers?.get?.('location');
      if(!location)return {response:null,status:response.status,error:'Redirect location missing'};
      let next;
      try{next=new URL(location,target).href;}
      catch{return {response:null,status:response.status,error:'Invalid redirect location'};}
      if(!safeSourceUrl(next))
        return {response:null,status:response.status,error:'Unsafe redirect destination'};
      try{await response.body?.cancel?.();}catch{}
      target=next;
      continue;
    }
    // A transport that silently auto-followed redirects despite manual mode
    // cannot be trusted to have checked the intermediate destinations.
    if(response.url){
      let actual;
      try{actual=new URL(response.url).href;}catch{}
      if(actual!==new URL(target).href)
        return {response:null,status:response.status,error:'Unexpected auto-followed redirect'};
    }
    return {response,finalUrl:target};
  }
  return {response:null,error:'Too many redirects'};
}

// Read response body up to maxBytes. When stopAtMax is true (reachability-only
// offer link checks), stop and cancel the stream once enough prefix HTML has
// been collected instead of treating oversized carrier pages as unreachable.
export async function readBoundedHtml(response,{maxBytes=1_500_000,stopAtMax=false}={}){
  const reader=response.body?.getReader?.();
  if(!reader)throw new Error('Empty response');
  const chunks=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      const chunk=Buffer.from(value);
      size+=chunk.length;
      if(size>maxBytes){
        if(stopAtMax){
          const keep=maxBytes-(size-chunk.length);
          if(keep>0)chunks.push(chunk.subarray(0,keep));
          break;
        }
        throw new Error('Page exceeded 1.5 MB safety limit');
      }
      chunks.push(chunk);
    }
  }finally{await reader.cancel().catch(()=>{});}
  return Buffer.concat(chunks).toString('utf8');
}

export function safeSourceUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/i.test(u.hostname)) return false;
    return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname);
  } catch { return false; }
}
// Review-only signal from Visible's official public sale page.
// Match promotional wording and the code together (not a bare code in scripts,
// source metadata, navigation, or an arbitrary table price).
const VISIBLE='https://www.visible.com/m/deals';
const CODES=['BLACKFRIDAY','HOLIDAYHACK'];
export function visiblePromoCandidates(sources){
 const source=sources.find(s=>s?.url===VISIBLE&&s?.ok&&typeof s._html==='string');
 if(!source)return [];
 try{
  const final=new URL(source.finalUrl);
  if(final.protocol!=='https:'||final.origin!==new URL(VISIBLE).origin||
     !/^\/m\/deals\/?$/.test(final.pathname))return [];
 }catch{return [];}
 const text=source._html
  .replace(/<!--[\s\S]*?-->/g,' ')
  .replace(/<(head|script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
  .replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|#160|#xa0);/gi,' ').replace(/\s+/g,' ');
 return CODES.filter(code=>new RegExp('\\b(?:promo(?:tion)?\\s+code|with\\s+code|use\\s+code)\\s*:?\\s*'+code+'\\b','i').test(text))
  .map(code=>({id:'visible-promo-'+code.toLowerCase(),type:'published_promo_candidate',sourceUrl:VISIBLE,code,
    reason:'Carrier page mentioned this promotional code. Review live published terms separately; no catalog prices or checkout claims were changed.'}));
}
