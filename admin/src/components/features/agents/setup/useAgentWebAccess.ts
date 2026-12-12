import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useUpdateAgent } from '../../../../facades/agents/hooks'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import {
  buildToolPolicy,
  deepCrmToolState,
  ordinaryToolOptions,
  useDeepCrmToolSections,
  useDesignerToolCatalog,
} from '../../../../facades/designer/tool-catalog'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type { AgentRecord } from '../../../../lib/api-client'
import { webAccessState, webAccessTools, withWebAccess, type WebAccessState } from './web-access'

/**
 * An existing agent's web access as one switch that saves at once.
 *
 * An existing agent's tools are the Access tab's, not the page form's, so
 * this writes the way that tab does: the generic agent `PUT`, a whole
 * ordinary policy built over {@link ordinaryToolOptions} from what is stored
 * — never a protected key — with only the web tools moved. While the write is
 * in flight the switch shows what was asked for; a refusal puts it back.
 */
export const useAgentWebAccess = (agent: AgentRecord) => {
  const { t } = useTranslation('agentSetup')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const toolCatalog = useDesignerToolCatalog(isOrganizationAdmin)
  const deepCrm = useDeepCrmToolSections(agent.id)
  const updateAgent = useUpdateAgent()
  const [asked, setAsked] = useState<boolean | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const tools = useMemo(() => webAccessTools(toolCatalog.groups), [toolCatalog.groups])
  const stored = useMemo(
    () => ({ ...(agent.toolPolicy ?? {}), ...deepCrmToolState(deepCrm.options) }),
    [agent.toolPolicy, deepCrm.options],
  )
  const storedValue = webAccessState(tools, stored)

  // What was asked for stands until the stored agent says the same, so a
  // saved switch never flicks back for the frame before the refetch lands.
  useEffect(() => {
    if (asked !== null && storedValue === asked) setAsked(null)
  }, [asked, storedValue])

  const set = (enabled: boolean) => {
    setFailure(null)
    setSaved(false)
    setAsked(enabled)
    const toolPolicy = buildToolPolicy(
      ordinaryToolOptions(toolCatalog.options, deepCrm.options),
      withWebAccess(tools, stored, enabled),
    )
    updateAgent.mutate({ agentId: agent.id, toolPolicy }, {
      onError: (cause) => {
        setAsked(null)
        setFailure(formErrorMessage(cause, t('web.saveFailed')))
      },
      onSuccess: () => setSaved(true),
    })
  }

  const value: WebAccessState = asked ?? storedValue
  return {
    failure,
    /** The catalogue is read and names web tools: the switch has something to say. */
    ready: !toolCatalog.isLoading && !deepCrm.isLoading && tools.length > 0,
    saved,
    saving: updateAgent.isPending,
    set,
    value,
  }
}
