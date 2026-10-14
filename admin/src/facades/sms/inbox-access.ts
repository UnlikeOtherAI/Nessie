import { useEffect, useRef } from 'react'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useSmsAction } from './hooks'

/** Original allocators repair an older number's omitted grant through fresh human admission. */
export const useSmsInboxAccess = (endpointId: string | undefined, enabled: boolean) => {
  const action = useSmsAction()
  const { mutate } = action
  const content = useTeamContentContext()
  const started = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!enabled || !endpointId) return
    const key = content.generation + ':' + endpointId
    if (started.current === key) return
    started.current = key
    mutate({ path: 'endpoints/' + endpointId + '/inbox-access' })
  }, [content.generation, enabled, endpointId, mutate])
}
