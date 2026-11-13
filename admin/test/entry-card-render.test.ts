import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import test from 'node:test'

import { EntryStageSurface } from '../src/components/overlays/EntryStageSurface'
import { EntryCard, EntryRefusal } from '../src/components/primitives/EntryCard'
import { TeamOpeningCard } from '../src/components/primitives/TeamOpeningCard'
import { initializeTestLocalization } from './support/localization-assertions.js'

/** Class names in document order: the card's shape, without its words or pictures. */
const shape = (html: string): string[] =>
  [...html.matchAll(/class="([^"]*team-opening[^"]*)"/g)].map((match) => match[1]!
    .split(/\s+/).filter((name) => name.startsWith('team-opening')).join(' '))

const WAITING = 'Opening your team…'

test('the waiting card keeps the same places whether or not the team and the words are known', () => {
  const blank = renderToStaticMarkup(h(TeamOpeningCard, { identity: null, message: null }))
  const known = renderToStaticMarkup(h(TeamOpeningCard, {
    identity: { name: 'Design', imageUrl: 'https://images.example/design.png' }, message: WAITING,
  }))
  // Nothing known: the picture, the name and the words keep their places, unfilled.
  assert.deepEqual(shape(blank), ['team-opening', 'team-opening__card', 'team-opening__mark',
    'team-opening__name team-opening__pending', 'team-opening__message team-opening__pending',
    'team-opening__progress'])
  assert.doesNotMatch(blank, /<h1|<img|<button|<p/)
  // Known: the same places, filled.
  assert.deepEqual(shape(known), ['team-opening', 'team-opening__card', 'team-opening__name',
    'team-opening__message', 'team-opening__progress'])
  assert.match(known, /<h1 class="team-opening__name" title="Design">Design<\/h1>/)
  assert.match(known, /src="https:\/\/images.example\/design.png"/)
  assert.match(known, /width:56px;height:56px/)
  assert.match(known, /<p class="team-opening__message" aria-hidden="true">Opening your team…<\/p>/)
  for (const html of [blank, known]) {
    assert.ok(html.includes('<div class="team-opening"><section class="team-opening__card">'))
    assert.doesNotMatch(html, /<main/, 'the card covers a page that has its own main landmark')
    assert.doesNotMatch(html, /aria-busy|role="status"|<button/)
  }
})

test('a team with no picture is drawn with its initials, and a long name stays whole and escaped', () => {
  const name = 'A very long team name <Design & Research>'
  const html = renderToStaticMarkup(h(TeamOpeningCard, { identity: { name, imageUrl: null }, message: WAITING },
    h('button', { type: 'button' }, 'Sign in')))
  assert.match(html, /title="A very long team name &lt;Design &amp; Research&gt;"/)
  assert.match(html, />A very long team name &lt;Design &amp; Research&gt;<\/h1>/)
  assert.match(html, /<span>AV<\/span>/)
  assert.doesNotMatch(html, /<img/)
  assert.equal((html.match(/<button/g) ?? []).length, 1, 'only the supplied way out')
  assert.match(html, /class="team-opening__actions"><button/)
})

test('the stage arrives with an empty live region and draws the first paint of index.html', async () => {
  await initializeTestLocalization()
  const stage = (worded: boolean): string => renderToStaticMarkup(h(EntryStageSurface, {
    held: true, identity: null, worded, actions: null, departing: false, onRetry: () => undefined,
    onSettled: () => undefined, onWayOut: () => undefined,
  }))
  // Filling a live region is what a screen reader reads out; one that arrives
  // holding its text is not. Effects do not run here, so this is the arrival.
  assert.match(stage(true), /<p class="sr-only" role="status" aria-live="polite"><\/p><\/div>$/)
  assert.match(stage(true), /aria-hidden="true">Opening your team…<\/p>/)

  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const root = /<div id="root">(.*)<\/div>\s*<script type="module"/s.exec(page)?.[1]
  assert.ok(root, 'the root holds static markup')
  // Before the bundle runs nothing is known, which is the stage's wordless wait.
  assert.equal(root, stage(false).replace('<p class="sr-only" role="status" aria-live="polite"></p>', ''))
})

test('a door and a refusal are the same card, with their subject and their ways on', () => {
  const door = renderToStaticMarkup(h(EntryCard, {
    identity: { name: 'Acme', imageUrl: null }, detail: 'acme.nessie.example',
  }, h('button', { type: 'button' }, 'Sign in')))
  assert.deepEqual(shape(door), ['team-opening', 'team-opening__card', 'team-opening__name', 'team-opening__detail'])
  assert.match(door, /^<main class="team-opening">/, 'a door is the page')
  assert.match(door, /<h1 class="team-opening__name" title="Acme">Acme<\/h1>/)
  assert.match(door, /<\/h1><p class="team-opening__detail">acme.nessie.example<\/p>/)

  const refusal = renderToStaticMarkup(h(EntryRefusal, { message: 'This address could not be opened.' },
    h('button', { type: 'button' }, 'Try again')))
  assert.deepEqual(shape(refusal), ['team-opening', 'team-opening__card', 'team-opening__message', 'team-opening__actions'])
  assert.match(refusal, /role="alert">This address could not be opened\./)
  assert.doesNotMatch(refusal, /team-opening__mark|<h1/, 'a refusal with no subject keeps no place for one')

  const quiet = renderToStaticMarkup(h(EntryRefusal, { message: 'Unavailable.' }))
  assert.doesNotMatch(quiet, /team-opening__actions/)
})
