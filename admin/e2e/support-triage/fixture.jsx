import { QueryClient, QueryClientProvider, useIsFetching } from '@tanstack/react-query'
import { useCommsRealtime } from '../../src/facades/comms/realtime'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import triggers from '../../src/i18n/locales/en-GB/triggers.json'
import comms from '../../src/i18n/locales/en-GB/comms.json'
import projects from '../../src/i18n/locales/en-GB/projects.json'
import { ConversationTicketsChip } from '../../src/components/features/comms/tickets/ConversationTicketsChip'
import { TaskClientConversationLine } from '../../src/components/features/projects/kanban/TaskClientConversationLine'
import { SupportTriageForm } from '../../src/components/features/triggers/internal-event-forms/SupportTriageForm'
import '../../src/styles.css'

await i18next.use(initReactI18next).init({ lng: 'en', resources: { en: { triggers, comms, projects } } })
const Fixture = () => {
  useCommsRealtime()
  const fetching = useIsFetching()
  const [values, setValues] = useState({})
  return <MemoryRouter>
    <form className="max-w-md p-4" data-values={JSON.stringify(values)}>
      <SupportTriageForm values={values} errors={{}} onChange={setValues} />
    </form>
    <div id="inbox" data-fetching={fetching} className="p-4"><ConversationTicketsChip conversationId="one" /></div>
    <div id="sources" className="p-4"><TaskClientConversationLine taskId="one" /></div>
  </MemoryRouter>
}
createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={new QueryClient()}><Fixture /></QueryClientProvider>,
)
