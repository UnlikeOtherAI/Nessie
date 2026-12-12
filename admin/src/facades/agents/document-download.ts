import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { downloadKnowledgeSpaces } from '../knowledge/bulk-download'
import { exportName } from '../knowledge/bulk-export-plan'

export const useDownloadAgentDocuments = () => {
  const api = useApiClient()
  const { token } = useAuthSession()
  return useMutation({
    mutationFn: async (agent: { id: string; name: string }) => {
      const spaces = await api.get<{ id: string; name: string; pageCount: number }[]>(
        `/api/v1/agents/${agent.id}/deletion-documents`,
      )
      await downloadKnowledgeSpaces(api, token, spaces, `${exportName(agent.name)}.zip`)
    },
  })
}
