import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { renderToStaticMarkup } from 'react-dom/server'
import { PairingDecision } from '../src/components/features/paired-agents/PairingDecision.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'

test('an approvals-only offer shows two unchecked permissions without an empty summary', () => {
  const html = renderToStaticMarkup(
    <AuthSessionContext.Provider value={{ me: null } as AuthSessionContextValue}>
      <PairingDecision clientName="Review client" credentialExpiresAt="2026-12-17T12:00:00Z"
        granted={[]} grantedApprovals={[]} eligible={[]} approvals={['approvals_read', 'approvals_write']}
        note="Check the connection." individual={false} onGrantedChange={() => {}}
        onApprovalChange={() => {}} onModeChange={() => {}} />
    </AuthSessionContext.Provider>,
  )
  const document = new JSDOM(html).window.document
  assert.equal(document.querySelectorAll('input[type="checkbox"]').length, 2)
  assert.equal(document.querySelectorAll('input:checked').length, 0)
  assert.ok([...document.querySelectorAll('p')].every(paragraph => paragraph.textContent?.trim()))
})
