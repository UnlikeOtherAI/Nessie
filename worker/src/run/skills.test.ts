import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildPromptCacheKey,
  ToolCatalog,
  type RunDecisionEvaluator,
} from '@nessie/runtime'
import {
  CURATED_SKILL_BLUEPRINTS,
  sealClosedSkillArtifact,
} from '@nessie/team-admin'

import { buildModelPrompt } from './execute/prompt.js'
import { coverProviderInputComponent } from './execute/provenanced-provider-input.js'
import {
  buildSkillCatalogGuide,
  createRunSkillRuntimeState,
  pickSkillForTurn,
  type LoadedAgentSkill,
} from './execute/skill-runtime.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import type { RunContext } from './execute/types.js'
import { dispatchSkillOrCorrectionTool } from './pa-tools/skills.js'

const toLoadedSkill = (blueprint: (typeof CURATED_SKILL_BLUEPRINTS)[number], idx: number): LoadedAgentSkill => {
  const { artifact, artifactHash } = sealClosedSkillArtifact(blueprint.instructions, 'TENANT')
  return {
    artifact: artifact as LoadedAgentSkill['artifact'],
    artifactHash,
    description: blueprint.description,
    id: `00000000-0000-4000-8000-0000000000${String(idx + 1).padStart(2, '0')}`,
    instructions: blueprint.instructions,
    name: blueprint.name,
    references: blueprint.references.map((ref) => ({
      body: ref.body,
      contentHash: 'hash',
      mimeType: ref.mimeType,
      name: ref.name,
    })),
    revision: 1,
    rules: blueprint.rules,
    slug: blueprint.curatedSlug,
    toolIds: blueprint.toolIds,
  }
}

const ALL_CURATED = CURATED_SKILL_BLUEPRINTS.map(toLoadedSkill)

test('buildSkillCatalogGuide spends zero tokens when no skills are enabled', () => {
  assert.deepEqual(buildSkillCatalogGuide([]), [])

  const guides = buildSkillCatalogGuide(ALL_CURATED)
  assert.equal(guides.length, 1)
  assert.equal(guides[0]?.capabilityId, 'skills')
  assert.equal(guides[0]?.entries.length, 10)
  assert.ok(
    guides[0]?.entries.some((e) => e.id === 'skill:cto-onboarding' && e.guide.includes('capabilities.md')),
    'cto-onboarding entry should advertise capabilities.md reference',
  )
})

test('pickSkillForTurn finds the right skill flexibly across Czech, slang, and misspelled turns, and loads nothing on unrelated turns', async () => {
  const cases: Array<{
    chosen: string
    expectedSlug: string | null
    label: string
    probability: number
    prompt: string
  }> = [
    {
      chosen: 'cto-onboarding',
      expectedSlug: 'cto-onboarding',
      label: 'Czech onboarding request',
      probability: 0.91,
      prompt: 'ahoj, pojďme nastavit jak v tomhle repu budem stavět a co hlídat',
    },
    {
      chosen: 'cto-onboarding',
      expectedSlug: 'cto-onboarding',
      label: 'Slang + misspelled onboarding request',
      probability: 0.84,
      prompt: 'yo lets onbord the cto for this projct pls',
    },
    {
      chosen: 'retro',
      expectedSlug: 'retro',
      label: 'Retrospective request',
      probability: 0.88,
      prompt: 'co se nam pokazilo v tomhle sprintu, udelejme retro',
    },
    {
      chosen: 'none',
      expectedSlug: null,
      label: 'Unrelated casual chat loads zero skill tokens',
      probability: 0.95,
      prompt: 'jak se dneska mas? co je k obedu?',
    },
    {
      chosen: 'implement',
      expectedSlug: null,
      label: 'Low-confidence pick (< 0.7) is ignored rather than bloating context',
      probability: 0.69,
      prompt: 'hm maybe check that file later',
    },
  ]

  for (const tc of cases) {
    let seenRequest: unknown = null
    let seenCriteriaKeys: string[] = []
    const decide: RunDecisionEvaluator = async (input) => {
      seenRequest = input.state['request']
      const question = input.questions['skill']
      seenCriteriaKeys = question && question.type === 'choice' ? Object.keys(question.criteria) : []
      return {
        skill: {
          choice: tc.chosen,
          probabilities: { [tc.chosen]: tc.probability },
          type: 'choice',
        },
      }
    }

    const picked = await pickSkillForTurn({
      decide,
      prompt: tc.prompt,
      skillPickerEnabled: true,
      skills: ALL_CURATED,
    })

    assert.equal(seenRequest, tc.prompt, tc.label)
    assert.ok(seenCriteriaKeys.includes('none'), `${tc.label}: criteria must include explicit none`)
    assert.ok(seenCriteriaKeys.includes('cto-onboarding'), `${tc.label}: criteria must include enabled skills`)
    assert.equal(picked?.skill.slug ?? null, tc.expectedSlug, tc.label)
    if (tc.expectedSlug) {
      assert.match(picked!.renderedBlock, new RegExp(`<skill_instructions slug="${tc.expectedSlug}"`))
    }
  }

  // Disabled picker or null decide skips Jev entirely
  assert.equal(
    await pickSkillForTurn({
      decide: null,
      prompt: 'onboard CTO',
      skillPickerEnabled: true,
      skills: ALL_CURATED,
    }),
    null,
  )
  assert.equal(
    await pickSkillForTurn({
      decide: async () => { throw new Error('Should not be called when disabled') },
      prompt: 'onboard CTO',
      skillPickerEnabled: false,
      skills: ALL_CURATED,
    }),
    null,
  )
})

test('prompt cache key stays byte-identical with 0 skills, 10 enabled skills, or a Jev-picked skill', async () => {
  const baseContext = {
    agent: {
      agentKind: 'shared',
      effort: 'medium',
      id: 'agent-1',
      model: 'claude-sonnet-4-5',
      name: 'CTO',
      ownerUserId: null,
      parentAgentId: null,
      provider: 'anthropic',
      role: 'engineering',
      speakingStyle: null,
      systemManaged: false,
      systemPrompt: 'You are the project CTO.',
      visibility: 'team',
    },
    channel: {
      id: 'channel-1',
      organizationId: 'org-1',
      projectId: 'project-1',
      systemChannelType: null,
      teamId: 'team-1',
      visibility: 'public',
    },
    run: {
      id: 'run-1',
      threadId: 'thread-1',
    },
  } as unknown as RunContext

  const baseTools = [
    { description: 'catalog', inputSchema: { properties: {}, type: 'object' }, toolName: 'tool_catalog' },
  ]

  const msgsNoSkills = buildModelPrompt([], baseContext, 'Let us onboard the CTO.', null)
  const keyNoSkills = buildPromptCacheKey('claude-sonnet-4-5', [msgsNoSkills[0]!], baseTools)

  // With 10 skills enabled, descriptions stay inside tool_catalog guide — anchor [0] is unchanged.
  const msgsTenSkills = buildModelPrompt([], baseContext, 'Let us onboard the CTO.', null)
  const keyTenSkills = buildPromptCacheKey('claude-sonnet-4-5', [msgsTenSkills[0]!], baseTools)
  assert.equal(keyTenSkills, keyNoSkills)

  // With a Jev-picked skill injected AFTER the stable anchor (before final user turn),
  // anchor [0] is STILL byte-identical!
  const picked = await pickSkillForTurn({
    decide: async () => ({
      skill: {
        choice: 'cto-onboarding',
        probabilities: { 'cto-onboarding': 0.94 },
        type: 'choice',
      },
    }),
    prompt: 'Let us onboard the CTO.',
    skillPickerEnabled: true,
    skills: ALL_CURATED,
  })
  assert.ok(picked)
  const withPicked = [
    ...msgsTenSkills.slice(0, -1),
    coverProviderInputComponent({ content: picked.renderedBlock, role: 'system' as const }, 'prompt_system'),
    msgsTenSkills[msgsTenSkills.length - 1]!,
  ]
  const keyWithPicked = buildPromptCacheKey('claude-sonnet-4-5', [withPicked[0]!], baseTools)
  assert.equal(keyWithPicked, keyNoSkills)
})

test('skill_load loads instructions and references, preloads granted tools, and enforces the 3-skill cap', async () => {
  const catalog = new ToolCatalog([
    {
      capabilityBrief: 'Knowledge docs',
      capabilityId: 'knowledge',
      capabilityLabel: 'Knowledge',
      descriptor: { description: 'Read kb page', inputSchema: { properties: {}, type: 'object' }, toolName: 'kb_list' },
      summary: 'List KB pages',
    },
    {
      capabilityBrief: 'Knowledge docs',
      capabilityId: 'knowledge',
      capabilityLabel: 'Knowledge',
      descriptor: { description: 'Search kb', inputSchema: { properties: {}, type: 'object' }, toolName: 'kb_search' },
      summary: 'Search KB',
    },
  ])

  const skillRuntime = createRunSkillRuntimeState(ALL_CURATED.slice(0, 4))
  const ctx = {
    agentId: 'agent-1',
    channel: { id: 'channel-1', organizationId: 'org-1', projectId: 'project-1', teamId: 'team-1' },
    run: { id: 'run-1', interactive: true, originatingUserId: 'user-1', threadId: 'thread-1' },
    skillRuntime,
    toolCatalog: catalog,
  } as unknown as BuiltinToolRuntimeContext

  // 1. Load cto-onboarding: verifies instructions + preloads kb_list & kb_search (ignoring ungranted tools cleanly)
  const first = await dispatchSkillOrCorrectionTool('skill_load', { skillId: 'cto-onboarding' }, ctx)
  assert.ok(first)
  assert.equal(first.success, true)
  const firstData = JSON.parse(first.output) as {
    instructions: string
    preloadedTools: string[]
    references: string[]
    slug: string
  }
  assert.equal(firstData.slug, 'cto-onboarding')
  assert.match(firstData.instructions, /development\.md/)
  assert.deepEqual(firstData.references, ['capabilities.md'])
  assert.ok(firstData.preloadedTools.includes('kb_list'))
  assert.ok(firstData.preloadedTools.includes('kb_search'))

  // 2. Load optional reference capabilities.md on demand
  const ref = await dispatchSkillOrCorrectionTool(
    'skill_load',
    { reference: 'capabilities.md', skillId: 'cto-onboarding' },
    ctx,
  )
  assert.ok(ref?.success)
  const refData = JSON.parse(ref.output) as { body: string; reference: string }
  assert.equal(refData.reference, 'capabilities.md')
  assert.match(refData.body, /Paired Executor/)

  // 3. Unknown reference is refused
  const badRef = await dispatchSkillOrCorrectionTool(
    'skill_load',
    { reference: 'missing.md', skillId: 'cto-onboarding' },
    ctx,
  )
  assert.equal(badRef?.success, false)

  // 4. Unenabled skill is refused
  const unenabled = await dispatchSkillOrCorrectionTool('skill_load', { skillId: 'retro' }, ctx)
  assert.equal(unenabled?.success, false)

  // 5. Loading 2nd and 3rd skills succeeds; 4th distinct skill is refused (SKILLS_PER_RUN_MAX = 3)
  const s2 = await dispatchSkillOrCorrectionTool('skill_load', { skillId: ALL_CURATED[1]!.slug }, ctx)
  const s3 = await dispatchSkillOrCorrectionTool('skill_load', { skillId: ALL_CURATED[2]!.slug }, ctx)
  const s4 = await dispatchSkillOrCorrectionTool('skill_load', { skillId: ALL_CURATED[3]!.slug }, ctx)
  assert.equal(s2?.success, true)
  assert.equal(s3?.success, true)
  assert.equal(s4?.success, false)
  assert.match(s4!.output, /At most 3 skills/)
})
