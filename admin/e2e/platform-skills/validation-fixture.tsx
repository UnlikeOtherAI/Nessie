import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { SkillCategoriesDialog } from '../../src/components/features/platform-skills/SkillCategoriesDialog'
import { SkillDetailsDialog, type SkillDetailsInput } from '../../src/components/features/platform-skills/SkillDetailsDialog'
import type { PlatformSkill, PlatformSkillCategoryRecord } from '@nessie/schemas'
import { initializeLocalization, LANGUAGE_STORAGE_KEY } from '../../src/i18n/i18n'
import '../../src/styles.css'

const categories: PlatformSkillCategoryRecord[] = [{
  archivedAt: null, id: '10000000-0000-4000-8000-000000000001', name: 'Product guidance',
  position: 0, revision: 1, slug: 'product-guidance',
}]
const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
const client = createApiClient({ baseUrl: '', token: 'platform-skill-validation-fixture' })

const Fixture = () => {
  const [dialog, setDialog] = useState<'category' | 'skill' | null>(null)
  const [saves, setSaves] = useState(0)
  const save = async (_input: SkillDetailsInput): Promise<PlatformSkill> => {
    setSaves((value) => value + 1)
    return {} as PlatformSkill
  }
  return <main className="min-h-dvh bg-[var(--main)] p-8 text-[color:var(--tx)]" data-testid="skills-validation">
    <h1 className="mb-4 text-lg font-semibold">Platform skills</h1>
    <div className="flex gap-3">
      <button className="admin-button admin-button-primary" onClick={() => setDialog('skill')} type="button">New skill</button>
      <button className="admin-button admin-button-secondary" onClick={() => setDialog('category')} type="button">Manage categories</button>
    </div>
    <output aria-label="Successful skill saves" data-testid="skill-save-count">{saves}</output>
    {dialog === 'skill' ? <SkillDetailsDialog categories={categories} onClose={() => setDialog(null)} onSave={save}
      pending={false} /> : null}
    {dialog === 'category' ? <SkillCategoriesDialog categories={categories} onClose={() => setDialog(null)} /> : null}
  </main>
}

window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en-GB')
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <MemoryRouter>
    <QueryClientProvider client={query}>
      <ApiClientProvider client={client}><Fixture /></ApiClientProvider>
    </QueryClientProvider>
  </MemoryRouter>,
)
