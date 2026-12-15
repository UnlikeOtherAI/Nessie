import { AgentsList } from '../components/features/agents/AgentsList'

// The Agents root's header is the list's own `ScreenHeader` — the section
// title and actions share one header, with the list tabs in the page body.
// A second phone section bar over a hero used to render two `h1`s.
export const AgentsPage = () => (
  <div className="flex h-full flex-col">
    <AgentsList />
  </div>
)
