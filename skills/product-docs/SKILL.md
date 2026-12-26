---
name: product-docs
description: How to document a user-visible feature for people — the nessie.works docs section every change owes, the rich website article a major feature may get, and the screenshots and demo videos they use. Use whenever a change adds or alters something a person sees or does.
---

# Documenting a feature for people

The user documentation is nessie.works/docs, translated into every supported language.
The repository's `docs/` folder is engineering documentation for developers;
it never stands in for the user docs.

## 1. What every change owes

- **Installation.** Distinguish connecting a machine with Nessie Computer from hosting the complete platform. Link to the [self-hosting guide](../../docs/self-hosting.md) and [licensing terms](../../docs/licensing.md) when explaining the choice alongside Nessie Cloud.
- **Docs in the same PR.** A change a person can see or do lands with its docs
  section, new or updated, in the same pull request. The PR description says
  what the docs changed.
- **Catch up where you touch.** If the area you change has no docs yet, write
  its section. If the change reaches a neighbouring section — on screen or in
  what a person does — document that one too. Stop at the edge of what you
  touched.
- **Rich website pages.** For a major feature, ask Ondrej whether it gets a
  rich page (or a richer section of an existing one). The biggest features get
  one without asking; smaller ones only when asked.

## 2. Where things go

| What | Where |
| --- | --- |
| Guide for using a feature | `/docs/<topic>` in the category for the area a person works in (`docsCategory`: `chat`, `agents`, `projects`, `documents`, `clients`, `finance`, `computers`) |
| Running the organisation: teams, people, security, AI models, billing | `/docs/<topic>`, category **Administration** (`docsCategory: 'admin'`) |
| Install, API, MCP | `/docs/<topic>`, category **Install and connect** (`docsCategory: 'connect'`) |
| One job from start to finish for a new person | `/docs/<job>`, category **Tutorials** (`docsCategory: 'tutorials'`), see section 3a |
| A guide that only makes sense after another | `docsParent: '/docs/<parent>'`, same category, one level deep |
| What a feature does for a business | A Solutions page (`/browsers`, `/crm`, …) that links to its guide |
| Words | `web/src/i18n/locales/<code>/<namespace>.json` in every language |
| Title, summary, nav label | `web/src/i18n/locales/<code>/pageMeta.json` in every language |
| Published screenshots and videos | `web/public/media/<page>/` |

Pages are declared once in `web/src/pages/registry.ts`, and the guides under
`/docs/` in `web/src/pages/docs-pages.ts`, which it spreads in; the header,
sidebar, footer and the docs home (`/docs`, also docs.nessie.works) read from
it, in the order written there. Docs pages are drawn as one tree (`web/src/pages/docs-tree.ts`):
the header's Docs menu lists the categories, the sidebar folds them, and the
docs home has a section per category. A new category needs its label and
summary in every language's `pageMeta.json` (`docs.categories`), its three
scenes in `web/public/media/docs/` and its tint in `docs-home.css`
(`web/test/docs-tree.test.ts`). A section that moves to another page gets an
entry in `movedSections` (`web/src/pages/moved-pages.ts`) so old links forward. A top-level path the website's nginx sends to the app
(`infrastructure/docker/web-nginx.conf`: `/documents`, `/projects`, `/search`,
`/contact`, …) can never be a website page; check that list first. Prefer a new section on an
existing page to a new page. One guide page per area a person works in, one
section per job in it. Every `h2` and `h3` on a docs page carries a stable
English `id`: docs search and deep links land on it. Screenshots and videos
use `DocFigure` and `DocVideo` (`web/src/pages/doc-media.tsx`), so they are
embedded, sized and captioned the same way everywhere. Translate all docs and Solutions text, including image alt text and captions,
into every supported language; keep the image and video pixels unchanged
([website localisation](../../docs/standards/website-localisation.md)).

## 3. A guide page

1. **Title and summary** name the job (registry copy).
2. **What it is for** — two or three sentences: the problem, the result.
3. **Where to find it** — the exact way there in the app, every doorway, with
   the app's own labels in bold: "Open the conversation → **Browser** in the
   right-hand rail".
4. **Before you start** — what must be set up first, linked to its page.
5. **Steps** — numbered, one action each, then what the person sees. A
   screenshot where it saves words, not one per step.
6. **What the words mean** — the statuses and labels on that screen.
7. **Good to know** — limits, who can see what, what it does not do.

Write for someone doing the job now. Plain words, labels exactly as the app
shows them in British English (`admin/src/i18n/locales/en-gb/`), no list of
everything the code can do. Apply
[Unslop](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md).

## 3a. A tutorial page

A tutorial takes a new person through one job, once, to something that works;
the guides keep the detail. One invented example carried through every step,
the shortest path only, six to twelve steps under three to five numbered
headings. Sections in order: **What you will do** (`what-you-will-do`: the
result and what is needed first), the numbered step sections, **Check it
worked** (`check-it-worked`: how to tell, and the likeliest reasons it did
not) and **What next** (`what-next`: the guide sections that go deeper and the
next tutorial). Every step is checked against the app, not against the guide.

## 4. A website article

Lead with the reader's problem and what the agent does about it, then how a
person stays in control. One demo near the top — a video or a code-drawn
`Demo` — and at most three screenshots. No internals. End with a link to the
guide and the call to action.

## 5. Screenshots

- Take them from the real app, or from a fixture that renders the real
  components over demo data (`admin/e2e/<name>/fixture.tsx`, served by the
  admin's Vite dev server); reuse an existing fixture before writing one.
  Never a drawing of the UI.
- **Nothing private.** No customer or third-party data, real people's contact
  details, tokens, keys or record ids. UnlikeOtherAI's own team, people and
  demo data are fair game. Look at every frame before it is published.
- 1280 px wide desktop; add 390 px where the feature exists on phones. Crop to
  the subject. Published copies are WebP, at most 250 KB.
- The PR embeds its screenshots ([pull request screenshots](../../docs/standards/pull-request-screenshots.md));
  only images a page shows go in `web/public/media/`.

## 6. Demo videos

- Show the feature doing a real-looking job from start to result in 20–40
  seconds: the agent working, the person stepping in. No audio and no text
  burned in; the caption under it says what happens.
- Stage it with the real components: the feature's fixture, a small local demo
  website, and a script that plays the agent. Capture frames with Chromium's
  screencast at twice the pixel density, encode H.264 MP4 (`yuv420p`,
  `+faststart`, CRF about 20, under 6 MB) with a WebP poster. Say in the PR
  that the agent's actions are scripted.
- Worked example: `admin/e2e/browser-pip/video/`, run with
  `pnpm --filter @nessie/admin video:browser-pip`. ffmpeg on Maxis:
  `winget install Gyan.FFmpeg`.
- On the page: `<video muted loop playsinline poster>`, playing only when on
  screen and never for `prefers-reduced-motion`, which gets the poster and
  controls.

## 7. Before the PR

Run the website (`pnpm --filter @nessie/web dev`) and look at each changed
page at 1280 and 390 px, at its English address and under one other
language's header (`/de/…`). Then `pnpm lint:translations`, `pnpm lint` and
the web build.
