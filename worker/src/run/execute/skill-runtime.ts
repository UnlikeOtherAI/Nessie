import {
  loadSkillArtifact,
  materializeSkillArtifact,
  verifyMaterializedSkillInstructions,
  type MaterializedSkillInstructions,
  type SkillArtifact,
} from '@deep/agent'
import type { PrismaClient } from '@prisma/client'
import type { CatalogGuide, RunDecisionEvaluator } from '@nessie/runtime'
import { SKILLS_PER_RUN_MAX } from '@nessie/schemas'
import { verifyStoredSkillArtifact } from '@nessie/team-admin'

export const SKILL_PICKER_MIN_PROBABILITY = 0.7
const SKILL_PICKER_TIMEOUT_MS = 3_000
const SKILL_PICKER_PROMPT_MAX_CHARS = 3_000

export type LoadedAgentSkill = {
  artifact: SkillArtifact
  artifactHash: string
  description: string
  id: string
  instructions: string
  name: string
  references: ReadonlyArray<{ body: string; contentHash: string; mimeType: string; name: string }>
  revision: number
  rules: readonly string[]
  slug: string
  toolIds: readonly string[]
}

export type PickedSkillResult = {
  materialized: MaterializedSkillInstructions
  probability: number
  renderedBlock: string
  skill: LoadedAgentSkill
}

const EMPTY_SNAPSHOT_STORE = {
  get: async () => undefined,
}

/**
 * Load all enabled, non-archived skills for an agent and verify every sealed
 * artifact through both Nessie's seal check and `@deep/agent`'s `loadSkillArtifact`.
 */
export const loadEnabledAgentSkills = async (
  prisma: PrismaClient,
  input: { agentId: string; organizationId: string },
): Promise<LoadedAgentSkill[]> => {
  const rows = await prisma.agentSkill.findMany({
    include: {
      skill: {
        include: {
          references: { orderBy: { name: 'asc' } },
        },
      },
    },
    orderBy: { skill: { name: 'asc' } },
    where: {
      agentId: input.agentId,
      organizationId: input.organizationId,
      skill: { archivedAt: null, organizationId: input.organizationId },
    },
  })

  const loaded: LoadedAgentSkill[] = []
  for (const row of rows) {
    const { skill } = row
    verifyStoredSkillArtifact(skill.artifact, skill.artifactHash)
    const verified = await loadSkillArtifact(skill.artifact as SkillArtifact, EMPTY_SNAPSHOT_STORE)
    loaded.push({
      artifact: verified,
      artifactHash: skill.artifactHash,
      description: skill.description,
      id: skill.id,
      instructions: verified.source,
      name: skill.name,
      references: skill.references.map((ref) => ({
        body: ref.body,
        contentHash: ref.contentHash,
        mimeType: ref.mimeType,
        name: ref.name,
      })),
      revision: skill.revision,
      rules: skill.rules,
      slug: skill.slug,
      toolIds: skill.toolIds,
    })
  }
  return loaded
}

/**
 * Build the `skills` capability guide for `tool_catalog`. Returns empty when
 * the agent has no skills switched on so zero tokens are spent.
 * Skill descriptions live ONLY here — never inside the stable prompt anchor.
 */
export const buildSkillCatalogGuide = (
  skills: readonly LoadedAgentSkill[],
): CatalogGuide[] => {
  if (skills.length === 0) return []
  return [{
    capabilityBrief:
      'Inspect and load skills switched on for this agent, read optional skill reference files, '
      + 'and record or verify remembered team corrections.',
    capabilityId: 'skills',
    capabilityLabel: 'Skills & learning',
    entries: skills.map((skill) => ({
      guide:
        `${skill.description}`
        + (skill.references.length > 0
          ? ` Optional references: ${skill.references.map((ref) => ref.name).join(', ')}.`
          : '')
        + ` Call skill_load({ skillId: "${skill.slug}" }) when this work matches.`,
      id: `skill:${skill.slug}`,
      summary: `${skill.name} (${skill.slug})`,
    })),
  }]
}

/**
 * Materialize and seal a loaded skill through `@deep/agent` so raw strings can
 * never bypass verification before entering prompt text or tool output.
 */
export const materializeLoadedSkill = async (
  skill: LoadedAgentSkill,
): Promise<{ block: string; materialized: MaterializedSkillInstructions }> => {
  const materialized = await materializeSkillArtifact(skill.artifact, EMPTY_SNAPSHOT_STORE)
  const verified = verifyMaterializedSkillInstructions(materialized)
  const refLine = skill.references.length > 0
    ? `\nOptional references (load only if needed via skill_load): ${skill.references.map((r) => r.name).join(', ')}`
    : ''
  const block = [
    `<skill_instructions slug="${skill.slug}" name="${skill.name}" revision="${skill.revision}">`,
    verified.text,
    refLine,
    '</skill_instructions>',
  ].filter(Boolean).join('\n')
  return { block, materialized: verified }
}

/**
 * Ask Jev which single enabled skill (if any) applies to this turn.
 * Returns null when picker is off, Jev is unavailable (e.g. mock-LLM/local),
 * Jev chooses `none`, or confidence is below `SKILL_PICKER_MIN_PROBABILITY` (0.7).
 */
export const pickSkillForTurn = async (input: {
  decide: RunDecisionEvaluator | null | undefined
  prompt: string
  skillPickerEnabled: boolean
  skills: readonly LoadedAgentSkill[]
}): Promise<PickedSkillResult | null> => {
  if (!input.skillPickerEnabled || !input.decide || input.skills.length === 0) return null
  const excerpt = input.prompt.trim().slice(0, SKILL_PICKER_PROMPT_MAX_CHARS)
  if (!excerpt) return null

  const candidateSkills = input.skills.slice(0, 40)
  const criteria: Record<string, string> = {
    none: 'None of them: the request is not the kind of work any of these skills describes.',
  }
  for (const skill of candidateSkills) {
    criteria[skill.slug] = `${skill.name}: ${skill.description}`
  }

  try {
    const answers = await input.decide({
      questions: {
        skill: {
          criteria,
          instructions:
            'Which of these skills, if any, should the agent follow for this turn? '
            + 'Choose a skill only when the request is the kind of work it describes.',
          type: 'choice',
        },
      },
      state: { request: excerpt },
      timeoutMs: SKILL_PICKER_TIMEOUT_MS,
    })
    const answer = answers['skill']
    if (!answer || answer.choice === 'none') return null
    const probability = answer.probabilities[answer.choice] ?? 0
    if (probability < SKILL_PICKER_MIN_PROBABILITY) return null
    const chosen = candidateSkills.find((skill) => skill.slug === answer.choice)
    if (!chosen) return null
    const { block, materialized } = await materializeLoadedSkill(chosen)
    return {
      materialized,
      probability,
      renderedBlock: block,
      skill: chosen,
    }
  } catch {
    return null
  }
}

export type RunSkillRuntimeState = {
  loadedSkillIds: Set<string>
  pickerToggledThisRun: boolean
  skills: readonly LoadedAgentSkill[]
}

export const createRunSkillRuntimeState = (
  skills: readonly LoadedAgentSkill[],
  preloadedSkillId?: string,
): RunSkillRuntimeState => ({
  loadedSkillIds: new Set(preloadedSkillId ? [preloadedSkillId] : []),
  pickerToggledThisRun: false,
  skills,
})

export const canLoadAnotherSkill = (
  state: RunSkillRuntimeState,
  skillId: string,
): boolean => state.loadedSkillIds.has(skillId) || state.loadedSkillIds.size < SKILLS_PER_RUN_MAX
