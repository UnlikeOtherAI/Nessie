import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../primitives/icons'
import { HelpRailLayout, useHelpRail } from '../../shared/HelpRail'
import { PageBody, Section } from '../../shared/PageBody'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { SettingsGroup, SettingsLinkRow } from '../../shared/SettingsRows'
import { DeepTestAccessSteps } from './DeepTestAccessSteps'
import { useHeaderMark } from './deep-test-header'
import { DeepTestHelpRail } from './DeepTestHelpRail'
import type { DeepTestAccess } from '../../../lib/deep-test-model'

export type DeepTestWelcomeProps = {
  access: DeepTestAccess
  /** Said first on the page: that it runs on example data, while it does. */
  banner?: ReactNode
  /** Where the example report is: a finished review of made-up software. */
  exampleHref: string
  /** Open or closed to start; absent, open on a wide screen and closed where it would be a drawer. */
  initialHelpOpen?: boolean
  onAskToSign: () => void
  onNewProject: () => void
  onOpenAgreement: () => void
  onVerify: () => void
}

/**
 * Dev › DeepTest for somebody who cannot use it yet: what it does, an example
 * of what it reports, and the three steps to their first review. The steps
 * stand where the projects table will be, so the page a person learns here is
 * the page they come back to.
 */
export const DeepTestWelcome = ({
  access, banner, exampleHref, initialHelpOpen, onAskToSign, onNewProject, onOpenAgreement, onVerify,
}: DeepTestWelcomeProps) => {
  const { t } = useTranslation('deepTest')
  const mark = useHeaderMark(<Icon name="shieldAlert" />)
  const help = useHelpRail('deep-test', initialHelpOpen)
  // Somebody whose organisation has signed has one thing left to do, and is told so.
  const joining = access.agreement.state === 'signed'
  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<DeepTestHelpRail onClose={() => help.setOpen(false)} topic="start" />} wide={help.wide}>
      <ScreenHeader leading={mark} title={t('title')} />
      <PageBody>
        {banner}
        <div className="grid max-w-2xl gap-1.5" data-testid="deep-test-welcome">
          <p className="text-base text-[color:var(--tx)]">{t('welcome.lead')}</p>
          <p className="text-sm text-[color:var(--tx2)]">{t('welcome.how')}</p>
        </div>

        <div className="max-w-2xl">
          <SettingsGroup title={t('welcome.example.group')}>
            <SettingsLinkRow description={t('welcome.example.text')} leading={<Icon name="fileText" />}
              testId="deep-test-example-link" title={t('welcome.example.title')} to={exampleHref} />
          </SettingsGroup>
        </div>

        <Section
          description={t(joining ? 'welcome.joinText' : 'welcome.stepsText', { organisation: access.organisation })}
          title={t(joining ? 'welcome.joinTitle' : 'welcome.stepsTitle')}
        >
          <div className="pt-3">
            <DeepTestAccessSteps access={access} onAskToSign={onAskToSign} onNewProject={onNewProject}
              onOpenAgreement={onOpenAgreement} onVerify={onVerify} />
          </div>
        </Section>
      </PageBody>
    </HelpRailLayout>
  )
}
