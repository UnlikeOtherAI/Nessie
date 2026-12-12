import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { documentHistoryFeed, useDocumentHistory } from '../../../facades/knowledge/history'
import { Disclosure } from '../../shared/Disclosure'
import { ActivityGroup } from '../../shared/activity/ActivityGroup'
import { SectionLabel } from '../../primitives/SectionLabel'

/**
 * A document's Activity group, under its text (docs/standards/history-reads.md):
 * what changed on it and who changed it. Behind the shared fold, like the
 * other groups on the page, and read only when it is opened — so opening a
 * document costs no extra read.
 */
export const DocumentActivity = ({ pageId }: { pageId: string }) => {
  const { t } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const history = useDocumentHistory(pageId, { enabled: open })
  return (
    <section className="mt-8 border-t border-[color:var(--sep)] pt-2" data-testid="document-activity">
      <Disclosure label={<SectionLabel size="2xs">{t('activity.title')}</SectionLabel>} onOpenChange={setOpen}>
        {open ? <ActivityGroup feed={documentHistoryFeed(history)} /> : null}
      </Disclosure>
    </section>
  )
}
