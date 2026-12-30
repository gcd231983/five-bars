# Frozen catalog for tests

These files are a copy of `site/data/*.json` taken on 2026-12-30 (see
`FIXTURE_DAY` in `tests/helpers/catalog-fixture.mjs`). Behavior tests and the
browser suites read them instead of the live data, so changing a price in
`site/data/`, the daily scan, or an offer reaching its end date never breaks
the build.

Updating prices: edit `site/data/` as usual. You don't need to touch these
files; `tests/live-catalog.test.mjs` checks the live data's shape.

Refreshing the snapshot (optional, after a big catalog review):

1. `cp site/data/*.json tests/fixtures/catalog/`
2. Set `FIXTURE_DAY` and `FIXTURE_NOW` in `tests/helpers/catalog-fixture.mjs`
   to the new day.
3. Run `node --test tests/*.test.mjs` and the browser suites, and update only
   the assertions whose values really changed.
