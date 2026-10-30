import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'
import { EmptyState } from '../../../shared/EmptyState'

/** Files has no inventory reader yet; do not imply an empty attachment list. */
export const ChannelFilesPanel = ({ onOpenMessages }: { onOpenMessages: () => void }) => {
  const { t } = useTranslation('channels')
  return (
    <section className="px-[var(--page-gutter)] py-5" aria-label={t('tabs.files')}>
      <EmptyState
        className="text-center"
        title={
          <>
            <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-[var(--radius-md)] bg-[var(--overlay-weak)] text-[color:var(--tx2)]">
              <Icon name="paperclip" size="lg" />
            </span>
            <h2 className="text-base font-semibold leading-6">{t('files.unavailable')}</h2>
          </>
        }
        action={
          <button className="admin-button admin-button-primary min-h-11" onClick={onOpenMessages} type="button">
            {t('files.openMessages')}
          </button>
        }
      >
        <p className="mx-auto max-w-sm">{t('files.messageAttachments')}</p>
      </EmptyState>
    </section>
  )
}
