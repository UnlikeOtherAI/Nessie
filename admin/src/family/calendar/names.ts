import { userDisplayLabel } from '../../lib/user-display-label'

/** The first word of a name: a family calls its people by it. */
export const firstName = (displayName: string | null): string => userDisplayLabel(displayName).split(/\s+/u)[0] ?? ''
