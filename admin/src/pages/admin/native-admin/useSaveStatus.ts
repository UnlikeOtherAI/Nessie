import { useTranslation } from 'react-i18next'
import type { AdminItem } from '../../../lib/native-admin-presentation'

export function useSaveStatus() {
  const { t } = useTranslation('common')
  return (id: string, save: { state: string; retry: () => void }, error: string | null): AdminItem[] => {
    if (save.state === 'failed') return [
      { id, kind: 'notice', tone: 'danger', label: error || t('autosave.failed') },
      { id: id + '-retry', kind: 'button', label: t('autosave.retry'), run: save.retry },
    ]
    if (save.state === 'saved' || save.state === 'saving') return [
      { id, kind: 'notice', label: t(save.state === 'saving' ? 'autosave.saving' : 'autosave.saved') },
    ]
    return []
  }
}
