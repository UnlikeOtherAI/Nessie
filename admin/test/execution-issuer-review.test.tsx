import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import type { T3ExecutionIssuerReview } from '@nessie/schemas/t3-session/execution-issuer'
import { ExecutionIssuerReview } from '../src/components/features/executors/ExecutionIssuerReview'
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
  assert.equal([...expired.querySelectorAll('button')].some(button => button.textContent === 'Approve for this team'), false)
  assert.match(render('active').body.textContent!, /does not mean a task or source is ready/)
})

test('revocation has a separate confirmation and remains available for expired permissions', () => {
  const document = render('expired', { revoking: true })
  assert.ok([...document.querySelectorAll('button')].find(button => button.textContent === 'Confirm revocation'))
  assert.match(document.body.textContent!, /does not undo work/)
  const revoked = render('revoked')
  assert.equal([...revoked.querySelectorAll('button')].some(button => button.textContent === 'Revoke permission'), false)
})
