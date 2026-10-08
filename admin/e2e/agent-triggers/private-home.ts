import type { AgentRecord, ChannelRecord } from '../../src/lib/api-client'

export const PRIVATE_HOME = '60000000-0000-4000-8000-000000000060'
export const PRIVATE_HOME_PROJECT = '60000000-0000-4000-8000-000000000061'

/** Real Schedule controls with a private home separate from the chosen Dev board. */
export const addPrivateHomeScenario = (
  agents: AgentRecord[], channels: ChannelRecord[], organizationId: string,
): void => {
  Object.assign(agents[0]!, { visibility: 'private', channelIds: [PRIVATE_HOME],
    ownerUserId: '60000000-0000-4000-8000-000000000630' })
  channels.push({ id: PRIVATE_HOME, label: 'Private CTO home', type: 'dm', visibility: 'private',
    projectId: PRIVATE_HOME_PROJECT, projectName: 'Private home', organizationId,
    teamId: organizationId, teamName: 'Engineering', defaultThreadId: PRIVATE_HOME,
  } as unknown as ChannelRecord)
}
