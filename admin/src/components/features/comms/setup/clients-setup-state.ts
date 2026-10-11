import type { CommsEndpoint } from '@nessie/schemas'

import { getStoredJson, setStoredJson } from '../../../../lib/storage'

/**
 * What a team has set up in Clients, read from structural facts alone: a
 * channel exists or it does not, a CRM is chosen or it is not. Nothing here
 * guesses from content, and nothing is stored about it beyond one choice the
 * person makes in their own browser — that they started the trial.
 */

export const TRIAL_STARTED_KEY = 'nessie.admin.clients.trial-started'

export type ClientsSetup = {
  /** The channels the reader can see, across every Clients team. */
  channels: readonly Pick<CommsEndpoint, 'id' | 'label' | 'provider'>[]
  /** Whether the reader's active team has a CRM chosen (`null` while unknown). */
  recordsProvider: 'deepcrm' | 'hubspot' | null
  /** Whether the reads that decide the above have landed. */
  loaded: boolean
}

/**
 * The section is first-time while nothing is set up: no channel anywhere the
 * reader can see. A CRM alone does not count, because without a channel the
 * Inbox is still empty and the three steps are still the page.
 */
export const isFirstTime = (setup: ClientsSetup): boolean => setup.loaded && setup.channels.length === 0

/**
 * The trial is a choice this browser remembers until the paid section
 * exists server-side; the introduction is the only place it is made.
 */
export const trialStarted = (): boolean => getStoredJson(TRIAL_STARTED_KEY) === true

export const rememberTrialStarted = (): void => setStoredJson(TRIAL_STARTED_KEY, true)

/** Clears the remembered choice; a fixture or a test starts over with it. */
export const forgetTrialStarted = (): void => setStoredJson(TRIAL_STARTED_KEY, null)

/**
 * The introduction stands in front of a first-time section until the trial
 * is started in this browser: a person who went back sees it again next time,
 * and one who started the trial lands straight on the setup steps.
 */
export const shouldIntroduce = (setup: ClientsSetup): boolean => isFirstTime(setup) && !trialStarted()
