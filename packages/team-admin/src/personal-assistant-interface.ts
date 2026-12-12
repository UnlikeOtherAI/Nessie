import type { TeamInterface } from '@nessie/schemas'

import {
  FAMILY_ASSISTANT_CHILD_ADDENDUM,
  FAMILY_ASSISTANT_HOUSEHOLD_ADDENDUM,
} from './recruits/family/assistant-instructions.js'

/*
 * The Personal Assistant's instructions for the interface of the team it works
 * in (docs/standards/personal-assistant-tools.md → "In a household"). In a work
 * team it is what it has always been. In a family it is called Nessie and
 * takes the household addendum after its own instructions, or the child
 * addendum when its owner is supervised in the team; its tools do not change.
 * The team's interface and whether the owner is supervised are the only
 * inputs. The interface is read by the caller through
 * `readTeamInterface`, which the family build contract allows for exactly this
 * (docs/plans/2026-11-17-family-teams/build.md, "How family is represented").
 */

/** What a family's Personal Assistant is called, in the prompt and on the family's screens. */
export const HOUSEHOLD_ASSISTANT_NAME = 'Nessie'

export type PersonalAssistantInterfaceInstructions = {
  /** Text the prompt adds after the assistant's own instructions. */
  addendum: string
  /** The name the prompt introduces the assistant by. */
  name: string
}

/**
 * Null in a work team: the Personal Assistant keeps its own name and
 * instructions. In a family, a supervised owner's assistant takes the child
 * addendum in place of the household one; the supervision layer above it
 * carries their age and the guidance.
 */
export const personalAssistantInstructionsFor = (
  teamInterface: TeamInterface,
  owner: { supervised: boolean } = { supervised: false },
): PersonalAssistantInterfaceInstructions | null =>
  teamInterface === 'family'
    ? {
      addendum: owner.supervised ? FAMILY_ASSISTANT_CHILD_ADDENDUM : FAMILY_ASSISTANT_HOUSEHOLD_ADDENDUM,
      name: HOUSEHOLD_ASSISTANT_NAME,
    }
    : null
