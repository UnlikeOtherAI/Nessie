import { useTranslation } from 'react-i18next'
import type { AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'

export type AccountFrame = AdminPublisher & AdminScreen

/** Keep the account mounted below each settings sheet and restore it after a confirmation. */
export function useAccountSection(frame: AccountFrame) {
  const { t } = useTranslation('common')
  return (title: string, close: () => void): AccountFrame => ({
    title, items: [],
    publish: screen => frame.publish({ title: frame.title, items: frame.items, sessionView: frame.sessionView,
      sheet: screen.sheet ?? {
      title: screen.title, close, items: [...screen.items, { id: 'exit-panel', kind: 'button', label: t('close'), run: close }],
    } }),
  })
}
