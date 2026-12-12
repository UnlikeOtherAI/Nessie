import { useAgentAvailability } from '../../../facades/agents/hooks'
import { PersonalPlanUsage } from './PersonalPlanUsage'

/** Mounted only in an owner's private agent conversation. */
export const AgentPersonalPlanUsage = ({ agentId }: { agentId: string }) => {
  const availability = useAgentAvailability(agentId)
  const source = availability.data?.inference
  if (availability.isError || source?.provider !== 'executor/chatgpt') return null
  return <PersonalPlanUsage {...(source.executorId ? {
    computer: { id: source.executorId, label: source.computerLabel },
  } : {})} />
}
