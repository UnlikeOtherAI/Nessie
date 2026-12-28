import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import type { ExecutorSsoVerification } from '@nessie/schemas'
import { T3ExecutionIssuerReviewSchema } from '@nessie/schemas/t3-session/execution-issuer'
import { ExecutionIssuerReview } from '../../src/components/features/executors/ExecutionIssuerReview'
import { ExecutorSsoVerificationFields } from '../../src/components/features/executors/ExecutorSsoVerificationFields'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { review } from '../../test/support/execution-issuer-fixture'
import '../../src/styles.css'

// Presentation fixture only. No API, key possession, UOA proof or enrollment is
// created here. Genuine human approval must be exercised separately by a person.
const params = new URLSearchParams(location.search)
const status = params.get('status') ?? 'pending-local'
const row = T3ExecutionIssuerReviewSchema.parse({ ...review, status })
const now = params.get('clock') === 'expiry' || status === 'expired' ? Date.parse(row.expiresAt)
  : params.get('clock') === 'deadline' || status === 'active' || status === 'revoked'
    ? row.challenge.expiresAtMs : row.challenge.issuedAtMs
const Fixture = () => {
  const [open, setOpen] = useState(true)
  const [revoking, setRevoking] = useState(params.has('revoke'))
  const [verification, setVerification] = useState<ExecutorSsoVerification | null>(params.has('code')
    ? { challengeId: '22222222-2222-4222-8222-222222222222', code: '' } : null)
  const [outcome, setOutcome] = useState('')
  return <main className="min-h-screen bg-[color:var(--bg)] p-4 text-[color:var(--tx)]">
    <h1>Computer · Sessions · Synthetic fixture</h1><p data-testid="fixture-outcome">{outcome}</p>
    {open ? <ExecutionIssuerReview review={row} computer="Studio PC" team="Design"
      now={now} pending={params.has('pending')} error={params.has('error')
        ? 'The request could not be confirmed. Refresh its status or retry the same request.' : null}
      verifying={Boolean(verification)} codeReady={false} revoking={revoking}
      onClose={() => setOpen(false)} onRefresh={() => setOutcome('fixture-refresh')}
      onCancelRevoke={() => setRevoking(false)} onRevoke={() => {
        if (revoking) setOutcome('fixture-revoke-intent'); else setRevoking(true)
      }} onVerify={() => setVerification({ challengeId: '22222222-2222-4222-8222-222222222222', code: '' })}
      onApprove={() => setOutcome('fixture-approve-intent')}
      verification={<ExecutorSsoVerificationFields verification={verification} twoFactorRequired pending={false}
        onChange={setVerification} onResend={() => setOutcome('fixture-resend-intent')} />} /> : null}
  </main>
}
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Execution issuer fixture root is missing.')
void initializeLocalization().then(() => createRoot(root).render(
  <BrowserRouter><LocalBackProvider><Fixture /></LocalBackProvider></BrowserRouter>,
))
