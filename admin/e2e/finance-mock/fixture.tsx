import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { FinancePage } from '../../src/pages/FinancePage'
import { FinanceSidebarNav } from '../../src/layouts/admin-shell/FinanceSidebarNav'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import '../../src/styles.css'

const params = new URLSearchParams(location.search)
const screen = params.get('screen') ?? 'overview'
const Fixture = () => {
  const { pathname } = useLocation()
  return <div className="flex h-screen min-h-0 bg-[color:var(--main)] text-[color:var(--tx)]">
    <div className="hidden w-60 shrink-0 md:block"><FinanceSidebarNav /></div>
    <main className="flex min-h-0 min-w-0 flex-1 flex-col" data-pathname={pathname}>
      <Routes><Route path="/finance/:screen" element={<FinancePage />} /><Route path="*" element={<FinancePage />} /></Routes>
    </main>
  </div>
}
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
const root = document.getElementById('root')
if (!root) throw new Error('Finance fixture root is missing')
void initializeLocalization().then(() => createRoot(root).render(<MemoryRouter initialEntries={[
  screen === 'overview' ? '/finance' : `/finance/${screen}`,
]}><LocalBackProvider><Fixture /></LocalBackProvider></MemoryRouter>))
