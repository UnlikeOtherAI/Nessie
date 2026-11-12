import { useTranslation } from 'react-i18next'

import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Notice } from '../../primitives/Notice'
import { Icon } from '../../primitives/icons'
import { GuideLink } from '../../shared/GuideLink'
import { CONNECT_PROGRAM_GUIDE_URL } from '../paired-agents/ConnectProgramGuide'

/** The Programs tab of the person's own Security page, the home of connecting a program. */
export const PROGRAMS_HOME_PATH = '/settings/security?tab=programs'

/**
 * The way from Apps to connecting ChatGPT, Claude or a coding agent *to*
 * Nessie. Apps lists what Nessie's agents connect out to, and a person who
 * wants the other direction looks here first, so the page says where that is
 * done and takes them there. It is a doorway: the address, the steps and the
 * code field stay in their one home (docs/standards/setup-flows.md).
 */
export const ProgramsDoorway = () => {
  const { t } = useTranslation('apps')
  const { t: shell } = useTranslation('shell')
  const { t: common } = useTranslation('common')
  const openRoute = useOpenRoute()
  // The home's name as the menus spell it, so it cannot drift from them.
  const place = [shell('overhaul.yourSettings'), shell('overhaul.settingsNav.security')].join(' › ')
  return (
    <Notice data-testid="apps-programs-doorway" padding="lg" radius="lg" tone="neutral">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="grid min-w-0 flex-1 basis-80 justify-items-start gap-1">
          <h2 className="text-sm font-semibold text-[color:var(--tx)]">{t('programsDoorway.title')}</h2>
          <p className="text-sm text-[color:var(--tx2)]">{t('programsDoorway.body')}</p>
          <GuideLink href={CONNECT_PROGRAM_GUIDE_URL}>{t('programsDoorway.guide')}</GuideLink>
        </div>
        <button className="admin-button admin-button-secondary inline-flex min-h-11 shrink-0 items-center gap-2"
          onClick={() => openRoute(PROGRAMS_HOME_PATH)} type="button">
          {common('setupDoorway.action', { place })}
          <Icon name="arrowRight" size="sm" />
        </button>
      </div>
    </Notice>
  )
}
