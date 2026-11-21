import { useTranslation } from 'react-i18next'
import { Notice } from '../../../primitives/Notice'
import type { OutboxItem } from './outbox-model'

export const outboxDocumentShares = (item: OutboxItem, documents: ReadonlyMap<string, string>) => {
  const shares = new Map(item.documentShares?.map((share) => [share.pageId, share]))
  const willShare: string[] = []
  const blocked: string[] = []
  let checking = false
  for (const id of documents.keys()) {
    const share = shares.get(id)
    if (!share) checking = true
    else if (share.state === 'willShare') willShare.push(share.title)
    else if (share.state !== 'shared') blocked.push(share.title)
  }
  return { blocked, checking, willShare }
}

export const OutboxDocumentShares = ({ shares }: { shares: ReturnType<typeof outboxDocumentShares> }) => {
  const { t, i18n } = useTranslation('commsOutbox')
  const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' })
  return (
    <>
      {shares.blocked.length ? <Notice size="sm" tone="danger">
        {t('documentShares.blocked', { count: shares.blocked.length, names: list.format(shares.blocked) })}
      </Notice> : null}
      {shares.checking ? <Notice role="status" size="sm" tone="neutral">
        {t('documentShares.checking')}
      </Notice> : null}
      {shares.willShare.length && !shares.blocked.length && !shares.checking ? <Notice size="sm" tone="info">
        {t('documentShares.willShare', { count: shares.willShare.length, names: list.format(shares.willShare) })}
      </Notice> : null}
    </>
  )
}
