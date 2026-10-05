import { readBoundaryNotice } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../primitives/icons'
import { ChatCardShell } from './ChatCardShell'

/**
 * "Stopped by the drafts-only boundary."
 *
 * The receipt for something a drafts-only run was refused. It is written by
 * the server where the refusal happens — never from the agent's own words —
 * so a person learns what was tried even from an agent that would not have
 * said. It offers nothing to press: the boundary has no approval, and what the
 * agent was refused is the person's to do themselves or not at all.
 *
 * Design: docs/plans/2026-10-05-finance-agent/ui.md §4.
 */
export const BoundaryNotice = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const { t } = useTranslation('channels')
  const notice = readBoundaryNotice(metadata)
  if (!notice) return null

  return (
    <ChatCardShell className="boundary-notice" testId="boundary-notice">
      <div className="boundary-notice-head">
        <Icon className="boundary-notice-mark" name="shieldAlert" size="md" />
        <span className="boundary-notice-title">{t('child.boundaryNotice.title')}</span>
      </div>
      <p className="boundary-notice-what">
        {t(`child.boundaryNotice.reason.${notice.reason}`, { agent: notice.agentName, target: notice.target })}
      </p>
      <p className="boundary-notice-limit">{t('child.boundaryNotice.limit')}</p>
    </ChatCardShell>
  )
}
