import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import { PageBody } from '../../shared/PageBody'
import { ScreenHeader } from '../../shared/ScreenHeader'

const Frame = ({ children, title }: { children: ReactNode; title: string }) => (
  <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={title} />
    <PageBody>{children}</PageBody>
  </div>
)

/** A review page while it is being read. */
export const ReviewScreenLoading = ({ title }: { title: string }) => {
  const { t } = useTranslation('common')
  return <Frame title={title}><p className="text-sm text-[color:var(--tx2)]">{t('loading')}</p></Frame>
}

/** A review page that could not be read: why, and what the reader can do about it. */
export const ReviewScreenError = ({ action, error, title }: {
  action: { label?: string; onSelect: () => void }
  error: unknown
  title: string
}) => {
  const { t } = useTranslation('common')
  return (
    <Frame title={title}>
      <div className="grid max-w-2xl gap-4">
        <Notice role="alert" tone="danger">{error instanceof Error ? error.message : t('forms.actionFailed')}</Notice>
        <div><Button onClick={action.onSelect}>{action.label ?? t('retry')}</Button></div>
      </div>
    </Frame>
  )
}
