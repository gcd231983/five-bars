// Fixed-date behavior tests exercise current listed offers without replaying
// archived rows into an earlier clock. Unexpected missing evidence still fails.
import {easternDate,isExpired} from '../../scripts/auto-core.mjs';

export function activeResearchFixture(catalog,research,today=easternDate()){
 const ids=new Set([...catalog.plans,...catalog.phones].map(o=>o.id));
 return {...research,records:Object.fromEntries(Object.entries(research.records).filter(([id,row])=>
  ids.has(id)||row.kind!=='phone'||!isExpired(row.publishedEndDate,today)))};
}
