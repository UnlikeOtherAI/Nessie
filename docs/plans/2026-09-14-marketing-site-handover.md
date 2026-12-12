# Marketing site rebuild — handover

## Where it is

- **Branch:** `work3`, pushed to `origin`. No pull request yet.
- **Worktree used:** `.claude/worktrees/slack-website-replica-26fbb9`.
- **Package:** `web/` (`@nessie/web`), the public site served at nessie.works.
- **Replaces:** the old landing, which opened on `SignInSurface` from
  `packages/sign-in-surface`. The new homepage links to the same SSO launch URL
  (`https://app.nessie.works/login?launch=sso`) from its buttons instead.

## Positioning

The whole site makes one argument; keep every change consistent with it.

- Nessie's agents are **real employees, not bots**: a name, an owner, their own
  email address, a seat in channels and DMs.
- **Agents work with each other** — handoffs, questions, results in the thread.
- A team can **grow far beyond its headcount**, while its people move to what AI
  can't do: **customer relationships and creative work**.
- **Nobody loses their job.**

Copy the owner rejected: "Grow your team. Then make it massive." ("massive"
sounds idiotic). Current worldwide hero title: “Your team. Your tools. New AI hires.” (2026-10-02).
The requested EU variant is “Your team. New AI hires. Built in Europe”. It is shown only when
`GET /api/homepage-region` classifies the request IP as an EU member country.
The API uses the bundled, pinned `geoip-country` database locally, with no
external geolocation request. `request.ip` follows the existing trusted-proxy
policy; caller-supplied country headers and IP query parameters are ignored.
The response contains only the region (`eu` or `world`) and the ISO country code
(or `null`), and is private/no-store. The country drives the site's language
offer ([website localisation](../standards/website-localisation.md)).
This route alone admits the exact `NESSIE_LANDING_ORIGIN` origins for anonymous
browser reads, without allowing credentials or widening the API-wide CORS list.
World is the initial headline and stays visible on any error or after five seconds.
No region is persisted; browser language and timezone never select EU.
IP geography is not nationality and can reflect a VPN location.
Update the pinned database package through the normal dependency/CI workflow.
The dataset uses MaxMind GeoLite2 data (CC BY-SA 4.0); attribution appears on
Privacy. No runtime updater, extra service, API key or external IP disclosure.

Product backing for the claims: [agent email](../agent-email.md) and
[agent communication](../agent-communication-spec.md). Claims still to confirm
with the owner before launch: hiring an agent "in minutes", "24/7" work.

## Rules this work followed

- **No copying Slack.** Slack's homepage was used only for section order and
  component types (tabbed hero, dark band, carousel, sticky section index,
  story cards, stats band, promos, dark CTA). No Slack text, images, logos,
  CSS or code — do not reintroduce any, even "to tweak later".
- **Never name or disparage Slack on the page.** Contrast positively ("Not
  bots. Real teammates."). The meta description's neutral "European Slack
  alternative" is the only mention.
- **No invented proof.** Customer logos, quotes, stories, ratings and
  unmeasured stats remain hidden through the shared `.n-placeholder` rule,
  including on documentation and legal pages. Placeholder-only sections such
  as customer stories hide their heading and spacing too. The
  "Trusted by" logo row was removed at the owner's request.

## Design decisions (owner-approved)

- **Colours:** top bar and dark sections navy `#0b172a` (`--n-ink`); secondary
  dark `#232646` (`--n-deep`, channels-menu colour) for the mobile menu, agent
  cards and stats band; blue `#0266fa` primary. Illustration tiles use the logo
  colours (green, blue, yellow, pink).
- **Logo:** multicolour N mark hand-traced from the owner's image into
  `web/public/nessie-mark.svg`. Replace with the original file if one exists.
- **Waves:** only on the **bottom edge of dark areas** (header, agents band,
  stats band, closing CTA). Flat for the first third, then two layers (0.45
  opacity back wave, solid front). A dark section's top edge is straight.
  The header's hanging wave breaks on the **left**; section waves on the right.
- **Hero:** lots of space above the headline (`clamp(112px, 13vw, 176px)`).
- **Public positioning (2026-10-03):** No open-source messaging, source-repository
  promotion or Nessie source-licence summaries anywhere on the public site,
  including the hero, technical section, footer, installation guide and terms
  metadata. Terms describe Nessie Cloud; the repository licence is unchanged.
  The technical terminal demonstrates executors and the API.
  Download Android buttons in the hero and closing CTA use the Font Awesome
  Android brand icon through the shared Button component.
- **Cookie bar:** Accept all / Reject non-essential / Preferences (analytics
  toggle), stored in `localStorage` under `nessie-cookie-consent`, reopened
  from the footer's "Cookie preferences".

## Homepage refinements (2026-10-02)

- When the signed-in teams rail is present, the gap to the hero is about 30%
  smaller. Both tour columns move up together, with a viewport-scaled adjustment
  on desktop and a 17px adjustment to the 56px gap in stacked layouts. The
  logged-out hero keeps its existing spacing.
- “What’s new in Nessie” is hidden: `App` does not mount its carousel.
  The component and copy remain available for a future return.
- Desktop header dropdowns keep their visual gap inside the panel’s pointer
  area. Moving slowly from Your team, Docs or Why Nessie into a submenu must
  keep it open, including in Safari; mobile retains its inline panel layout.

- Header and footer section links scroll through the site's router, including
  navigation from documentation, repeated selection, direct fragment URLs and Back.
  `Your people` targets the people section (`#people`), not the gate-building replay.
  Page navigation without a fragment starts at the top; fragment scrolling respects
  the header's existing scroll padding and reduced-motion preference.

## Animated homepage (2026-10-02)

The screenshots and the 3D desktop are gone; the page now shows the product by
replaying it, drawn in the app's Blckwhte theme. Every name, company and
figure in the replays is illustrative.

- **Hero and scroll tour.** One scripted Nessie window sits beside the hero
  copy and stays put while five blocks scroll past; the block crossing the
  middle picks the scene (compliance review, an email to `sales@`, grants
  research, and a gate-opener project from plan to release). Big moments float
  over the window's edge, and a large faint step number flips between blocks.
  Below 1100px each block carries its own window. Scenes are data plus a step
  timeline in `packages/sign-in-surface/src/story/` (styles in its `story.css`),
  shared with the app sign-in page, whose showcase plays the CTO, grants and
  gate scenes.
  Only the opening hero window has perspective: the left menu edge recedes and
  is shorter than the anchored right edge (12° on desktop, 8° in stacked layouts).
  It smoothly straightens over the first 25% of a viewport scrolled and stays flat
  through the later tour scenes. Scrolling back to the top restores the angle.
  Floating moments remain in the page plane. Cursor targets use unprojected
  design coordinates so clicks stay aligned with the controls.
  The opening CTO replay reserves no sidebar space for an unsent conversation:
  its row unfolds only after sending, between New conversation and the history.
- **Personal assistant.** A hand-drawn person on the phone; each thing said
  flies out of the Personal Assistant into the row that handles it.
- **What they do all day.** Six teams, each one five-stage line of work and one
  sentence; the team headlines are owner-approved.
- **Not bots. Real teammates.** Each card is a small replay; a few logo-colour
  streaks wander behind the cards, splash where they hit, and a tap launches
  another.
- **Control** replaces the four pillars, keeping only what no other section
  says (hiring an agent, scoped access, SSO, self-hosting). **What your people
  get back** is a hand-drawn bust; **Under the hood** replaces the resources
  row with a terminal of the documented commands and a linked spec sheet.
- `web/public/screenshots/` was deleted with every other screenshot in the
  repository ([pull request screenshots](../standards/pull-request-screenshots.md)).
  `admin/e2e/marketing-shots` still captures the pictures, outside the checkout.

## File map

| File | Holds |
|---|---|
| `web/src/home/content.ts` | Shared homepage content |
| `web/src/home/hero-content.ts` | Regional hero headlines and description |
| `web/src/App.tsx` | Section order and where waves sit |
| `web/src/home/header.tsx` | Sticky navy header and cookie bar |
| `web/src/home/hero.tsx` | Hero copy, the scroll tour, its sticky window and floating moments |
| `packages/sign-in-surface/src/story/` | The scripted window: engine, chrome, cards and the scenes (shared with sign-in) |
| `web/src/home/assistant.tsx` | The personal assistant's call |
| `web/src/home/sales.tsx`, `teams-content.ts` | Teams and their lines of work |
| `web/src/home/blocks.tsx`, `ai-demos.tsx`, `streaks.tsx` | Agents band, its card replays and streaks; hidden what's new carousel |
| `web/src/home/control.tsx` | A bigger team. Full control. |
| `web/src/home/people-back.tsx` | What your people get back, and the shared hand-drawn person |
| `web/src/home/under-the-hood.tsx` | Terminal and spec sheet |
| `web/src/home/closing.tsx` | Stories, stats, CTA, footer |
| `web/src/home/wave.tsx` | `Wave` divider and `HangingWave` |
| `web/src/home/ui.tsx` | `Button` (optional icon) and cookie event name |
| `web/src/styles.css` | All styles, `n-` prefix, tokens at the top |

## Running and verifying

- Dev server: `.claude/launch.json` entry `nessie-web`, port **5471**
  (`vite --strictPort`). Not 5454/5455 — those belong to the API and admin.
- Install without a TTY: `CI=true pnpm install --filter @nessie/web...`.
- Gates: `pnpm --filter @nessie/web typecheck` and `lint` (both pass).
- The Claude Browser pane does not repaint after scripted scrolling, so lower
  sections screenshot blank. Verify with headless Playwright instead:
  `playwright-core` installed in a scratch folder, launched with
  `executablePath` pointing at the cached
  `~/Library/Caches/ms-playwright/chromium-1234/.../Google Chrome for Testing`
  (the bundled revision is not downloaded). Seed `nessie-cookie-consent` in
  `localStorage` to hide the cookie bar; force `.n-header{position:static}`
  for element clips.

## Open work

1. **Marketing shots suite:** decide whether to keep `admin/e2e/marketing-shots`
   now that the page replays the product and its pictures are gone.
2. **Placeholders:** four customer stories and the rating line.
3. **Dead links:** most footer links and "Cookie policy" point at `#top` or the
   repository.
4. **Landing flow:** confirm with the owner that nessie.works should lose the
   sign-in-first page before this ships.
5. **Pull request:** one PR from `work3` into `main`; `main` merges when CI is
   green (see `AGENTS.md` → Workflow). Remove `.claude/launch.json` from the PR
   if it should stay local.
