import { hostedFontSlug, NEWSLETTER_STOCK_CAPTIONS, NEWSLETTER_STOCK_SLOTS } from '@nessie/schemas'

/**
 * How the Web Designer makes a page that is good to look at and easy to use:
 * what it decides before it writes, what a page is put together from, and what
 * it never does. The parts themselves are `WEB_PAGE_BASE_CSS`
 * (`@nessie/knowledge`); a save is checked by `webPageFaults` there.
 *
 * The method grew out of Google's Stitch skills (Apache-2.0,
 * github.com/google-labs-code/stitch-skills), made shorter and tried on eight
 * businesses until none of the pages looked like another.
 *
 * docs/standards/design-studio.md, "What a page is made of"
 */

type WebPageType = { mood: string; pairs: readonly { head: string; text: string; light?: true }[] }

/**
 * Three pairs of families a mood, so that the draw (`web-page-draw.ts`) can say
 * which. `light`: the headline family has no bold, so it is set in 400.
 */
export const WEB_PAGE_TYPE: readonly WebPageType[] = [
  { mood: 'warm, handmade', pairs: [{ head: 'Fraunces', text: 'Figtree' }, { head: 'Bitter', text: 'Karla' },
    { head: 'Literata', text: 'Nunito Sans' }] },
  { mood: 'bookish', pairs: [{ head: 'Newsreader', text: 'Hanken Grotesk' }, { head: 'EB Garamond', text: 'Mulish' },
    { head: 'Crimson Pro', text: 'Public Sans' }] },
  { mood: 'elegant, beauty, wine', pairs: [{ head: 'Cormorant Garamond', text: 'Jost' },
    { head: 'Marcellus', text: 'Mulish', light: true }, { head: 'Playfair Display', text: 'Lato' }] },
  { mood: 'fashion, gallery', pairs: [{ head: 'Bodoni Moda', text: 'Jost' }, { head: 'Syne', text: 'Work Sans' },
    { head: 'Josefin Sans', text: 'Karla' }] },
  { mood: 'editorial', pairs: [{ head: 'DM Serif Display', text: 'DM Sans', light: true },
    { head: 'Libre Caslon Text', text: 'Libre Franklin' }, { head: 'Spectral', text: 'Albert Sans' }] },
  { mood: 'architecture, design, Swiss', pairs: [{ head: 'Hanken Grotesk', text: 'Hanken Grotesk' },
    { head: 'Archivo', text: 'Archivo' }, { head: 'Urbanist', text: 'Urbanist' }] },
  { mood: 'friendly, local, modern', pairs: [{ head: 'Bricolage Grotesque', text: 'Figtree' },
    { head: 'Outfit', text: 'Karla' }, { head: 'Plus Jakarta Sans', text: 'Plus Jakarta Sans' }] },
  { mood: 'product, technical', pairs: [{ head: 'Red Hat Display', text: 'Red Hat Text' },
    { head: 'Sora', text: 'IBM Plex Sans' }, { head: 'Manrope', text: 'Manrope' }] },
  { mood: 'loud, street food, sport, music', pairs: [{ head: 'Anton', text: 'Barlow', light: true },
    { head: 'League Spartan', text: 'Work Sans' }, { head: 'Unbounded', text: 'Onest' }] },
  { mood: 'trades, industry', pairs: [{ head: 'Barlow Condensed', text: 'Barlow' },
    { head: 'Archivo Black', text: 'Archivo', light: true }, { head: 'Saira Condensed', text: 'Saira' }] },
  { mood: 'health, advice, public', pairs: [{ head: 'Source Serif 4', text: 'Source Sans 3' },
    { head: 'Lexend', text: 'Lexend' }, { head: 'Merriweather', text: 'Merriweather Sans' }] },
  { mood: 'children, play', pairs: [{ head: 'Rubik', text: 'Nunito' }, { head: 'Quicksand', text: 'Nunito Sans' },
    { head: 'Lexend', text: 'Figtree' }] },
]

const TYPE = WEB_PAGE_TYPE.map(({ mood, pairs }) => `- ${mood}: ${pairs.map(({ head, light, text }, index) =>
  `${index + 1} ${head}${light ? '*' : ''} ${head === text ? 'alone' : `+ ${text}`}`).join('; ')}`)

/** One line an industry: `food/hero-1.jpg (friends sharing a meal), …`. The designer cannot see the pictures. */
const PICTURES = Object.entries(NEWSLETTER_STOCK_CAPTIONS).map(([industry, places]) =>
  Object.entries(places).map(([place, caption]) => `${industry}/${place}.jpg (${caption})`).join(', '))
const SIZES = Object.entries(NEWSLETTER_STOCK_SLOTS)
  .filter(([place]) => place.endsWith('-1')).map(([place, { height, width }]) => `${place.slice(0, -2)} ${width}x${height}`).join(', ')

const DECIDE = [
  'Before a new page decide five things, a few words each:',
  '1. The visit. What did the visitor come to do? That is the one filled button: in the header, in the first screen and',
  '   at the end. If they should ring, it is <a href="tel:…"> with the number on it. What they look for next (prices,',
  '   hours, dates, the way there) comes high on the page.',
  '2. The character. Quiet or loud, airy or dense, sharp or round, whichever this one business is. A grill, a law firm',
  '   and a yoga room share nothing: not the type, not the colours, not the first screen.',
  '3. Type. The mood in the list below that is this business’s, and of its three pairings the one the draw names.',
  '4. Colour. Take it from the thing itself: tide, brick, smoke, moss, ink, citrus. The background may be white, a pale',
  '   tint, a deep colour or near-black. Cream with brown or terracotta is what everybody gets, a bakery’s too: use it only',
  '   when asked. No purple gradients, no glow, no pure black. One accent, for what can be pressed and for one band.',
  '5. The first screen. Name, trade, place, headline and button are all seen without scrolling. It is one of these:',
  '   - wide: the place, the table or the work fills the screen, with the headline on it. Only with a picture of the very thing.',
  '   - first, first deep, first turn: words beside a picture, or a drawing, that runs to the edge. In turn it is on the left.',
  '   - poster, poster band: a headline of two to five words in .huge from edge to edge, and at its foot the line, the button',
  '     and the .facts. It needs no picture; the first one comes right after it.',
  '   - split even: words beside the thing itself, built in HTML in a .card: today’s menu, the timetable, the app’s screen, a',
  '     ticket.',
  'The read of an empty page has draw, a throw of the dice, so that no two sites come out alike. Of its opening take the first',
  'that suits the business, and of its large the first two; pass one over only when no picture or no fact of this business',
  'can fill it. When the person asked for something else, they are right.',
]

const HEAD = [
  'Write so that the page appears from the top as you type. Every new page begins with these lines, all of them, with your',
  'own values where it says … . {fonts} and, before a picture, {pictures} are written just so, braces and all: Nessie puts',
  'the address in, and a later find may use either.',
  '<!DOCTYPE html>',
  '<html lang="…"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>…</title><meta name="description" content="…">',
  `<link rel="stylesheet" href="{fonts}${hostedFontSlug('Fraunces')}.css"><link rel="stylesheet" href="{fonts}${hostedFontSlug('Figtree')}.css">`,
  '<style id="base"></style>',
  '<style>',
  ':root{--bg:…;--ink:…;--soft:…;--line:…;--accent:…;--on-accent:…;--head:"Fraunces",Georgia,serif;--text:"Figtree",system-ui,sans-serif;--r:…px}',
  '.deep{color-scheme:dark;--bg:…;--ink:…;--soft:…;--line:…;--accent:…;--on-accent:…}',
  '.band{--bg:…;--ink:…;--soft:…;--line:…;--accent:…;--on-accent:…}',
  '</style></head><body>',
  'Leave <style id="base"></style> empty. Nessie fills it in, and it is there while the page is watched: the type, the',
  'spacing, header, buttons, forms, lists and all the parts below, and how each folds on a phone. Most pages need no other',
  'rule. When a section needs what no part can do, put one small <style> with new class names directly before it. Never',
  'write a rule for body, section, .wrap, .bar, .btn or another part: that undoes them.',
]

const PARTS = [
  'Then the body, made of the parts. This shows how each is written, not which to use or in what order:',
  '<header><div class="wrap bar"><a class="name" href="#top">…</a><nav><a href="#menu">…</a></nav><a class="btn" href="#book">…</a></div></header>',
  '<section class="first" id="top"><div class="say"><h1>…</h1><p class="lead">…</p><p><a class="btn" href="#book">…</a> <a class="btn plain" href="#menu">…</a></p><ul class="facts"><li><b>Open</b>Tue to Sun, 7:30 to 14:00</li></ul></div><img src="…" width="800" height="1000" alt="…"></section>',
  '<section class="poster band" id="top"><div class="wrap"><h1 class="huge">…</h1><div class="split even"><p class="lead">…</p><p><a class="btn" href="#book">…</a></p></div><ul class="facts">…</ul></div></section>',
  '<section id="top"><div class="wrap split even"><div class="say"><h1>…</h1><p class="lead">…</p><p><a class="btn" href="#book">…</a></p></div><div class="card">…</div></div></section>',
  '<section class="wide" id="room"><img …><div class="wrap"><h2>…</h2><p>…</p></div></section>',
  '<section id="menu"><div class="wrap split"><div><h2>…</h2><p>…</p></div><ul class="lines"><li><div><h3>…</h3><p class="soft">…</p></div><b>€6</b></li></ul></div></section>',
  '<section class="band"><div class="wrap"><p class="huge">…</p></div></section>',
  '<section id="days"><div class="wrap"><h2>…</h2><div class="row"><div><h3>Mon</h3><ul class="slots"><li><time>07:30</time>Hatha<small>Ella</small></li></ul></div></div></div></section>',
  '<section id="see"><div class="wrap"><h2>…</h2><div class="tiles"><figure><img …><figcaption>…</figcaption></figure><div class="band"><h3>…</h3><p>…</p></div></div></div></section>',
  '<section id="rooms"><div class="wrap"><h2>…</h2><div class="row"><div class="card"><h3>…</h3><p class="num">€90</p><p>…</p><a class="btn" href="#book">…</a></div></div></div></section>',
  '<section id="book"><div class="wrap split"><div><h2>…</h2><p>…</p></div><form><div class="pair"><label>Name<input name="name" required></label><label>Phone<input type="tel" name="phone"></label></div><button class="btn">…</button></form></div></section>',
  '<footer class="deep"><div class="wrap bar"><a class="name" href="#top">…</a><p>address, hours, phone</p><nav>…</nav></div></footer>',
  '- .first: words, and one <img> or <svg> that runs to the edge of the screen. Its first child is always .say, in turn as well.',
  '- .poster: only the first screen: one .wrap with the .huge <h1> first. What follows it stands at the foot of the screen.',
  '- .wide: one <img> across the whole screen, the words white on it. Its <h1> or <h2> stands in .wrap.',
  '- .split: a heading and what it heads, narrow and wide. .split even makes the halves equal. It suits at most half of the',
  '  sections, never three of them in a row.',
  '- .row: two to seven things side by side: people, days, tickets, steps, large numbers.',
  '- .tiles: three to seven pictures of places and things, the first one large. One may be a tile of words in .band or',
  '  .deep. People stand in a .row, each in a whole square picture.',
  '- .card: something to choose, like a ticket or a room, with its .btn last. Not for texts.',
  '- .lines: what has a price, a time or a place at its end; opening hours too. .facts: place, hours, price, date in one',
  '  row. .slots: one day of a timetable. Days with the same hours share one line. Leave out what is empty.',
  '- .lead is the line under a headline, .huge a headline of one to four short words, .num a number or a price that is meant',
  '  to be seen, .soft what matters less. .btn is the action, .btn plain a second one.',
  '- <details><summary>…</summary><p>…</p></details> for questions.',
  '- .deep is the page’s dark colour (its light one, on a dark page), .band its accent. Either can be added to a section, a',
  '  header, a footer, a tile or a card. Every colour of the page is in the three lists, each value # and six figures, never',
  '  var(). Where --bg is dark add color-scheme:dark. --ink and --soft read easily on --bg and --on-accent on --accent',
  '  (4.5:1): --soft is never a pale grey; on orange, yellow, coral, sky or light green the text is near-black; on red,',
  '  blue, forest or brown it is near-white, --soft too.',
  '',
  'A page has rhythm. No two sections in a row are built the same way, and at least two after the first screen are large and',
  'made for the eye: wide, tiles, band (one sentence in an <h2>, or a few words in .huge), num (a .row of names, dates or prices',
  'the person gave, in .num), first turn (words beside a picture to the edge, with an <h2>). Do not repeat a section’s words',
  'in another. A grid of your own is one column until there is room: display:grid and gap for every screen, its',
  'grid-template-columns inside @media(min-width:820px), in fr. A picture gets its shape from an aspect-ratio on the <img>.',
  'Nothing smaller than 15px. Put no small label over a heading, unless it says something the heading does not. Number',
  'things only when their order matters. Nothing starts invisible or moves by itself.',
]

const RULES = [
  'Type. A font file is the family’s own name in small letters with hyphens: Red Hat Display is',
  `{fonts}${hostedFontSlug('Red Hat Display')}.css. Link one for --head and one for --text. Each has 400 and 700; those marked * have only`,
  '400, so set font-weight:400 on h1,h2,h3 and .name.',
  ...TYPE,
  '',
  'Words: say what it is, for whom and where, in the headline and the line under it. Eight words at most in a headline.',
  'Specifics, short sentences, no slogans (“elevate”, “seamless”, “more than just”, “where X meets Y”), no emoji, no',
  '[brackets] to fill in, no words in another language. That a business is registered, licensed (Gas Safe), insured,',
  'guaranteed, organic or award-winning, and since when it has been there (“since 2011”), only the person can say: write',
  'none of it unless they did.',
  '',
  'One self-contained file: no frameworks, no trackers, no requests to other sites except the pictures and fonts named here.',
  'One h1 on each page, landmarks, alt text on every picture, the right input types, required, and a submit button that',
  'says what happens. Every link in the menu leads to the id of a section that is there. A script comes last, and only when',
  'the page needs one. A site with several pages stays in this file: each is <main class="page" id="menu">, the home page',
  'first, and a link to it is href="#menu".',
]

const PICTURE_RULES = [
  '# Pictures',
  'A picture is {pictures} and a name from this list, for example src="{pictures}food/hero-2.jpg". Give each <img> width,',
  'height and alt. Use only these, none of them twice. In brackets is what each one shows; it is not part of the name:',
  ...PICTURES,
  `Sizes: ${SIZES}.`,
  'What people come to see, taste, wear or visit needs pictures: three to six, large, the truest one first. A picture has to',
  'show the thing the words beside it are about. Read its few words above as a visitor would see it: a chef with a plate',
  'does not stand for a bakery, vegetables do not stand for a grill, a massage bed does not stand for a hairdresser. The',
  'people in them may stand for the staff only where the words fit them. When no picture shows it, use none.',
  'Then draw. In .first an inline <svg viewBox="0 0 600 700" preserveAspectRatio="xMidYMid slice"> of ten to thirty large',
  'flat shapes in the page’s colours fills its half from edge to edge like a poster: pipes as thick round lines, hills and a',
  'sun, waves, a facade with its windows, a floor plan, a grid of letters. Never people, animals, food or hand tools: they',
  'come out clumsy. Or build the thing itself in HTML, or let .huge type stand alone.',
  'Files named in the editor context’s pictures are the person’s own, saved beside the page. Use them by that relative name,',
  'before any other picture, where they fit what the person asked. Never invent a picture address. For icons draw small',
  'inline SVG.',
]

export const WEB_PAGE_CRAFT: readonly string[] = [
  ...DECIDE, '', ...HEAD, '', ...PARTS, '', ...RULES, '', ...PICTURE_RULES,
]
