import type { BuiltinToolDefinition } from './builtin-tools-types.js'
import { REPEAT_READ_FRESH_PROPERTY, repeatReadSentence } from './builtin-repeat-reads.js'

export const PLATFORM_SKILL_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 'skills_list', category: 'knowledge', label: 'Skills catalogue', safe: true,
    summary: 'Search skills this agent may use at the versions admitted to this run.',
    description: 'Search a bounded page of eligible published skill names, categories and descriptions. '
      + 'Use skill_read to open the relevant SKILL.md; the catalogue contains no instructions or document bodies.',
    parameters: { type: 'object', properties: {
      cursor: { type: 'string', description: 'nextCursor from the preceding catalogue page' },
      limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum summaries, default 10' },
      query: { type: 'string', maxLength: 200, description: 'Search the skill name or purpose' },
      categoryId: { type: 'string', format: 'uuid', description: 'Category id from a preceding skills_list result' },
    } },
  },
  {
    id: 'skill_read', category: 'knowledge', label: 'Read skill', safe: true,
    summary: 'Read published skill instructions or references at an immutable revision.',
    description: 'Open SKILL.md or a bundle-relative reference path from a published skill. '
      + 'Returns a JSON receipt header followed by bounded Markdown. Continue with releaseId, versionId and nextOffset; '
      + 'use the same releaseId for referenced documents. Only explicit relative paths inside this bundle are allowed. '
      + 'Guidance never grants tools, permissions, credentials or access to tenant data.'
      + repeatReadSentence('Reading the same page'),
    parameters: { type: 'object', properties: {
      skillId: { type: 'string', description: 'Skill id from skills_list' },
      ...REPEAT_READ_FRESH_PROPERTY,
      path: { type: 'string', description: 'Bundle-relative Markdown path, default SKILL.md' },
      releaseId: { type: 'string', description: 'Exact published bundle revision; required for continuation' },
      versionId: { type: 'string', description: 'Exact document revision; required for continuation' },
      offset: { type: 'integer', minimum: 0, description: 'nextOffset from a preceding read' },
      limit: { type: 'integer', minimum: 1, maximum: 20_000, description: 'Maximum characters, default 12000' },
    }, required: ['skillId'] },
  },
  {
    id: 'correction_record', category: 'knowledge', label: 'Record correction', safe: false,
    requiresExplicitGrant: true, requiresPersonalAssistantGrant: true,
    summary: 'Save a developer correction or lesson to project or team memory.',
    description: 'Store a concise procedural correction in project or selected-team memory so future runs, ticket work, '
      + 'and coding sessions retrieve it automatically at session start. Rejects project scope when no project is in '
      + 'context, and refuses private/DM/protected channels or runs that consumed restricted sources.',
    parameters: { type: 'object', properties: {
      rule: { type: 'string', description: 'One clear, positive sentence stating what to do or verify.' },
      reason: { type: 'string', description: 'Short context explaining what went wrong or why the rule matters.' },
      scope: { type: 'string', enum: ['project', 'team'], description: 'project (default) or team.' },
    }, required: ['rule'] },
  },
  {
    id: 'correction_list', category: 'knowledge', label: 'List corrections', safe: true,
    summary: 'List active corrections for this project and selected team.',
    description: 'Read active and regressed project/team corrections (excluding private DM memories) '
      + 'with streak, recurrence, and recall counts before starting work, reviewing a diff, or running a retrospective.',
    parameters: { type: 'object', properties: {
      limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum corrections to return (default 10).' },
    } },
  },
  {
    id: 'correction_verify', category: 'knowledge', label: 'Verify correction', safe: false,
    requiresExplicitGrant: true, requiresPersonalAssistantGrant: true,
    summary: 'Record whether a remembered correction held or recurred during review or retro.',
    description: 'Mark an active project/team correction as kept (builds streak toward verified) or recurred '
      + '(marks regressed and prioritizes it at the top of future session starts).',
    parameters: { type: 'object', properties: {
      thoughtId: { type: 'string', description: 'Correction thought UUID from correction_list.' },
      verdict: { type: 'string', enum: ['kept', 'recurred'], description: 'Whether the correction held or recurred.' },
      notes: { type: 'string', description: 'Short evidence note (PR, ticket, or check result).' },
    }, required: ['thoughtId', 'verdict'] },
  },
  {
    id: 'correction_retire', category: 'knowledge', label: 'Retire correction', safe: false,
    requiresExplicitGrant: true, requiresPersonalAssistantGrant: true,
    summary: 'Retire a stale, superseded, or lint-graduated correction from active memory.',
    description: 'Mark an active project/team correction as retired so obsolete rules stop loading at session start.',
    parameters: { type: 'object', properties: {
      thoughtId: { type: 'string', description: 'Correction thought UUID from correction_list.' },
      reason: { type: 'string', description: 'Why it is retired (graduated to lint/CI, obsolete, or merged).' },
    }, required: ['thoughtId'] },
  },
  {
    id: 'retro_run_traces', category: 'knowledge', label: 'Inspect retro run traces', safe: true,
    requiresExplicitGrant: true, requiresPersonalAssistantGrant: true,
    summary: 'Summarize recent run friction, failing tool calls, retries, and before/after deltas for retro.',
    description: 'Inspect deterministic trace metrics across recent eligible runs in this project/channel: '
      + 'run outcomes, step/tool-call counts, failing tool hotspots with exact runId/toolCallId previews, '
      + 'consecutive failure retries (wheel-spinning), and optional before/after metrics around a timestamp '
      + '(such as when a correction or development.md change landed).',
    parameters: { type: 'object', properties: {
      days: { type: 'integer', minimum: 1, maximum: 30, description: 'Lookback window in days (default 14).' },
      limit: { type: 'integer', minimum: 1, maximum: 40, description: 'Maximum recent runs to inspect (default 20).' },
      sinceIso: { type: 'string', description: 'Optional ISO timestamp to split before/after metrics (inflection).' },
    } },
  },
]
