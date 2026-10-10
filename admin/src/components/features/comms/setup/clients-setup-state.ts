import type { CommsEndpoint } from '@nessie/schemas'

import { getStoredJson, setStoredJson } from '../../../../lib/storage'

/**
 * What a team has set up in Clients, read from structural facts alone: a
 * channel exists or it does not, a CRM is chosen or it is not. Nothing here
 * guesses from content, and nothing is stored about it beyond one choice the
 * person makes in their own browser — whether the introduction was seen.
 */

export const INTRO_SEEN_KEY = 'nessie.admin.clients.intro-seen'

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

export const introSeen = (): boolean => getStoredJson(INTRO_SEEN_KEY) === true

export const rememberIntroSeen = (): void => setStoredJson(INTRO_SEEN_KEY, true)

/** Clears the remembered choice; a fixture or a test starts over with it. */
export const forgetIntroSeen = (): void => setStoredJson(INTRO_SEEN_KEY, null)

/**
 * The introduction opens over a first-time section the person has not yet
 * dismissed in this browser. A returning person, or one who pressed Not now,
 * lands straight on the setup steps.
 */
export const shouldIntroduce = (setup: ClientsSetup): boolean => isFirstTime(setup) && !introSeen()
