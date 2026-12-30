# Site Brief: Five Bars

Tags: (given) from Gian, (from reference) from the live site or memory, (assumed) decided here.

## 1. The one-liner  [Critical]
A site for US phone shoppers that helps them find a cheaper plan or a fair phone deal and see the real first-year cost before they switch. (from reference)

## 2. Subject & organization  [Critical]
- Name: Five Bars, fivebars.info (given)
- What it does: compares prepaid and MVNO plans and phone deals, ranked by estimated 12-month cost, rechecked against carrier sites. (from reference)
- What makes it different: ranks by real yearly cost, not teaser prices; independent, no paid placement; run by a telecom engineer. (from reference)
- Existing site: https://fivebars.info/ (given)

## 3. Audience  [Critical]
- Primary visitor: someone paying too much for phone service, often on a big-three postpaid plan, comparing on a phone. (assumed)
- Arrives knowing: their current bill, roughly which network works where they live. Not MVNO jargon. (assumed)
- Devices: mostly phone. (assumed)
- Accessibility: plain language, large tap targets, strong contrast. (assumed)

## 4. Goal of the site  [Critical]
- Primary action: find a plan that fits, then open it on the carrier's site. (from reference)
- Secondary: compare up to three offers, read a buying guide, check satellite texting. (from reference)
- Later goal: affiliate or ad revenue, and building Gian's authority in the phone industry. (given)

## 5. Pages & content  [High]
Keep every existing page and URL (home finder, buying guides, carrier pages, comparisons, articles, satellite checker). Real data and copy exist; the daily update must keep working. (given)

## 6. References  [High]
| # | Reference | Take | Leave |
|---|-----------|------|-------|
| 1 | bestphoneplans.net (given) | Filterable rankings, plain plan facts up front | Ad clutter |
| 2 | Current Five Bars dark theme (from reference) | Dark teal palette, five-bar mark, Archivo type | Shouty all-caps eyebrows, a colored half-headline, a different font on the guide pages |

## 7. Brand assets  [High]
- Logo: five ascending teal bars (`five-bars-mark.svg`). Keep. (from reference)
- Colors: deep navy-teal background, bright teal accent, amber highlight. Keep the family. (from reference)
- Fonts: Archivo (variable width). Use it on every page. (assumed)

## 8. Visual direction  [High]
- Feels like: trustworthy, plain, quick. (assumed)
- Must not feel like: salesy, cluttered, generic deal site. (assumed)
- Dark theme. Content-rich but calm. Type and data, no stock photos. Subtle motion only. (from reference)

## 9. Voice  [Nice]
Plain, calm, specific numbers. Sentence case. No "unlock" or "elevate". (assumed)

## 10. Technical  [Nice]
Static GitHub Pages site; daily no-AI workflow rebuilds data pages; Playwright browser tests guard behavior. SEO keywords: cheap phone plans, prepaid plans, MVNO, free phone deals, family plans. (from reference)

## 11. Constraints & deal-breakers  [High]
- No change to prices, data files or the daily update. (given)
- Keep URLs, the dark guide background and existing page structure so tests and search rankings hold. (assumed)
- Don't merge without Gian's yes. (given)

## Signature
The five ascending bars: reuse the mark's bar rhythm as a small signal-strength meter beside each plan's yearly cost. (assumed; deferred if it touches tested markup)

## Revision log
- 2026-12-30: first brief, written from the live site for a design and SEO pass.
