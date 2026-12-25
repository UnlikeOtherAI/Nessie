/**
 * The style every page the Web Designer makes starts from: the measures, the
 * type scale, the parts a page is put together from, and how each of them folds
 * on a phone. The designer names it with an empty `<style id="base">` and writes
 * only what is this one page's own: its colours, its type and its exceptions.
 * So the page is finished sooner, and nothing in here can be copied wrong.
 *
 * It is a layer: whatever a page says itself wins, however simple its selector.
 * The parts are described to the designer in `web-page-craft.ts` (team-admin).
 *
 * docs/standards/design-studio.md, "What a page is made of"
 */
export const WEB_PAGE_BASE_CSS = `
@layer base {
  *, *::before, *::after { box-sizing: border-box; margin: 0; }
  html { scroll-behavior: smooth; scroll-padding-top: 96px; font-synthesis-weight: none; -webkit-text-size-adjust: 100%; }
  @media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
  body {
    --side: max(clamp(20px, 4vw, 64px), (100vw - 1280px) / 2);
    font: 400 clamp(17px, 1.25vw, 19px)/1.6 var(--text);
  }
  body, section, header, footer, .deep, .band { background: var(--bg); color: var(--ink); }
  section { padding-block: clamp(64px, 8vw, 124px); }
  section:not([class]) + section:not([class]), .deep + .deep, .band + .band { padding-top: clamp(16px, 2vw, 32px); }
  .wrap, section > :is(h1, h2, h3, p, form, table, details, .split, .row, .tiles, .lines, .facts) { margin-inline: var(--side); }
  :is(body, main) > div.wrap { padding-block: clamp(36px, 4vw, 56px); }
  .soft, figcaption, small { color: var(--soft); }

  /* Words */
  h1, h2, h3 { font-family: var(--head); line-height: 1.06; letter-spacing: -.02em; text-wrap: balance; overflow-wrap: break-word; font-variant-numeric: lining-nums; }
  h1 { font-size: clamp(40px, 11.5cqi, 104px); }
  h2 { font-size: clamp(32px, 9cqi, 60px); }
  h3 { font-size: clamp(20px, 1.7vw, 26px); line-height: 1.2; letter-spacing: -.01em; }
  p { max-width: 60ch; text-wrap: pretty; }
  .lead { font-size: clamp(19px, 1.7vw, 25px); line-height: 1.45; }
  .huge { max-width: none; font: 700 clamp(56px, 13cqi, 190px)/.95 var(--head); padding-bottom: .08em; letter-spacing: -.022em; text-wrap: balance; }
  .num { font: 700 clamp(40px, min(5.4vw, 26cqi), 88px)/1 var(--head); letter-spacing: -.03em; font-variant-numeric: lining-nums tabular-nums; }
  .num > :is(small, span) { font: 400 17px/1.3 var(--text); letter-spacing: 0; }
  small, figcaption { font-size: 16px; line-height: 1.45; }
  a { color: inherit; text-underline-offset: .2em; }
  ul, ol { padding: 0; list-style: none; }
  :is(h1, h2, h3, p, .huge, .num) + * { margin-top: .8em; }
  h3 + p { margin-top: .3em; }
  .num + * { margin-top: 12px; }
  :is(img, svg) + :is(h2, h3, p, div) { margin-top: 18px; }
  :is(h1, h2, p, ul, .huge) + :is(.btn, .lines, .facts, form, table, figure, p:has(> .btn), div), :is(section, .wrap, .say):not(.split, .row, .tiles, .bar) > * + :is(div, ul, form, figure), :is(.row, .tiles, .lines, form) + :is(p, .btn, details) { margin-top: clamp(28px, 3vw, 44px); }

  /* Pictures. The shape of one is an aspect-ratio on the picture itself. */
  img, svg, video { display: block; max-width: 100%; }
  img, video { width: 100%; height: auto; object-fit: cover; object-position: 50% 30%; border-radius: var(--r); }
  figcaption { padding-top: 12px; }

  /* The top of the page */
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px clamp(18px, 2.4vw, 34px); min-height: 76px; }
  .bar > * { min-width: 0; max-width: 100%; margin-top: 0; }
  .name { flex: 1 1 0; min-width: min-content; font: 700 clamp(20px, 1.7vw, 24px)/1.1 var(--head); }
  .bar nav { display: flex; flex-wrap: wrap; gap: 4px clamp(18px, 2.4vw, 34px); }
  .bar a { display: inline-flex; align-items: center; min-height: 44px; text-decoration: none; }
  .bar .btn { min-height: 46px; padding-inline: 20px; white-space: nowrap; }
  nav a:hover { text-decoration: underline; }
  header .bar { row-gap: 0; }
  header .bar nav { flex-wrap: nowrap; white-space: nowrap; }
  @media (max-width: 819px) {
    header .bar { padding-top: 12px; }
    header .bar nav { order: 9; width: calc(100% + var(--side)); max-width: none; margin-right: calc(var(--side) * -1); overflow-x: auto; scrollbar-width: none; font-size: 16px; }
  }
  @media (min-width: 820px) { header .bar { flex-wrap: nowrap; } }

  /* The first screen: words beside a picture that runs to the edge */
  .say { container-type: inline-size; align-self: center; }
  .first:has(> .say) { display: grid; padding: 0; }
  .first > * { min-width: 0; }
  .first > .say { padding: clamp(36px, 6vw, 96px) var(--side); }
  .first > :is(img, svg) { width: 100%; height: clamp(300px, 84vw, 480px); border-radius: 0; }
  .first > :not(.say, img, svg) { align-self: center; margin: 0 var(--side) clamp(36px, 6vw, 96px); }

  /* A headline from edge to edge, and the rest at its foot */
  .poster > .wrap { display: flex; flex-direction: column; }
  .poster:not(section ~ section) > .wrap { min-height: min(640px, 100svh - 220px); }
  .poster > .wrap > .huge + * { margin-top: auto; padding-top: clamp(32px, 5vw, 72px); }
  .poster > .wrap > .split { align-items: end; }

  /* A picture across the whole screen with the words on it */
  .wide:has(> img) { --ink: #fff; --soft: #f1f1f1; --line: #ffffff66; display: grid; min-height: min(720px, 82svh); padding: 0; background: #1b1b1b; color: #fff; }
  .wide:has(> img) > * { grid-area: 1/1; min-width: 0; }
  .wide > img { height: 0; min-height: 100%; border-radius: 0; }
  .wide:has(> img)::before { content: ""; grid-area: 1/1; z-index: 1; background: linear-gradient(to top, #000c, #0007 50%, #0001); }
  .wide > img ~ .wrap { z-index: 2; container-type: inline-size; align-self: end; margin-top: 0; padding-block: clamp(40px, 6vw, 88px); }

  /* Things beside each other */
  .split, .row, .tiles { display: grid; }
  .split { gap: clamp(28px, 5vw, 88px); }
  .row { gap: clamp(28px, 3vw, 48px); }
  .split > *, .row > *, .tiles > * { min-width: 0; }
  .split > *, .row > * { container-type: inline-size; }
  .tiles { grid-template-columns: 1fr 1fr; gap: clamp(12px, 1.4vw, 22px); }
  .tiles > * { display: grid; grid-template-rows: minmax(0, 1fr) auto; }
  .tiles > * > :is(img, svg) { width: 100%; height: 100%; min-height: clamp(150px, 40vw, 300px); }
  .tiles > :first-child, .tiles > :nth-child(4):last-child { grid-column: span 2; }
  .tiles > :not(:has(> :is(img, svg))) { display: block; }
  :is(.split, .row, .tiles) > :is(.deep, .band), .tiles > :not(:has(> :is(img, svg))), .tiles > * > :is(.deep, .band) { padding: clamp(20px, 2.2vw, 34px); border-radius: var(--r); }
  .tiles > :has(> :is(.deep, .band):only-child) { display: grid; padding: 0; }
  @media (min-width: 820px) {
    .first:has(> .say) { grid-template-columns: 6fr 5fr; min-height: min(780px, 100svh - 76px); }
    .first > .say { padding-right: clamp(28px, 4vw, 72px); }
    .first > :is(img, svg) { height: 0; min-height: 100%; }
    .first > :not(.say, img, svg) { margin: clamp(36px, 6vw, 96px) var(--side) clamp(36px, 6vw, 96px) 0; }
    .turn:has(> .say) { grid-template-columns: 5fr 6fr; }
    .turn > .say { order: 2; padding-inline: clamp(28px, 4vw, 72px) var(--side); }
    .split { grid-template-columns: 5fr 7fr; }
    .even { grid-template-columns: 1fr 1fr; }
    .row { grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); }
    .row:has(> :nth-child(5)) { grid-auto-flow: row; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .split .row { grid-auto-flow: row; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }
    .tiles { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .tiles > * > :is(img, svg) { height: 0; min-height: max(100%, 210px); }
    .tiles > :first-child { grid-area: span 2 / span 2; }
    .tiles > :first-child > :is(img, svg) { min-height: max(100%, 440px); }
    .tiles > :nth-child(2):nth-last-child(-n + 2), .tiles > :nth-child(3):last-child, .tiles > :nth-child(6):nth-last-child(2), .tiles > :nth-child(7):last-child { grid-column: span 2; }
    .tiles > :nth-child(6):last-child { grid-column: 1 / -1; }
  }
  @media (min-width: 1100px) {
    .row:has(> :nth-child(5)) { grid-auto-flow: column; grid-template-columns: none; gap: clamp(16px, 1.6vw, 28px); }
  }

  /* Lists: what has a price or a time at its end, the facts under a headline, a day of a timetable */
  .lines > * { display: flex; justify-content: space-between; align-items: baseline; gap: 24px; padding: 16px 0; border-top: 1px solid var(--line); }
  .lines > * > * { margin-top: 0; }
  .lines > * > :last-child:not(:first-child) { white-space: nowrap; font-variant-numeric: tabular-nums; }
  @media (min-width: 1000px) {
    .lines:not(.split *, .row *, .card *):has(> :nth-child(5)) { display: grid; grid-template-columns: 1fr 1fr; column-gap: clamp(40px, 6vw, 96px); }
  }
  .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 18px 32px; padding-top: 20px; border-top: 1px solid var(--line); }
  .facts b { display: block; }
  .slots > * { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 14px; padding: 12px 0; border-top: 1px solid var(--line); line-height: 1.4; }
  .slots time { font-weight: 700; font-variant-numeric: tabular-nums; }
  .slots small { grid-column: 2; }
  :is(.slots, .lines) + h3 { margin-top: clamp(28px, 3vw, 44px); }
  .card { display: flex; flex-direction: column; padding: clamp(22px, 2.4vw, 36px); border: 1px solid var(--line); border-radius: var(--r); background: var(--bg); color: var(--ink); }
  .card > :is(.btn, svg) { align-self: flex-start; }
  .card > .btn:last-child { align-self: stretch; margin-top: auto; }
  .card > :has(+ .btn:last-child) { margin-bottom: 28px; }
  details { border-top: 1px solid var(--line); }
  summary { padding: 18px 0; font-weight: 700; cursor: pointer; }
  details > :not(summary) { margin: 0 0 20px; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 14px 14px 14px 0; border-top: 1px solid var(--line); text-align: left; vertical-align: top; }

  /* What is pressed and filled in */
  .btn { display: inline-flex; align-items: center; justify-content: center; gap: 10px; min-height: 52px; padding: 12px 28px; border: 0; border-radius: var(--r); background: var(--accent); color: var(--on-accent); font: 700 17px/1.2 var(--text); text-align: center; text-decoration: none; cursor: pointer; transition: transform .15s, filter .15s; }
  .btn:hover { filter: brightness(.92); }
  .btn:active { transform: scale(.98); }
  .plain { background: none; box-shadow: inset 0 0 0 1.5px currentColor; color: var(--ink); }
  p:has(> .btn) { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; max-width: none; }
  form { display: grid; gap: 18px; }
  label { display: grid; gap: 6px; font-weight: 700; }
  input, select, textarea { width: 100%; min-height: 52px; padding: 12px 14px; border: 1px solid var(--soft); border-radius: min(var(--r), 14px); background: color-mix(in srgb, var(--bg), #fff 12%); color: var(--ink); font: 400 17px/1.4 var(--text); }
  :is(input[type=checkbox], input[type=radio]) { flex: none; width: 22px; min-height: 22px; accent-color: var(--accent); }
  label:has(> :is([type=checkbox], [type=radio])) { display: flex; align-items: center; gap: 12px; font-weight: 400; }
  textarea { min-height: 120px; resize: vertical; }
  .pair { display: grid; gap: 18px; }
  @media (min-width: 560px) { .pair { grid-template-columns: 1fr 1fr; } }
  :focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }

  /* The end of the page */
  footer { padding-block: clamp(36px, 4vw, 56px); }

  /* A site of several pages in one file: the first shows until a link leads to another, or into one */
  body:not(:has(.page:target, .page :target)) .page ~ .page { display: none; }
  body:has(.page:target, .page :target) .page:not(:target, :has(:target)) { display: none; }
}
`

const NAMED = /(<style id="base">)([^<]*)(?=<\/style>)/

/** The page with the shared style written into it where the page names it. One that has it already stays as it is. */
export const withWebPageBase = (html: string): string =>
  html.replace(NAMED, (as, open: string, css: string) => css.trim() ? as : `${open}${WEB_PAGE_BASE_CSS}`)

/**
 * A drawing fills the frame it stands in, as a photo does. The style cannot say so for an inline SVG, so its own tag
 * does, at its end: a tag that is still being written gives out nothing that changes later.
 */
export const withFilledDrawings = (html: string): string =>
  html.replace(/<svg\b(?:[^<>"]|"[^"]*")*(?=>)/g, (tag) =>
    /\srole="img"/.test(tag) && /\sviewBox=/.test(tag) && !/\spreserveAspectRatio=/.test(tag)
      ? `${tag} preserveAspectRatio="xMidYMid slice"` : tag)

/** The page as the designer writes it, with the shared style only named: the rest is the same in every page. */
export const foldWebPageBase = (html: string): string => html.replace(NAMED, '$1')

/** Puts back the style `before` was saved with, so that a small change never brings a newer one along. */
export const unfoldWebPageBase = (html: string, before: string): string => {
  const css = NAMED.exec(before)?.[2]
  return css ? html.replace(NAMED, (as, open: string, own: string) => own.trim() ? as : `${open}${css}`) : html
}
