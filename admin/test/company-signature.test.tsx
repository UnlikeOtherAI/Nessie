import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DEFAULT_MAILBOX_SIGNATURE_SETTINGS, type SignatureCatalog, type SignatureOverview } from '@nessie/schemas'

import { makeMe } from '../e2e/live-entitlements/data.js'
import { CompanySignaturePanel } from '../src/components/features/email-signatures/CompanySignaturePanel.js'
import { ComposerSignature } from '../src/components/features/email-signatures/ComposerSignature.js'
import { emailSignatureKeys } from '../src/facades/email-signature/keys.js'
import { AuthSessionContext } from '../src/providers/auth-session-context.js'

const accountId = 'mailbox:team'
const render = ({ manager = false, bodyMarkdown = '', canManageAddress = false, page = false,
  countAvailable = true } = {}) => {
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } } })
  const overview: SignatureOverview = {
    canManage: manager, fields: [], template: { bodyMarkdown, design: null, applyToAll: false, updatedAt: null },
    coverage: manager && countAvailable ? { addresses: 5, signing: 3 } : null,
  }
  cache.setQueryData(emailSignatureKeys.overview, overview)
  const me = makeMe(manager ? 'owner' : 'member')
  cache.setQueryData<SignatureCatalog>(
    emailSignatureKeys.catalog(me.context.organizationId, me.context.teamId, me.user.id),
    {
      canChoose: true, canManageOrganization: manager, canManageTeam: manager,
      templates: [], images: [], signatureId: null,
    },
  )
  cache.setQueryData(emailSignatureKeys.mailbox(accountId), {
    ...DEFAULT_MAILBOX_SIGNATURE_SETTINGS, source: 'address', canManage: canManageAddress,
  })
  const session = { me, token: null } as never
  return renderToStaticMarkup(<MemoryRouter><QueryClientProvider client={cache}>
    <AuthSessionContext.Provider value={session}><ApiClientProvider client={createApiClient({ baseUrl: '' })}>
      {page ? <CompanySignaturePanel /> : <ComposerSignature accountId={accountId} address="mail@example.test" />}
    </ApiClientProvider></AuthSessionContext.Provider>
  </QueryClientProvider></MemoryRouter>)
}

test('the empty Signature page offers four starting designs, one save, and the address coverage', () => {
  const html = render({ manager: true, page: true })
  for (const label of ['Start from a design', 'Simple', 'Logo on the left', 'With a banner', 'Compact',
    'Use on every email address', 'On for 3 of 5 addresses']) assert.ok(html.includes(label), label)
  assert.equal(html.match(/Save signature/g)?.length, 1)
  assert.doesNotMatch(html, /Change design/)
})

test('the returning Signature page offers changing the design and desktop and phone previews', () => {
  const html = render({ manager: true, page: true, bodyMarkdown: 'Thank you' })
  assert.match(html, /Change design/)
  assert.match(html, /data-testid="signature-preview"/)
  assert.match(html, /Desktop/)
  assert.match(html, /Phone/)
  assert.doesNotMatch(html, /Start from a design/)
})

test('a manager can edit the signature if the address count is unavailable', () => {
  const html = render({ manager: true, page: true, bodyMarkdown: 'Thank you', countAvailable: false })
  assert.match(html, /Address count unavailable/)
  assert.match(html, /Save signature/)
})

test('only a company manager sees the doorway for a missing company signature', () => {
  assert.match(render({ manager: true }), /Add a company signature/)
  assert.doesNotMatch(render(), /Add a company signature/)
})

test('only someone who manages an off address can turn it on from the composer', () => {
  const html = render({ canManageAddress: true, bodyMarkdown: 'Thank you' })
  assert.match(html, /The signature is off for this address/)
  assert.match(html, /Turn on signature/)
  assert.doesNotMatch(render({ bodyMarkdown: 'Thank you' }), /Turn on signature/)
})
