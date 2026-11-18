import type { FirstRunProgress, FirstRunStepState, MeResponse, NessieRecruitKey } from '@nessie/schemas'

import type { FamilyHelpTopic } from '../../lib/family-sign-up'
import { FAMILY_SETUP_PATH } from '../../lib/family-sign-up'
import { familyViewer } from '../../navigation/family-sections'

/**
 * The family's first run, one screen per step
 * (docs/standards/setup-flows.md → "A first run"). Every step is a route under
 * `/family/setup`, so Back and a reload behave; which steps a person gets
 * depends only on who they are in the family, never on what they typed.
 */
export const FAMILY_SETUP_STEPS = ['welcome', 'email', 'helpers', 'people', 'done'] as const
export type FamilySetupStep = typeof FAMILY_SETUP_STEPS[number]

export const isFamilySetupStep = (value: string | undefined): value is FamilySetupStep =>
  (FAMILY_SETUP_STEPS as readonly string[]).includes(value ?? '')

/** The steps that may wait: each offers "Do this later". */
export const SETUP_STEPS_THAT_CAN_WAIT: ReadonlySet<FamilySetupStep> = new Set(['email', 'helpers', 'people'])

export type FamilySetupViewer = {
  /** A child: a supervised member connects nothing and adds nobody. */
  supervised: boolean
  /** One of the family's parents (the team's owners and admins). */
  parent: boolean
  /**
   * The person who made the family: the organisation's owner. Everybody else
   * joined by invitation, parents included, and gets the short version.
   */
  madeTheFamily: boolean
}

export const familySetupViewer = (
  me: (Pick<MeResponse, 'user'> & { context?: Partial<Pick<MeResponse['context'], 'supervised'>> }) | null | undefined,
): FamilySetupViewer => {
  const viewer = familyViewer(me)
  return {
    supervised: viewer.supervised,
    parent: viewer.parent,
    madeTheFamily: !viewer.supervised && (me?.user.roleIds.includes('owner') ?? false),
  }
}

/**
 * Which steps this person gets, in order:
 * - the parent who made the family: all five;
 * - a grown-up who joined by invitation: Welcome, their own email and calendar, Done;
 * - a child: Welcome and Done.
 */
export const setupStepsFor = (viewer: FamilySetupViewer): FamilySetupStep[] => {
  if (viewer.supervised) return ['welcome', 'done']
  if (viewer.madeTheFamily && viewer.parent) return [...FAMILY_SETUP_STEPS]
  return ['welcome', 'email', 'done']
}

/**
 * Where a person opening setup lands: the first of their steps they have
 * neither finished nor put off. When every one is passed, setup was reopened
 * on purpose (from Me), so it starts again at Welcome.
 */
export const nextSetupStep = (steps: readonly FamilySetupStep[], progress: FirstRunProgress): FamilySetupStep =>
  steps.find((step) => progress.steps[step] === undefined) ?? steps[0] ?? 'welcome'

/** Whether the person has passed every step of their setup, Done included. */
export const setupFinished = (steps: readonly FamilySetupStep[], progress: FirstRunProgress): boolean =>
  steps.every((step) => progress.steps[step] !== undefined)

export const stepAfter = (steps: readonly FamilySetupStep[], step: FamilySetupStep): FamilySetupStep | null =>
  steps[steps.indexOf(step) + 1] ?? null

export const stepBefore = (steps: readonly FamilySetupStep[], step: FamilySetupStep): FamilySetupStep | null => {
  const index = steps.indexOf(step)
  return index > 0 ? steps[index - 1] ?? null : null
}

/**
 * "Step 2 of 4": Done is the end, not a step to count, and a setup of one
 * counted step shows no count at all.
 */
export const stepCount = (
  steps: readonly FamilySetupStep[],
  step: FamilySetupStep,
): { number: number; total: number } | null => {
  const counted: readonly FamilySetupStep[] = steps.filter((entry) => entry !== 'done')
  const index = counted.indexOf(step)
  return index < 0 || counted.length < 2 ? null : { number: index + 1, total: counted.length }
}

/** The progress with one step recorded; the rest are kept as they were. */
export const withStep = (
  progress: FirstRunProgress,
  step: FamilySetupStep,
  state: FirstRunStepState,
): FirstRunProgress => ({ steps: { ...progress.steps, [step]: state } })

export const familySetupStepPath = (step: FamilySetupStep): string => `${FAMILY_SETUP_PATH}/${step}`

type SuggestedHelper = Exclude<NessieRecruitKey, 'sales-director'>

/** What each answer on the family website suggests; "a family chat" is Nessie, who is always there. */
const SUGGESTED_BY_TOPIC: Record<FamilyHelpTopic, readonly SuggestedHelper[]> = {
  homework: ['digit', 'coach'],
  shopping: ['basil'],
  calendar: ['tick'],
  paperwork: ['clip'],
  chat: [],
}

/** Without answers (made in the app, or answers from another tab): the three household helpers. */
const SUGGESTED_WITHOUT_ANSWERS: readonly SuggestedHelper[] = ['basil', 'tick', 'clip']

/**
 * The helpers Setup suggests, in the order the family website asked about
 * them. Answers that suggest nobody (only a family chat) suggest nobody: Nessie
 * is already every grown-up's own helper.
 */
export const suggestedHelpers = (help: readonly FamilyHelpTopic[] | null): SuggestedHelper[] =>
  help === null || help.length === 0
    ? [...SUGGESTED_WITHOUT_ANSWERS]
    : [...new Set(help.flatMap((topic) => SUGGESTED_BY_TOPIC[topic]))]

/**
 * What each access switch on a suggested helper starts as: on for everything
 * the parent may allow, except using the web, which starts off. Whether a
 * helper with the web may press a shop's own order button is a decision still
 * open (docs/plans/2026-11-17-family-teams/build.md → "Needs a person's
 * decision"); until it is made, a parent allows it later, on the helper's card.
 */
export const initialAccessChoice = (
  offers: readonly { access: string; canGrant: boolean }[],
): Record<string, boolean> =>
  Object.fromEntries(offers.map((offer) => [offer.access, offer.canGrant && offer.access !== 'browser']))

/**
 * What Add grants: exactly the access the parent may allow and left switched
 * on. Something the parent may not allow is never asked for, and using the web
 * is granted only when it was switched on by hand.
 */
export const accessToGrant = <Access extends string>(
  offers: readonly { access: Access; canGrant: boolean }[],
  allowed: Readonly<Record<string, boolean>>,
): Access[] => offers.flatMap((offer) => (offer.canGrant && allowed[offer.access] === true ? [offer.access] : []))
