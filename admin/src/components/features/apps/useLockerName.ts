import { useCallback } from 'react'

import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { appText } from '../../../i18n/apps'
import { useActorNames } from '../../shared/ActorName'
import type { LockerName } from './app-lock-presentation'

/**
 * Who set a lock, by the user id the lock carries and nothing else: the name
 * comes from the people directory the admin already reads (`useActorNames`),
 * so no surface stores or copies one. "you" for the viewer; null — and the
 * sentence says only when — for somebody the directory does not list.
 */
export const useLockerName = (): LockerName => {
  const { me } = useAuthSession()
  const resolveActor = useActorNames()
  const viewerId = me?.user.id ?? null
  return useCallback((userId: string) => {
    if (userId === viewerId) return appText('locks.you')
    const actor = resolveActor('user', userId)
    return actor.named ? actor.name : null
  }, [resolveActor, viewerId])
}
