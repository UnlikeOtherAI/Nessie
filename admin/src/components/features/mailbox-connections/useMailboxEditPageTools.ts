import { useMemo, useRef, type RefObject } from 'react'
import type { EditableMailboxConnection } from '@nessie/schemas'

import { useUpdateMailbox } from '../../../facades/mailbox-connections/hooks'
import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { isCurrentTeamContent, readTeamContentContext } from '../../../lib/team-content-context'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { mailboxEditPageTools } from './mailbox-edit-page-tools'

/**
 * Registers the Edit doorway's page tools on its button, so a program on the
 * account page or the Clients channel reaches what the button reaches. They
 * retire with the button and with the team it was opened in.
 */
export const useMailboxEditPageTools = (root: RefObject<HTMLElement | null>, connectionId: string): void => {
  const apiClient = useApiClient()
  const update = useUpdateMailbox()
  const save = useRef(update.mutateAsync)
  save.current = update.mutateAsync
  const admitted = useRef(readTeamContentContext()).current
  const definitions = useMemo(() => mailboxEditPageTools({
    available: () => isCurrentTeamContent(admitted) && !!root.current?.isConnected,
    read: () => apiClient.get<EditableMailboxConnection>(`/api/v1/comms/mailbox-connections/${connectionId}`),
    save: (changes) => save.current({ connectionId, ...changes }),
  }), [admitted, apiClient, connectionId, root])
  useSiteAgentCapabilities(root, definitions, connectionId)
}
