import { useTranslation } from 'react-i18next'

import { HelpRail, HelpRailSection, HelpRailTerms } from '../../shared/HelpRail'
import { SEVERITIES } from './deep-test-model'

const CONFIDENCE = ['confirmed', 'likely', 'unchecked'] as const
const SCORES = ['exploitability', 'impact', 'exposure'] as const

/**
 * Where the reader stands: getting access (the welcome page, the agreement,
 * the list of projects), inside a security project, or on one finding.
 */
export type DeepTestHelpTopic = 'finding' | 'project' | 'start'

/**
 * The help beside a DeepTest screen, cut to what that screen raises: who
 * signs and why identity is checked while getting in, what the scales mean
 * once there are findings to read. Nobody is handed all of it at once.
 */
export const DeepTestHelpRail = ({ onClose, topic }: { onClose: () => void; topic: DeepTestHelpTopic }) => {
  const { t } = useTranslation('deepTest')
  const who = <HelpRailSection title={t('help.who.title')}>{t('help.who.body')}</HelpRailSection>
  const scales = (
    <>
      <HelpRailSection title={t('help.severity.title')}>
        <HelpRailTerms terms={SEVERITIES.map((severity) => ({
          meaning: t(`help.severity.${severity}`), term: t(`severity.${severity}`),
        }))} />
      </HelpRailSection>
      <HelpRailSection title={t('help.confidence.title')}>
        <HelpRailTerms terms={CONFIDENCE.map((confidence) => ({
          meaning: t(`help.confidence.${confidence}`), term: t(`confidence.${confidence}`),
        }))} />
      </HelpRailSection>
    </>
  )
  return (
    <HelpRail id="deep-test-help-heading" onClose={onClose}>
      {topic === 'start' ? (
        <>
          <HelpRailSection title={t('help.does.title')}>{t('help.does.body')}</HelpRailSection>
          <HelpRailSection title={t('help.identity.title')}>{t('help.identity.body')}</HelpRailSection>
          <HelpRailSection title={t('help.signs.title')}>{t('help.signs.body')}</HelpRailSection>
          {who}
        </>
      ) : topic === 'project' ? (
        <>
          {who}
          {scales}
          <HelpRailSection title={t('help.progress.title')}>{t('help.progress.body')}</HelpRailSection>
        </>
      ) : (
        <>
          {scales}
          <HelpRailSection title={t('help.scores.title')}>
            <HelpRailTerms terms={SCORES.map((score) => ({
              meaning: t(`help.scores.${score}`), term: t(`finding.score.${score}`),
            }))} />
          </HelpRailSection>
          {who}
        </>
      )}
    </HelpRail>
  )
}
