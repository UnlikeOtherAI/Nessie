import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { RetainedImportReviewDialog, type RetainedImportReview } from '../src/components/features/executors/RetainedImportReviewDialog'
import { ExecutorSsoVerificationFields } from '../src/components/features/executors/ExecutorSsoVerificationFields'
import { siteAgentElementInView } from '../src/lib/site-agent-element-refs'
import { retainedImportGrantPath, retainedIssuerReviewPath } from '../src/lib/retained-import-navigation'

const review: RetainedImportReview = {
  kind: 'issuer', computer: 'Studio PC', source: 'Retained history', recipient: 'Žofie', team: 'Design',
  scope: { kind: 'whole_source' }, expiresAt: '2030-11-08T12:00:00Z', fingerprint: 'abcdef123456',
  details: [{ label: 'Environment', value: 'exact-environment' }],
}
const render = (changes: Partial<RetainedImportReview> = {}, canConfirm = true) => new JSDOM(renderToStaticMarkup(
  createElement(RetainedImportReviewDialog, { review: { ...review, ...changes }, pending: false, canConfirm,
    onConfirm: () => { throw new Error('Rendering cannot approve') }, onClose: () => undefined }),
)).window.document

test('issuer approval explains prospective permission and is inaccessible to generic page automation', () => {
  const document = render()
  const approve = document.querySelector('[data-nessie-private="human-approval"]')!
  assert.equal(approve.textContent, 'Approve')
  assert.equal(siteAgentElementInView(document.body, approve), false)
  assert.match(document.body.textContent!, /export, read and publish/)
  assert.match(document.body.textContent!, /does not prove original authorship/)
  assert.match(document.body.textContent!, /Studio PC/)
  assert.match(document.body.textContent!, /Žofie/)
  assert.equal(document.querySelector('details')?.hasAttribute('open'), false)
  assert.match(document.querySelector('details')!.textContent!, /abcdef123456/)
})

test('missing readiness disables approval and invalid expiry never blocks revoking permission', () => {
  assert.ok(render({}, false).querySelector('[data-nessie-private="human-approval"]')?.hasAttribute('disabled'))
  assert.ok(render({ expiresAt: 'invalid' }).querySelector('[data-nessie-private="human-approval"]')?.hasAttribute('disabled'))
  const revoked = render({ kind: 'revoke', expiresAt: 'invalid' })
  const revoke = [...revoked.querySelectorAll('button')].find(button => button.textContent === 'Revoke')!
  assert.equal(revoke.disabled, false)
})

test('import states the separate local handoff and escapes selected conversation titles', () => {
  const document = render({ kind: 'import', scope: { kind: 'threads', count: 1, titles: ['<script>history</script>'] } })
  assert.match(document.body.textContent!, /Only the source owner can confirm access there/)
  assert.match(document.body.textContent!, /1 selected conversation/)
  assert.equal(document.querySelectorAll('script').length, 0)
})

test('email and authenticator codes remain inside the private automation boundary', () => {
  const document = new JSDOM(renderToStaticMarkup(createElement(ExecutorSsoVerificationFields, {
    verification: { challengeId: '10000000-0000-4000-8000-000000000001', code: '', twoFactorCode: '' },
    twoFactorRequired: true, pending: false, onChange: () => undefined, onResend: () => undefined,
  }))).window.document
  assert.equal(document.querySelectorAll('input').length, 2)
  for (const input of document.querySelectorAll('input')) assert.equal(siteAgentElementInView(document.body, input), false)
})

test('tool review links reuse Computer Sessions and encode exact public references', () => {
  const issuer = new URL(retainedIssuerReviewPath('computer/#', 'permission?/#'), 'https://nessie.example')
  assert.equal(issuer.pathname, '/admin/computers/computer%2F%23')
  assert.equal(issuer.searchParams.get('tab'), 'sessions')
  assert.equal(issuer.searchParams.get('source'), 't3')
  assert.equal(issuer.searchParams.get('retainedEnrollment'), 'permission?/#')
  const grant = new URL(retainedImportGrantPath('computer', 'grant/#'), issuer.origin)
  assert.equal(grant.searchParams.get('retainedGrant'), 'grant/#')
  assert.equal(grant.hash, '')
})
