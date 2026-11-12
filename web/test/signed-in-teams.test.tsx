import assert from 'node:assert/strict'
import test from 'node:test'

import * as ReactNamespace from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import './support/catalogs'
import { SignedInTeams, SignedInTeamsSection } from '../src/signed-in-teams/SignedInTeams'
import { LandingTeamsProvider } from '../src/signed-in-teams/use-landing-teams'

// The rows are the shared package's, which this runner compiles outside the
// website's tsconfig with the classic JSX runtime: that needs React in scope.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

const design = {
  label: 'Design',
  orgName: 'Acme',
  avatarImageUrl: 'https://authentication.unlikeotherai.com/teams/t1/avatar?size=128',
  active: true,
  href: 'https://acme.nessie.works/design/channels',
  entryHref: 'https://nessie.works/login?return=https%3A%2F%2Facme.nessie.works%2Fdesign%2Fchannels#nessie-entry=design',
}
const sales = { label: 'Sales Team', active: false, href: 'https://acme.nessie.works/sales/channels',
  entryHref: 'https://nessie.works/login?return=https%3A%2F%2Facme.nessie.works%2Fsales%2Fchannels#nessie-entry=sales' }

test('an empty list renders nothing at all', () => {
  assert.equal(renderToStaticMarkup(<SignedInTeamsSection teams={[]} />), '')
})

test('the first render, before any answer, renders nothing (no flash for anonymous visitors)', () => {
  assert.equal(
    renderToStaticMarkup(
      <LandingTeamsProvider apiOrigin="https://api.nessie.works"><SignedInTeams /></LandingTeamsProvider>,
    ),
    '',
  )
})

test('signed in, every team is listed with its organisation, avatar and link', () => {
  const html = renderToStaticMarkup(<SignedInTeamsSection teams={[design, sales]} />)
  assert.match(html, /<section[^>]*aria-labelledby="n-teams-title"/)
  assert.match(html, />You\u2019re signed in</)
  assert.ok(html.includes(`href="${design.entryHref}"`))
  assert.ok(html.includes(`href="${sales.entryHref}"`))
  assert.ok(!html.includes(`href="${design.href}"`))
  assert.match(html, />Design</)
  assert.match(html, />Acme</)
  assert.match(html, /src="https:\/\/authentication\.unlikeotherai\.com\/teams\/t1\/avatar\?size=128"/)
  // No avatar: initials stand in.
  assert.match(html, />ST</)
})

test('only the active team is marked current', () => {
  const html = renderToStaticMarkup(<SignedInTeamsSection teams={[design, sales]} />)
  assert.equal(html.match(/aria-current="true"/g)?.length, 1)
  assert.equal(html.match(/>Current</g)?.length, 1)
  assert.ok(html.indexOf('aria-current') < html.indexOf('Sales Team'))
})

test('a team without a verified address remains visible without a misleading link', () => {
  const html = renderToStaticMarkup(<SignedInTeamsSection teams={[{ ...sales, href: null, entryHref: null }]} />)
  assert.match(html, /Address unavailable/)
  assert.match(html, /aria-disabled="true"/)
  assert.doesNotMatch(html, /href=/)
})

test('a team without an entry remains disabled even when it has a tenant address', () => {
  const html = renderToStaticMarkup(<SignedInTeamsSection teams={[{ ...sales, entryHref: null }]} />)
  assert.match(html, /aria-disabled="true"/)
  assert.doesNotMatch(html, /href=/)
})
