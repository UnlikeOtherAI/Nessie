import type { AgentModelOption } from '../../src/lib/api-client'
import { TEAM } from './fixture-data'

export const personalModel: AgentModelOption = {
  displayName: 'GPT-6.1 Sol', providerDisplayName: 'ChatGPT', provider: 'executor/chatgpt',
  source: 'personal_plan', model: 'chatgpt:private-profile:gpt-6.1-sol',
  localInferenceHostId: '11221122-1111-4111-8111-112211221122', localManifestDigest: 'd'.repeat(64),
  inferenceSource: { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
    profileId: '11331133-1111-4111-8111-113311331133', accountGeneration: 1, consentRevision: 1 },
}

export const personalHost = {
  id: personalModel.localInferenceHostId, role: 'chatgpt', displayLabel: 'Study computer',
  personalProfileId: '11331133-1111-4111-8111-113311331133', personalTeamId: TEAM,
  executorId: 'study-computer', transport: 'executor', availability: 'online',
  status: 'active', paused: false, lastSeenAt: new Date().toISOString(), models: [],
}
