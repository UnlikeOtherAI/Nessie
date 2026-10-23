import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { RequirementField } from '../../src/components/features/sms/RequirementField'
import { BusinessAddress } from '../../src/components/features/sms/BusinessAddress'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { SmsApplication, SmsBusiness } from '../../src/facades/sms/contracts'
import '../../src/styles.css'

const id = '00000000-0000-4000-8000-000000000001'
const posts: unknown[] = []
const client = {
  post: async (path: string, body: unknown) => { posts.push({ path, body }); return {} },
} as unknown as ApiClient
const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
Object.assign(window, { smsValidationFixture: { posts } })

const requirement = {
  key: 'business_entity_type', label: 'Business entity type', required: true, type: 'select' as const,
  value: null, internal: false,
  hint: '', alternatives: [], options: [
    { value: 'company', label: 'Company' }, { value: 'sole_trader', label: 'Sole trader' },
  ], documentTypes: [],
}

const RequirementFixture = () => {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [writes, setWrites] = useState(0)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!value) { setError('Required'); return }
    setError('')
    setWrites((count) => count + 1)
  }
  return (
    <main className="mx-auto grid min-h-screen w-full max-w-xl content-start gap-4 bg-[var(--bg)] p-4 text-[color:var(--tx)]">
      <h1 className="text-lg font-semibold">Business entity type</h1>
      <form noValidate onSubmit={submit}>
        <RequirementField error={error || undefined} onChange={setValue} requirement={requirement}
          value={value} />
        <button className="admin-button admin-button-primary mt-4" type="submit">Continue</button>
      </form>
      <p data-testid="write-count">Writes: {writes}</p>
    </main>
  )
}

const application = {
  id, revision: 1, businessId: id, country: 'GB', status: 'draft', fields: {}, documentIds: [],
  requirements: [], contactEmail: null, operation: null, issues: [], submittedAt: null,
  updatedAt: '2026-10-01T00:00:00Z', validUntil: null, numberId: null,
  verification: { state: 'not-required', mode: 'manual', url: null, qrImage: null, expiresAt: null,
    provider: 'fixture', detail: '' }, history: [],
} as unknown as SmsApplication
const business = {
  id, revision: 1, name: '', country: 'GB', registration: '', address: '', city: '', postalCode: '', website: '',
  representative: '', email: '', documents: [], addresses: [], archived: false,
} as unknown as SmsBusiness

const AddressFixture = () => {
  const [value, setValue] = useState('')
  return (
    <main className="mx-auto grid min-h-screen w-full max-w-xl content-start gap-4 bg-[var(--bg)] p-4 text-[color:var(--tx)]">
      <h1 className="text-lg font-semibold">Business address</h1>
      <BusinessAddress application={application} business={business} defaultCountry="GB" onChange={setValue}
        value={value} />
    </main>
  )
}

await initializeLocalization()
const surface = new URLSearchParams(location.search).get('surface')
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={query}>
    <ApiClientProvider client={client}>
      {surface === 'address' ? <AddressFixture /> : <RequirementFixture />}
    </ApiClientProvider>
  </QueryClientProvider>,
)
