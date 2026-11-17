import type { AgentPage } from '@nessie/schemas'

export declare const agentPageFixture: (record: AgentPage['record'],
  members?: Partial<Omit<AgentPage, 'record' | 'refusals'>>) => AgentPage
export declare const agentPageLiveFixture: (page: AgentPage) => Pick<AgentPage, 'status' | 'availability' | 'refusals'>
