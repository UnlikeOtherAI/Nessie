import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import test from 'node:test'

import { EntryCard, EntryRefusal } from '../src/components/primitives/EntryCard'
import { TeamOpeningCard } from '../src/components/primitives/TeamOpeningCard'

/** Class names in document order: the card's shape, without its words or pictures. */
const shape = (html: string): string[] =>
  [...html.matchAll(/class="([^"]*team-opening[^"]*)"/g)].map((match) => match[1]!
    .split(/\s+/).filter((name) => name.startsWith('team-opening')).join(' '))

test('the waiting card keeps the same places whether or not the team is known', () => {
  const unknown = renderToStaticMarkup(h(TeamOpeningCard, { identity: null, message: 'Opening your team…' }))
  const known = renderToStaticMarkup(h(TeamOpeningCard, {
    identity: { name: 'Design', imageUrl: 'https://images.example/design.png' }, message: 'Opening your team…',
  }))
  // Unknown: the picture's place and the name's place are held, unfilled.
  assert.deepEqual(shape(unknown), ['team-opening', 'team-opening__card', 'team-opening__mark',
    'team-opening__name team-opening__pending', 'team-opening__message', 'team-opening__progress'])
  assert.doesNotMatch(unknown, /<h1|<img|<button/)
  assert.match(unknown, /role="status" aria-live="polite">Opening your team…/)
  assert.match(unknown, /aria-busy="true"/)
  // Known: the same places, filled.
  assert.deepEqual(shape(known), ['team-opening', 'team-opening__card', 'team-opening__name',
    'team-opening__message', 'team-opening__progress'])
  assert.match(known, /<h1 class="team-opening__name">Design<\/h1>/)
  assert.match(known, /src="https:\/\/images.example\/design.png"/)
  assert.match(known, /width:56px;height:56px/)
  assert.doesNotMatch(known, /<button/)
})

test('a team with no picture is drawn with its initials, and a long name stays complete and escaped', () => {
  const name = 'A very long team name <Design & Research>'
  const html = renderToStaticMarkup(h(TeamOpeningCard, { identity: { name, imageUrl: null }, message: 'Opening your team…' },
    h('button', { type: 'button' }, 'Sign in')))
  assert.match(html, /A very long team name &lt;Design &amp; Research&gt;/)
  assert.match(html, /<span>AV<\/span>/)
  assert.doesNotMatch(html, /<img/)
  assert.equal((html.match(/<button/g) ?? []).length, 1, 'only the supplied way out')
  assert.match(html, /class="team-opening__actions"><button/)
})

test('the first paint in index.html is the waiting card the stage draws', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const root = /<div id="root">(.*)<\/div>\s*<script type="module"/s.exec(page)?.[1]
  assert.ok(root, 'the root holds static markup')
  assert.match(root, /^<div class="entry-stage">/)
  const live = renderToStaticMarkup(h(TeamOpeningCard, { identity: null, message: 'Opening your team…' }))
  // Before the bundle runs the language is not known, so the message is a bar
  // in the message's own line box. Everything else is the same markup.
  assert.deepEqual(shape(root), shape(live).map((name) =>
    name === 'team-opening__message' ? 'team-opening__message team-opening__pending' : name))
  assert.match(root, /class="team-opening" aria-busy="true"/)
  assert.doesNotMatch(root, /[A-Za-z]{3,}(?![^<]*>)/, 'no words before the language is known')
})

test('a door and a refusal are the same card, with their subject and their ways on', () => {
  const door = renderToStaticMarkup(h(EntryCard, {
    identity: { name: 'Acme', imageUrl: null }, detail: 'acme.nessie.example',
  }, h('button', { type: 'button' }, 'Sign in')))
  assert.deepEqual(shape(door), ['team-opening', 'team-opening__card', 'team-opening__name', 'team-opening__detail'])
  assert.match(door, /^<main class="team-opening">/, 'a door is the page, and is not waiting')
  assert.doesNotMatch(door, /aria-busy/)
  assert.match(door, /<h1 class="team-opening__name">Acme<\/h1>/)
  assert.match(door, /<\/h1><p class="team-opening__detail">acme.nessie.example<\/p>/)

  const refusal = renderToStaticMarkup(h(EntryRefusal, { message: 'This address could not be opened.' },
    h('button', { type: 'button' }, 'Try again')))
  assert.deepEqual(shape(refusal), ['team-opening', 'team-opening__card', 'team-opening__message', 'team-opening__actions'])
  assert.match(refusal, /role="alert">This address could not be opened\./)
  assert.doesNotMatch(refusal, /team-opening__mark|<h1/, 'a refusal with no subject keeps no place for one')

  const quiet = renderToStaticMarkup(h(EntryRefusal, { message: 'Unavailable.' }))
  assert.doesNotMatch(quiet, /team-opening__actions/)
})
