// Frozen copy of the catalog and evidence files, taken on FIXTURE_DAY.
//
// Behavior tests read these files instead of site/data/, so a real price
// change or the daily scan never breaks them. To refresh the snapshot after a
// deliberate catalog review, copy site/data/*.json here, set FIXTURE_DAY to
// that day and update any test that pins a value which really changed.
// Checks on the live catalog itself live in tests/live-catalog.test.mjs.
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export const FIXTURE_DAY='2026-12-30';
// Mid-afternoon Eastern on the fixture day, after the day's scans.
export const FIXTURE_NOW='2026-12-30T20:00:00Z';
export const FIXTURE_DIR=fileURLToPath(new URL('../fixtures/catalog/',import.meta.url));
export const fixtureUrl=name=>new URL('../fixtures/catalog/'+name,import.meta.url);
export const hasFixture=name=>/^[a-z0-9-]+\.json$/.test(name)&&existsSync(fixtureUrl(name));
export const readFixture=name=>JSON.parse(readFileSync(fixtureUrl(name),'utf8'));
