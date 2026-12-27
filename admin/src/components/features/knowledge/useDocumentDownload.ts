import { useTranslation } from 'react-i18next'
import { downloadErrorKey } from '../../../hooks/useViewerDownload'
import { useMutation } from '../../../providers/useContentMutation'

/** Download a chosen version or export once. A failed transfer stays on its owning surface. */
export const useDocumentDownload = <T,>(download: (input: T) => Promise<void> | void) => {
  const { t } = useTranslation('common')
  const action = useMutation({
    mutationFn: async (input: T) => download(input),
    networkMode: 'always',
    retry: false,
  })
  return {
    download: action.mutate,
    error: action.isError ? t(downloadErrorKey(action.error)) : undefined,
    pending: action.isPending,
    target: action.variables,
  }
}
