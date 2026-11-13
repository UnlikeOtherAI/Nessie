import { Skeleton } from '../../primitives/Skeleton'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'

import { Notice } from '../../primitives/Notice'
import { SettingsPanel, type SettingsTabHostProps } from '../../shared/SettingsPanel'
import type { AdminScopeResolution } from '../../../lib/admin-scope'

type PendingResolution = Exclude<AdminScopeResolution, { status: 'ready' }>

type AdminScopeNoticeProps = {
  host: SettingsTabHostProps
  /** What the page says to somebody for whom none of its scopes is theirs. */
  refusal: ReactNode
  resolution: PendingResolution
  title: string
}

const body = (resolution: PendingResolution, refusal: ReactNode, t: TFunction<'settings'>): ReactNode => {
  switch (resolution.status) {
    case 'loading':
    case 'landing':
      return <Skeleton label={t('common.loading')} variant="detail" />
    case 'failed':
      return <Notice tone="danger">{t('organization.teamsLoadFailed')}</Notice>
    case 'refused':
      return <div className="text-sm text-[color:var(--tx2)]">{refusal}</div>
    case 'unavailable':
      return (
        <Notice tone="info">
          {t('organization.chooseAnotherScope')}
        </Notice>
      )
    case 'unknown':
      return (
        <Notice tone="warning">
          {t('organization.teamScopeUnavailable')}
        </Notice>
      )
  }
}

/**
 * Everything a scoped Organisation page shows before it has a scope to show:
 * loading, the landing redirect, a refusal, and an address naming a scope the
 * viewer may not use or one that does not exist. Each keeps the page's header
 * and its switch, so the way to a real scope stays on screen.
 */
export const AdminScopeNotice = ({ host, refusal, resolution, title }: AdminScopeNoticeProps) => {
  const { t } = useTranslation('settings')
  return (
    <SettingsPanel
      eyebrow={t('organization.organisation')}
      host={host}
      // Loading and landing are the page working out its scope, not a state
      // to show: the scoped page replaces this one as soon as it is known.
      pending={resolution.status === 'loading' || resolution.status === 'landing'}
      title={title}
    >
      {body(resolution, refusal, t)}
    </SettingsPanel>
  )
}
