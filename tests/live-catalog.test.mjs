// Checks on the LIVE catalog in site/data/. These guard the shape and
// consistency of real data without pinning any price, count or date, so a
// carrier changing a price never fails them. Behavior tests use the frozen
// copy in tests/fixtures/catalog/ instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildResearchAudit,validateRetailerEvidence} from '../scripts/source-research.mjs';
import {easternDate} from '../scripts/auto-core.mjs';

const read=name=>JSON.parse(readFileSync(new URL('../site/data/'+name,import.meta.url),'utf8'));
const catalog=read('deals.json');
const research=read('research-evidence.json');
const retailerEvidence=read('retailer-evidence.json');
const ledger=read('verifications.json');
const today=easternDate();
const offers=[...catalog.plans,...catalog.phones];
const day=/^\d{4}-\d{2}-\d{2}$/;

test('live offers have unique ids and HTTPS carrier links',()=>{
 assert.ok(catalog.plans.length>0&&catalog.phones.length>0);
 assert.equal(new Set(offers.map(o=>o.id)).size,offers.length,'offer ids must be unique');
 for(const o of offers){
  const url=new URL(o.url);
  assert.equal(url.protocol,'https:',o.id);
  assert.equal(url.username+url.password,'',o.id+' link must not carry credentials');
 }
});

test('live promotions and end dates are well formed',()=>{
 for(const p of catalog.plans){
  if(!p.promo)continue;
  assert.ok(Number.isFinite(p.promo.price)&&p.promo.price<=p.price,p.id+' intro price must not exceed the regular price');
  assert.ok(Number.isInteger(p.promo.months)&&p.promo.months>=1&&p.promo.months<=60,p.id);
  if(p.promo.ends)assert.match(p.promo.ends,day,p.id);
 }
 for(const d of catalog.phones)if(d.ends)assert.match(d.ends,day,d.id);
 assert.match(catalog.checked,day);
 assert.ok(catalog.checked<=today,'catalog review date cannot be in the future');
});

test('live research ledger matches the live catalog and is not dated in the future',()=>{
 const audit=buildResearchAudit({catalog,ledger,research,retailerEvidence,today});
 assert.equal(audit.summary.offers,offers.length);
 const ids=new Set(offers.map(o=>o.id));
 for(const [id,record] of Object.entries(research.records)){
  assert.match(record.observedOn,day,id);
  assert.ok(record.observedOn<=today,id+' research cannot be dated after today');
  for(const source of record.sources){
   const url=new URL(source.url);
   assert.equal(url.protocol,'https:',id);
  }
  if(!ids.has(id))assert.ok(record.publishedEndDate&&record.publishedEndDate<today,
   id+' is not in the catalog, so it needs a past end date to be kept as history');
 }
 for(const row of audit.offers)assert.notEqual(row.researchState,'invalid',row.id+' research record is malformed');
});

test('live retailer observations stay tied to listed offers',()=>{
 assert.doesNotThrow(()=>validateRetailerEvidence({catalog,retailerEvidence}));
});
