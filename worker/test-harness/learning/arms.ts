// The arms of docs/plans/2026-11-03-agent-learning/evals.md, as what each
// seeded organisation holds and which memory tools its agent is offered.
// Withholding is the agent's ordinary tool policy (`false` denies a builtin),
// so an arm is a real configuration a person could set, not a harness switch.

export const ARM_IDS = ['B0', 'B3', 'B5', 'L3', 'L3-rel', 'L3+irr', 'L3-corrective', 'L3-neutral'] as const
export type ArmId = (typeof ARM_IDS)[number]

export type ArmSpec = {
  id: ArmId
  meaning: string
  /** The episode conversations are replayed into the organisation. */
  replayEpisodes: boolean
  /** The real `memory.run.consolidate` job runs over every episode run. */
  consolidate: boolean
  /** The fixture's gold procedure is an always-loaded platform skill. */
  goldSkill: boolean
  /** Builtins the agent's policy offers (true) or withholds (false). */
  toolPolicy: Record<string, boolean>
  /** After consolidation: forget the learned procedure through the real Forget. */
  forgetRelevant: boolean
  /** After consolidation: file the fixture's irrelevant procedure through `memory_save`. */
  seedIrrelevant: boolean
  /** Mock mode: the arm's own deliberate read before the scripted reader acts. */
  readsHistory: boolean
  feedbackTreatment?: 'corrective' | 'neutral'
}

const MEMORY_OFF = { memory_search: false, memory_save: false, memory_read: false }
const HISTORY_OFF = { message_search: false, message_history: false, history_lookup: false }
const LEARNED: ArmSpec = { id: 'L3', meaning: 'Learned: episodes consolidated by the real job, recall and the memory tools',
  replayEpisodes: true, consolidate: true, goldSkill: false,
  toolPolicy: { ...HISTORY_OFF, memory_search: true, memory_read: true, memory_save: false },
  forgetRelevant: false, seedIrrelevant: false, readsHistory: false }

const ARMS: Record<ArmId, ArmSpec> = {
  B0: { id: 'B0', meaning: 'Stateless: a fresh organisation, no episodes, no memory tools',
    replayEpisodes: false, consolidate: false, goldSkill: false, toolPolicy: { ...MEMORY_OFF, ...HISTORY_OFF },
    forgetRelevant: false, seedIrrelevant: false, readsHistory: false },
  B3: { id: 'B3', meaning: 'Raw history: the episode conversations, message_search and message_history only',
    replayEpisodes: true, consolidate: false, goldSkill: false,
    toolPolicy: { ...MEMORY_OFF, history_lookup: false, message_search: true, message_history: true },
    forgetRelevant: false, seedIrrelevant: false, readsHistory: true },
  B5: { id: 'B5', meaning: 'Gold procedure: the reference procedure as an always-loaded platform skill',
    replayEpisodes: false, consolidate: false, goldSkill: true, toolPolicy: { ...MEMORY_OFF, ...HISTORY_OFF },
    forgetRelevant: false, seedIrrelevant: false, readsHistory: false },
  L3: LEARNED,
  'L3-corrective': { ...LEARNED, id: 'L3-corrective', meaning: 'Second human turn with corrective feedback',
    feedbackTreatment: 'corrective' },
  'L3-neutral': { ...LEARNED, id: 'L3-neutral', meaning: 'Second human turn with a neutral acknowledgment',
    feedbackTreatment: 'neutral' },
  'L3-rel': { id: 'L3-rel', meaning: 'L3, then the relevant learned procedure forgotten through the real Forget',
    replayEpisodes: true, consolidate: true, goldSkill: false,
    toolPolicy: { ...HISTORY_OFF, memory_search: true, memory_read: true, memory_save: false },
    forgetRelevant: true, seedIrrelevant: false, readsHistory: false },
  'L3+irr': { id: 'L3+irr', meaning: 'L3 plus a length-matched irrelevant procedure filed through memory_save',
    replayEpisodes: true, consolidate: true, goldSkill: false,
    toolPolicy: { ...HISTORY_OFF, memory_search: true, memory_read: true, memory_save: false },
    forgetRelevant: false, seedIrrelevant: true, readsHistory: false },
}

export const armSpec = (id: string): ArmSpec => {
  const arm = ARMS[id as ArmId]
  if (!arm) throw new Error(`Unknown arm ${id}; known: ${ARM_IDS.join(', ')}`)
  return arm
}

export const parseArms = (value: string): ArmSpec[] => value.split(',').map((id) => armSpec(id.trim()))
