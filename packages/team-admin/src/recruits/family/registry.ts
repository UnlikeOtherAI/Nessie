import type { NessieRecruitAccess, NessieRecruitKey, NessieRecruitOfferedTo, ToolCategoryId } from '@nessie/schemas'

import type { NessieRecruit } from '../types.js'
import * as atlas from './atlas-instructions.js'
import * as atom from './atom-instructions.js'
import * as basil from './basil-instructions.js'
import * as clip from './clip-instructions.js'
import * as coach from './coach-instructions.js'
import * as digit from './digit-instructions.js'
import * as lingo from './lingo-instructions.js'
import * as sage from './sage-instructions.js'
import * as tick from './tick-instructions.js'

/*
 * The helpers a family can add (docs/plans/2026-11-17-family-teams/overview.md,
 * "The helpers"). Each is an ordinary recruit offered in the family interface.
 * Its texts are the exported strings of its instruction file, used as written,
 * and its method is one always-read platform skill with no page skills. Its
 * setup rows are the access its job needs (`access`), granted by the person
 * who adds it when they may, and the skill's.
 *
 * The instruction files say who a helper is for in a family's words
 * (`children`, `grownUps`); the store's universal words are the members a team
 * supervises and its adults.
 */

const OFFERED_TO = { children: 'supervised', grownUps: 'adults' } as const satisfies
  Record<string, NessieRecruitOfferedTo>

/** A tutor talks and reads a photo of the homework; it needs nothing else. */
const TUTOR_TOOLS = ['conversation', 'files'] as const satisfies readonly ToolCategoryId[]

const familyRecruit = (input: {
  access?: readonly NessieRecruitAccess[]
  audience: 'family'
  for: keyof typeof OFFERED_TO
  instructions: string
  key: NessieRecruitKey
  minimumAge?: number
  name: string
  personality: string
  role: string
  skillSlug: string
  toolCategories: readonly ToolCategoryId[]
}): NessieRecruit => ({
  access: input.access ?? [],
  instructions: input.instructions,
  interface: input.audience,
  key: input.key,
  // A helper is for the whole family to talk to, each in their own chat.
  memberConversations: true,
  minimumAge: input.minimumAge ?? null,
  name: input.name,
  offeredTo: OFFERED_TO[input.for],
  pageSkillSlugs: [],
  personality: input.personality,
  role: input.role,
  setupSteps: [],
  skillSlug: input.skillSlug,
  toolCategories: input.toolCategories,
})

export const FAMILY_RECRUITS: readonly NessieRecruit[] = [
  familyRecruit({
    audience: digit.DIGIT_AUDIENCE, for: digit.DIGIT_FOR, instructions: digit.DIGIT_INSTRUCTIONS, key: 'digit',
    minimumAge: digit.DIGIT_MINIMUM_AGE, name: digit.DIGIT_NAME, personality: digit.DIGIT_PERSONALITY,
    role: digit.DIGIT_ROLE, skillSlug: digit.DIGIT_SKILL_SLUG, toolCategories: TUTOR_TOOLS,
  }),
  familyRecruit({
    audience: lingo.LINGO_AUDIENCE, for: lingo.LINGO_FOR, instructions: lingo.LINGO_INSTRUCTIONS, key: 'lingo',
    minimumAge: lingo.LINGO_MINIMUM_AGE, name: lingo.LINGO_NAME, personality: lingo.LINGO_PERSONALITY,
    role: lingo.LINGO_ROLE, skillSlug: lingo.LINGO_SKILL_SLUG, toolCategories: TUTOR_TOOLS,
  }),
  familyRecruit({
    audience: atom.ATOM_AUDIENCE, for: atom.ATOM_FOR, instructions: atom.ATOM_INSTRUCTIONS, key: 'atom',
    minimumAge: atom.ATOM_MINIMUM_AGE, name: atom.ATOM_NAME, personality: atom.ATOM_PERSONALITY,
    role: atom.ATOM_ROLE, skillSlug: atom.ATOM_SKILL_SLUG, toolCategories: TUTOR_TOOLS,
  }),
  familyRecruit({
    audience: sage.SAGE_AUDIENCE, for: sage.SAGE_FOR, instructions: sage.SAGE_INSTRUCTIONS, key: 'sage',
    minimumAge: sage.SAGE_MINIMUM_AGE, name: sage.SAGE_NAME, personality: sage.SAGE_PERSONALITY,
    role: sage.SAGE_ROLE, skillSlug: sage.SAGE_SKILL_SLUG, toolCategories: TUTOR_TOOLS,
  }),
  familyRecruit({
    audience: coach.COACH_AUDIENCE, for: coach.COACH_FOR, instructions: coach.COACH_INSTRUCTIONS, key: 'coach',
    minimumAge: coach.COACH_MINIMUM_AGE, name: coach.COACH_NAME, personality: coach.COACH_PERSONALITY,
    role: coach.COACH_ROLE, skillSlug: coach.COACH_SKILL_SLUG, toolCategories: TUTOR_TOOLS,
  }),
  // Keeps the family's lists (boards) and its Meals note, reads photos of the fridge, reads the
  // family's week to plan around it, and fills a basket in the browser for a parent to approve.
  familyRecruit({
    access: ['lists', 'calendar_read', 'browser'],
    audience: basil.BASIL_AUDIENCE, for: basil.BASIL_FOR, instructions: basil.BASIL_INSTRUCTIONS, key: 'basil',
    name: basil.BASIL_NAME, personality: basil.BASIL_PERSONALITY, role: basil.BASIL_ROLE,
    skillSlug: basil.BASIL_SKILL_SLUG,
    toolCategories: ['conversation', 'files', 'knowledge', 'projects', 'web', 'browser'],
  }),
  // Reads the family's week and changes an entry when its owner asks, keeps dated things on the
  // family's lists and its Family week note, finds people, and reminds them.
  familyRecruit({
    access: ['calendar_read', 'calendar_write', 'lists'],
    audience: tick.TICK_AUDIENCE, for: tick.TICK_FOR, instructions: tick.TICK_INSTRUCTIONS, key: 'tick',
    name: tick.TICK_NAME, personality: tick.TICK_PERSONALITY, role: tick.TICK_ROLE,
    skillSlug: tick.TICK_SKILL_SLUG,
    toolCategories: ['conversation', 'files', 'knowledge', 'email-calendar', 'scheduling', 'team'],
  }),
  // Works with the family's notes and documents, reads the asking parent's own email for what is
  // due, signs in through the browser's secret requests, and chases deadlines.
  familyRecruit({
    access: ['browser', 'email_read'],
    audience: clip.CLIP_AUDIENCE, for: clip.CLIP_FOR, instructions: clip.CLIP_INSTRUCTIONS, key: 'clip',
    name: clip.CLIP_NAME, personality: clip.CLIP_PERSONALITY, role: clip.CLIP_ROLE,
    skillSlug: clip.CLIP_SKILL_SLUG,
    toolCategories: ['conversation', 'files', 'knowledge', 'browser', 'scheduling'],
  }),
  // Finds and costs holidays on the web (flight search, the browser), keeps its Holidays note, designs an
  // email from the newsletter designs and sends it to the family members who switched its emails on, on
  // the schedule the family chose.
  familyRecruit({
    access: ['browser', 'email_subscribers'],
    audience: atlas.ATLAS_AUDIENCE, for: atlas.ATLAS_FOR, instructions: atlas.ATLAS_INSTRUCTIONS, key: 'atlas',
    name: atlas.ATLAS_NAME, personality: atlas.ATLAS_PERSONALITY, role: atlas.ATLAS_ROLE,
    skillSlug: atlas.ATLAS_SKILL_SLUG,
    toolCategories: ['conversation', 'files', 'knowledge', 'web', 'browser', 'scheduling', 'newsletter',
      'agent-mailbox'],
  }),
]
