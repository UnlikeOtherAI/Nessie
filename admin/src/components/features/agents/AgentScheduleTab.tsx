import type { AgentRecord } from '../../../lib/api-client'
import { PageBody, PageFooter } from '../../shared/PageBody'
import { DoneSchedulesPager } from './AgentDoneSchedules'
import { AgentTriggerPanel, useAgentDoneSchedules } from './AgentTriggerPanel'

/**
 * The agent page's Triggers tab (`?tab=schedule`): the trigger panel in the page body, and the
 * pager for its done one-off schedules in the page footer, where it stays at
 * the visible bottom however long the live list above it grows.
 *
 * The paged read lives here because two elements show it: the panel renders
 * the rows, the footer the controls.
 */
export const AgentScheduleTab = ({ agent }: { agent: AgentRecord }) => {
  const doneList = useAgentDoneSchedules(agent)
  return (
    <>
      <PageBody><AgentTriggerPanel agent={agent} doneList={doneList} /></PageBody>
      <PageFooter><DoneSchedulesPager list={doneList} /></PageFooter>
    </>
  )
}
