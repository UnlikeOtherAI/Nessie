import type { SkillRecord } from '@nessie/schemas'

/**
 * Who and what the skills fixture is about: one organisation, four people,
 * three agents and three skills — one provided by Nessie, two custom, one of
 * them a member's own. The server half (`fixture-server.ts`) answers from
 * these; nothing here talks to a network.
 */

export const ORG = '71000000-0000-4000-8000-000000000001'
export const PROJECT = '71000000-0000-4000-8000-000000000004'
export const TEAM = '71000000-0000-4000-8000-000000000002'
export const WRITER = '71000000-0000-4000-8000-000000000020'
export const OUTREACH = '71000000-0000-4000-8000-000000000021'
export const PA = '71000000-0000-4000-8000-000000000022'
export const CURATED = '71000000-0000-4000-8000-000000000030'
export const RELEASE_NOTES = '71000000-0000-4000-8000-000000000031'
export const TRIAGE = '71000000-0000-4000-8000-000000000032'
export const HOUSE_STYLE = '71000000-0000-4000-8000-000000000040'

export type Person = { id: string; name: string; email: string }
export const PETRA: Person = { email: 'petra@example.test', id: '71000000-0000-4000-8000-000000000010', name: 'Petra' }
export const JANA: Person = { email: 'jana@example.test', id: '71000000-0000-4000-8000-000000000012', name: 'Jana' }
export const MIRA: Person = { email: 'mira@example.test', id: '71000000-0000-4000-8000-000000000013', name: 'Mira' }
export const ONDREJ: Person = { email: 'ondrej@example.test', id: '71000000-0000-4000-8000-000000000011', name: 'Ondrej' }
export const PEOPLE = [PETRA, JANA, MIRA, ONDREJ]

/** `?viewer=`: who is signed in and their organisation role. `creator` is Mira, who wrote Release notes. */
export type Viewer = 'owner' | 'admin' | 'member' | 'creator'
export const VIEWERS: Record<Viewer, { person: Person; orgRole: 'owner' | 'admin' | 'member' }> = {
  owner: { orgRole: 'owner', person: PETRA },
  admin: { orgRole: 'admin', person: JANA },
  member: { orgRole: 'member', person: ONDREJ },
  creator: { orgRole: 'member', person: MIRA },
}

export const NOW = Date.UTC(2026, 8, 29, 9, 0, 0)
export const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()

export const CURATED_INSTRUCTIONS = `# Check against the rules

You have \`rule_check\`. It takes resources and rules and answers, per rule,
whether the resource breaks it, how sure it is, and where. It does not fix
anything and it does not decide anything: you do.

## When to check
Check before you hand something over, when what you hand over must meet rules
somebody wrote: a ticket's acceptance criteria, a document's writing rules, a
team's coding standards.`

export const RELEASE_NOTES_INSTRUCTIONS = `# Release notes

Group the merged pull requests by area, lead with what a person can now do,
and name every breaking change first. See https://example.test/style for the
house style, and keep the tone the reference file describes.`

type SkillSeed = Omit<SkillRecord, 'enabledAgentCount' | 'viewerCanEdit'>

export const SKILL_SEEDS: SkillSeed[] = [
  {
    archivedAt: null,
    artifactHash: 'a'.repeat(64),
    createdAt: ago(60 * 24 * 30),
    createdBy: { actorType: 'system', actorId: 'nessie' },
    curatedSlug: 'check-against-the-rules',
    description: 'Check a draft, a document, a ticket’s result, a diff or an email draft against written rules before finishing it.',
    id: CURATED,
    instructions: CURATED_INSTRUCTIONS,
    kind: 'curated',
    name: 'Check against the rules',
    organizationId: ORG,
    references: [],
    revision: 1,
    rules: [
      'Never mark work finished while a rule check reports a broken rule you did not fix or explain.',
      'Never present a rule check’s verdict as approval, permission or a decision someone else owns.',
    ],
    slug: 'check-against-the-rules',
    toolIds: ['rule_check', 'kb_page_read', 'ticket_read'],
    updatedAt: ago(60 * 24 * 30),
  },
  {
    archivedAt: null,
    artifactHash: 'b'.repeat(64),
    createdAt: ago(60 * 24 * 3),
    createdBy: { actorType: 'user', actorId: MIRA.id },
    curatedSlug: null,
    description: 'Write release notes from a list of merged pull requests, grouped by area, breaking changes first.',
    id: RELEASE_NOTES,
    instructions: RELEASE_NOTES_INSTRUCTIONS,
    kind: 'custom',
    name: 'Release notes',
    organizationId: ORG,
    references: [{
      bytes: 812, contentHash: 'c'.repeat(64), createdAt: ago(60 * 24 * 3), id: HOUSE_STYLE,
      mimeType: 'text/markdown', name: 'house-style.md',
    }],
    revision: 3,
    rules: ['Name every breaking change first.'],
    slug: 'release-notes',
    toolIds: ['kb_page_read', 'group:knowledge'],
    updatedAt: ago(60 * 5),
  },
  {
    archivedAt: null,
    artifactHash: 'd'.repeat(64),
    createdAt: ago(60 * 24),
    createdBy: { actorType: 'user', actorId: PETRA.id },
    curatedSlug: null,
    description: 'Triage a bug report before anyone picks it up: reproduce, classify, and say what is missing.',
    id: TRIAGE,
    instructions: '# Triage bugs\n\nRead the report, then the ticket. Ask for a reproduction when none is given.',
    kind: 'custom',
    name: 'Triage bugs',
    organizationId: ORG,
    references: [],
    revision: 1,
    rules: ['Never close a report without a reproduction.', 'Name the component in the title.'],
    slug: 'triage-bugs',
    toolIds: ['ticket_read'],
    updatedAt: ago(60 * 24),
  },
]

/** `SKILL.md` as a folder upload pastes it: a valid file with one unknown tool. */
export const IMPORT_SKILL_MD = [
  '---',
  'name: weekly-summary',
  'description: Summarise a channel’s week for people who were away.',
  'nessie:',
  '  tools: [message_history, no_such_tool]',
  '  rules:',
  '    - Never quote a private conversation.',
  '---',
  '# Weekly summary',
  '',
  'Read the week, then write five lines.',
  '',
].join('\n')
