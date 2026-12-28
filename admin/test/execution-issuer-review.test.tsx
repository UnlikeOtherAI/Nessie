import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import type { T3ExecutionIssuerReview } from '@nessie/schemas/t3-session/execution-issuer'
import {
  ExecutionIssuerPermissions, ExecutionIssuerReview,
} from '../src/components/features/executors/ExecutionIssuerReview'
import { siteAgentElementInView } from '../src/lib/site-agent-element-refs'
import { review } from './support/execution-issuer-fixture'

const render = (status: T3ExecutionIssuerReview['status'], changes = {}) => new JSDOM(renderToStaticMarkup(
  createElement(ExecutionIssuerReview, { review: { ...review, status }, computer: 'Studio PC', team: 'Design',
    now: review.challenge.issuedAtMs, pending: false, error: null, verifying: false, codeReady: false, revoking: false,
    onVerify: () => undefined, onApprove: () => undefined, onRevoke: () => undefined, onCancelRevoke: () => undefined,
    onRefresh: () => undefined, onClose: () => undefined, ...changes }),
)).window.document

test('pending local proof never exposes verification or approval; explains the real native handoff', () => {
  const document = render('pending-local')
  assert.equal(document.querySelector('h2')?.textContent, 'Allow T3 to run on this computer')
  assert.ok([...document.querySelectorAll('button')].some(button => button.textContent === 'Cancel'))
  assert.match(document.body.textContent!, /protected Nessie Computer dialog on Studio PC/)
  assert.equal([...document.querySelectorAll('button')].some(button => /Send code|Approve for/.test(button.textContent!)), false)
  assert.equal(document.body.textContent!.includes(review.challenge.nonce), false)
  assert.equal(document.body.textContent!.includes(review.descriptor.publicKey), false)
})

test('human verification, approval and revocation cannot be driven by generic page automation', () => {
  const document = render('pending-human', { verifying: true, codeReady: true })
  const approve = [...document.querySelectorAll('button')].find(button => button.textContent === 'Approve for this team')!
  assert.ok(approve)
  assert.equal(approve.disabled, false)
  for (const button of document.querySelectorAll('[data-nessie-private] button')) {
    assert.equal(siteAgentElementInView(document.body, button), false)
  }
})

test('expiry and incomplete codes cannot approve; approved permission never asserts execution readiness', () => {
  const code = render('pending-human', { verifying: true, codeReady: false })
  assert.ok([...code.querySelectorAll('button')].find(button => button.textContent === 'Approve for this team')!.disabled)
  const expired = render('pending-human', { now: review.challenge.expiresAtMs })
  assert.equal(expired.querySelector('[data-execution-issuer-status]')?.getAttribute('data-execution-issuer-status'), 'expired')
  assert.equal(expired.querySelector('h2')?.textContent, 'T3 permission status')
  assert.ok([...expired.querySelectorAll('button')].some(button => button.textContent === 'Close'))
  assert.equal([...expired.querySelectorAll('button')].some(button => button.textContent === 'Approve for this team'), false)
  assert.match(render('active').body.textContent!, /does not mean a task or source is ready/)
})

test('completed reviews describe the permission, keep its scope and show only applicable actions', () => {
  for (const status of ['active', 'expired', 'revoked'] as const) {
    const document = render(status)
    assert.equal(document.querySelector('h2')?.textContent, 'T3 permission status')
    const content = document.querySelector('[data-execution-issuer-status]')!
    assert.equal(content.getAttribute('data-execution-issuer-status'), status)
    assert.doesNotMatch(content.textContent!, /Give this protected computer service permission/)
    assert.match(content.textContent!, /run T3 tasks for you in this team/)
    assert.match(content.textContent!, /up to 24 hours/)
    assert.match(content.textContent!, /Each task still needs its own access checks/)
    const facts = [...content.querySelectorAll('dd')].map(node => node.textContent)
    assert.deepEqual(facts.slice(0, 2), ['Studio PC', 'Design'])
    assert.equal(content.querySelectorAll('dt')[2]?.textContent,
      status === 'active' ? 'Permission expires' : 'Original permission expiry')
    assert.ok(facts[2])
    assert.deepEqual(facts.slice(3), [review.keyId, review.enrollmentId, review.descriptor.pairedOrigin,
      review.descriptor.custody.releaseDigest, review.descriptor.custody.serviceImageDigest])
    const actions = [...document.querySelectorAll('[data-nessie-private] button')].map(button => button.textContent)
    assert.deepEqual(actions, status === 'revoked' ? ['Refresh status', 'Close']
      : ['Refresh status', 'Close', 'Revoke permission'])
  }
})

test('the list and review agree when the five-minute approval deadline precedes the original expiry', () => {
  const deadline = review.challenge.expiresAtMs
  const expiry = Date.parse(review.expiresAt)
  const dates = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
  for (const [status, now, expected] of [
    ['pending-local', deadline - 1, 'pending-local'], ['pending-local', deadline, 'expired'],
    ['pending-human', deadline - 1, 'pending-human'], ['pending-human', deadline, 'expired'],
    ['active', deadline, 'active'], ['active', expiry, 'expired'],
    ['revoked', deadline, 'revoked'], ['revoked', expiry, 'revoked'],
  ] as const) {
    const document = render(status, { now })
    const content = document.querySelector('[data-execution-issuer-status]')!
    assert.equal(content.getAttribute('data-execution-issuer-status'), expected)
    const facts = [...document.querySelectorAll('[data-execution-issuer-status] > dl > dt')].slice(2)
      .map(node => [node.textContent, node.nextElementSibling?.textContent])
    assert.deepEqual(facts, [
      ...(status.startsWith('pending-') ? [['Approval deadline', dates.format(deadline)]] : []),
      [expected === 'active' ? 'Permission expires' : 'Original permission expiry', dates.format(expiry)],
    ])
    const list = new JSDOM(renderToStaticMarkup(createElement(ExecutionIssuerPermissions,
      { rows: [{ ...review, status }], now, onSelect: () => undefined }))).window.document
    assert.match(list.body.textContent!, /Original permission expiry/)
    assert.equal(list.querySelector('[data-execution-enrollment]')?.textContent,
      content.querySelector('[role=status]')?.textContent)
  }
})

test('revocation has a separate confirmation and remains available for expired permissions', () => {
  const document = render('expired', { revoking: true })
  assert.equal(document.querySelector('h2')?.textContent, 'Revoke T3 execution permission')
  assert.ok([...document.querySelectorAll('button')].some(button => button.textContent === 'Cancel'))
  assert.ok([...document.querySelectorAll('button')].find(button => button.textContent === 'Confirm revocation'))
  assert.match(document.body.textContent!, /does not undo work/)
  const revoked = render('revoked')
  assert.equal([...revoked.querySelectorAll('button')].some(button => button.textContent === 'Revoke permission'), false)
  const refreshed = render('revoked', { revoking: true })
  assert.equal(refreshed.querySelector('h2')?.textContent, 'T3 permission status')
  assert.ok([...refreshed.querySelectorAll('button')].some(button => button.textContent === 'Close'))
})
