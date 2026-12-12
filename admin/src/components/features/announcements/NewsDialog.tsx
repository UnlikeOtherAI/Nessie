import { useTranslation } from 'react-i18next'
import { Dialog } from '../../shared/Dialog'
import { NewsReader } from './NewsReader'

export const NewsDialog = ({ onClose, routeTabs }: { onClose: () => void; routeTabs?: boolean }) => {
  const { t } = useTranslation('announcements')
  return <Dialog fillHeight maxHeight="min(80dvh, 52rem)" maxWidth="52rem"
    onClose={onClose} open size="xl" title={t('newsTitle')}>
    <NewsReader routeTabs={routeTabs} />
  </Dialog>
}
