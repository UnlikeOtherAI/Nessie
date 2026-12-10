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
    'team room `channelId` ← nessie_agent_channels_list',
    'trigger `triggerId` ← nessie_agent_triggers_list, nessie_agent_trigger_create',
    'computer `executorId` ← nessie_agent_computers_list',
    'skill choice `revision` ← nessie_agent_skills_get',
    'telephone `model` and `voice` ← nessie_agent_telephone_models_list',
    'template `key` ← nessie_agent_template_list',
  ],
  rules: [
    'Changes need the standing the agent’s page asks: editing needs an agent this account may edit; explicit '
      + 'grants, the cloud browser and team rooms need an organisation owner or admin; a computer needs someone '
      + 'who manages it.',
    'A private agent stays its owner’s and can never become the team’s.',
    'nessie_agent_get names the pages holding AGENTS.md and personality.md; read and save them with '
      + 'nessie_doc_source_read and nessie_doc_source_update.',
    'No tool here deletes or transfers an agent, sets its portrait or hires a Nessie recruit: the person does '
      + 'that in Nessie.',
    'nessie_agent_trigger_delete refuses a trigger that has fired; turn it off with nessie_agent_trigger_update. '
      + 'Template tools are for platform super users.',
  ],
  elsewhere: [
    { section: 'documents', for: 'An agent’s instruction files' },
    { section: 'clients-channels', for: 'The customer channels an agent answers' },
  ],
  toolSetHash: '9086b120412a8ba6',
}
