import { useEffect, useState } from 'react'
import { Dialog } from '../../src/components/shared/Dialog'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../src/components/shared/HelpRail'
import { AssistantFixtureProvider } from './AssistantFixtureProvider'
import '../../src/styles.css'

const Fixture = () => {
  const params = new URLSearchParams(window.location.search)
  const help = useHelpRail('header-actions', params.has('helpOpen'))
  const [blocking, setBlocking] = useState(false)
  const showBlocking = params.has('blocking')
  useEffect(() => {
    if (!showBlocking) return
    // Open the dialog over the already-mounted rail.
    const timer = setTimeout(() => setBlocking(true), 100)
    return () => clearTimeout(timer)
  }, [showBlocking])
  return <main className="flex h-dvh min-h-0 flex-1 flex-col">
    <HelpRailLayout open={help.open} wide={help.wide} onOpen={() => help.setOpen(true)}
      onClose={() => help.setOpen(false)} rail={<HelpRail id="header-actions-help" onClose={() => help.setOpen(false)}>
        <HelpRailSection title="Page actions">Use the title bar or More to open page actions.</HelpRailSection>
      </HelpRail>}>
      <ScreenHeader title="Header actions" actions={params.has('simple') ? [] : [
        { id: 'create', label: 'New item', primary: true, priority: 100, onSelect: () => undefined },
        ...['Import', 'Export', 'Settings'].map((label, index) => ({ id: label.toLowerCase(), label,
          priority: 50 - index, onSelect: () => undefined })),
      ]} />
      <p className="p-5">The same title actions adapt to the space available.</p>
    </HelpRailLayout>
    <Dialog
      blocking
      footer={<button onClick={() => setBlocking(false)} type="button">Continue</button>}
      onClose={() => setBlocking(false)}
      open={blocking}
      title="Make a decision"
    >
      <p>Choose whether to continue.</p>
    </Dialog>
  </main>
}
void initializeLocalization().then(() => createRoot(document.getElementById('root')!).render(
  <BrowserRouter><AssistantFixtureProvider>{new URLSearchParams(location.search).has('chatOnly')
    ? <main className="flex h-dvh min-h-0 flex-1 flex-col"><ScreenHeader title="Chat-only page" /></main>
    : <Fixture />}</AssistantFixtureProvider></BrowserRouter>,
))
