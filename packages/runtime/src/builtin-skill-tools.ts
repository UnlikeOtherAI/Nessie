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
]
