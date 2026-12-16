import type { SectionSkill } from './skill.js'

export const agentsSkill: SectionSkill = {
  id: 'agents',
  section: 'agents',
  title: 'Agents',
  when: 'Find and set up the team’s agents: settings, tools, computers, skills, memory, rooms, triggers and sub-agents.',
  scopes: { read: ['agents_read'], change: ['agents_write'] },
  things: [
    'agent `agentId` ← nessie_agent_list, nessie_agent_create',
    'sub-agent `subAgentId` ← nessie_agent_team_get, nessie_agent_list',
    'team room `channelId` ← nessie_agent_config_get (aspect channels)',
    'trigger `triggerId` ← nessie_agent_triggers_list, nessie_agent_trigger_write',
    'computer `executorId` ← nessie_agent_config_get (aspect computers)',
    'skill choice `revision` ← nessie_agent_config_get (aspect skills)',
    'telephone `model` and `voice` ← nessie_agent_telephone_models_list',
    'template `key` ← nessie_agent_template_get',
  ],
  rules: [
    'Changes need the standing the agent’s page asks: editing needs an agent this account may edit; explicit '
      + 'grants, the cloud browser and team rooms need an organisation owner or admin; a computer needs someone '
      + 'who manages it. Template tools are for platform super users.',
    'A private agent stays its owner’s. For Support triage, configure a shared agent with Read Ticket, a managed '
      + 'Clients channel and a native project board.',
    'Find AGENTS.md and personality.md with nessie_agent_get. Read with nessie_doc_source_read. '
      + 'nessie_doc_source_update saves a draft. The agent still uses the published version. '
      + 'For pendingDrafts, direct the person to aboutPath to review and choose the version in Nessie.',
    'Use nessie_trigger_list and nessie_trigger_get to read scheduled failure counts and the reason a trigger paused.',
    'No tool here deletes or transfers an agent, sets its portrait or hires a Nessie recruit: the person does '
      + 'that in Nessie.',
    'Connect, repair or rotate a GitHub or Forgejo sender in a live project conversation with the CTO. '
      + 'Use nessie_agent_triggers_list to check signed delivery proof before enabling it. '
      + 'Use nessie_repository_feedback_history for feedback status and the repair link. '
      + 'nessie_agent_trigger_write (`action` delete) refuses a trigger that has fired. Turn it off with `action` update. '
      + 'Template tools are for platform super users.',
  ],
  elsewhere: [
    { section: 'documents', for: 'An agent’s instruction files' },
    { section: 'clients-channels', for: 'The customer channels an agent answers' },
  ],
  toolSetHash: '9215787222fcfd1f',
}
