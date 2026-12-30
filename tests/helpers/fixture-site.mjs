// Serve the browser suites from frozen catalog data instead of the live
// files, so a price change, the daily scan or the passing of an offer's end
// date never breaks them. Code (HTML, CSS, modules) still comes from the site
// or release being tested; only data and the pages generated from data are
// swapped. The browsers also run on a clock fixed at FIXTURE_NOW.
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {FIXTURE_DAY,FIXTURE_NOW,hasFixture,readFixture} from './catalog-fixture.mjs';
import {renderResearchPage} from '../../scripts/source-research.mjs';
import {assessReadiness,renderReadiness} from '../../scripts/launch-readiness.mjs';
import {GUIDES,renderGuide,renderHub} from '../../scripts/comparison-pages.mjs';

export {FIXTURE_DAY,FIXTURE_NOW};
export const fixtureData=name=>readFixture(name);

function inputs(){
 return {
  catalog:readFixture('deals.json'),ledger:readFixture('verifications.json'),
  research:readFixture('research-evidence.json'),retailerEvidence:readFixture('retailer-evidence.json'),
  status:readFixture('status.json'),mvnoEvidence:readFixture('mvno-evidence.json')
 };
}
const generated={
 'source-research.html':d=>renderResearchPage({...d,today:FIXTURE_DAY}),
 'launch-readiness.html':d=>renderReadiness(assessReadiness({...d,today:FIXTURE_DAY})),
 'carrier-comparisons.html':d=>renderHub(d),
 ...Object.fromEntries(GUIDES.map(g=>['compare/'+g.slug+'.html',d=>renderGuide(g,d,{today:FIXTURE_DAY})]))
};

// A release stamps ?v=<hash> on local CSS and modules; do the same for pages
// rendered here so release checks still see one version everywhere.
async function stamp(html,site){
 let version=null;
 try{version=JSON.parse(await readFile(join(site,'release.json'),'utf8')).contentHash;}catch{}
 if(!version)return html;
 return html.replace(/\b(href|src)=(["'])([^"':?#]+\.(?:css|m?js))\2/g,(_,attr,q,url)=>attr+'='+q+url+'?v='+version+q);
}

// Returns {body,type} for a path served from fixtures, or null to fall back
// to the real file.
export async function fixtureResponse(pathname,site){
 const path=pathname.replace(/^\/+/,'');
 const data=path.match(/^data\/([a-z0-9-]+\.json)$/);
 if(data&&hasFixture(data[1]))
  return {body:JSON.stringify(readFixture(data[1])),type:'application/json; charset=utf-8'};
 if(generated[path])
  return {body:await stamp(generated[path](inputs()),site),type:'text/html; charset=utf-8'};
 return null;
}

// Every browser context starts on the fixture clock. Pass {fixtureClock:false}
// to a context that installs its own clock.
export function fixtureBrowser(browser){
 const newContext=browser.newContext.bind(browser);
 browser.newContext=async(options={})=>{
  const {fixtureClock=true,...rest}=options;
  const context=await newContext(rest);
  if(fixtureClock)await context.clock.install({time:new Date(FIXTURE_NOW)});
  return context;
 };
 return browser;
}
