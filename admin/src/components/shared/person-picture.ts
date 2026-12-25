import { createContext, type ReactNode } from 'react'

import type { AvatarSources } from './UserAvatar'

export type PersonPicture = AvatarSources & { displayName: string | null; size: number }

/**
 * How an interface draws a person wherever a shared screen shows `UserAvatar`.
 * Empty in the work interface, which has the shared identity tile; the family
 * shell gives its own disc, so a person looks the same in a shared
 * conversation as on the family's screens.
 */
export const PersonPictureContext = createContext<((person: PersonPicture) => ReactNode) | null>(null)
