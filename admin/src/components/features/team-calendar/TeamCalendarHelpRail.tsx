import { Trans, useTranslation } from 'react-i18next'

import { HelpRail, HelpRailGuideLink, HelpRailSection } from '../../shared/HelpRail'

const strong = <strong className="font-semibold text-[color:var(--tx)]" />
const STEPS = ['step1', 'step2', 'step3', 'step4', 'step5'] as const
const NESSIE_STEPS = ['step1', 'step2', 'step3', 'step4'] as const
const PASSAGE = 'text-sm text-[color:var(--tx2)]'

/**
 * The Calendar's help: the words of its guide on nessie.works (the People
 * guide's "See who is free and schedule a meeting" and "Keep a calendar in Nessie"), so the page and the
 * website say the same thing. `admin/test/team-calendar-help.test.ts` holds
 * the two to each other in every language the app speaks.
 */
export const TeamCalendarHelpRail = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('teamCalendar')
  const passage = (key: string) => (
    <p className={PASSAGE}><Trans components={{ strong }} i18nKey={key} ns="teamCalendar" /></p>
  )
  return (
    <HelpRail id="team-calendar-help" onClose={onClose}>
      <HelpRailSection title={t('help.shows.title')}>{passage('help.shows.body')}</HelpRailSection>
      <HelpRailSection title={t('help.sharing.title')}>{passage('help.sharing.body')}</HelpRailSection>
      <HelpRailSection title={t('help.steps.title')}>
        <ol className={`grid list-decimal gap-2 pl-5 ${PASSAGE}`}>
          {STEPS.map((step) => (
            <li key={step}><Trans components={{ strong }} i18nKey={`help.steps.${step}`} ns="teamCalendar" /></li>
          ))}
        </ol>
      </HelpRailSection>
      <HelpRailSection title={t('help.unknown.title')}>{passage('help.unknown.body')}</HelpRailSection>
      <HelpRailSection title={t('help.agents.title')}>{passage('help.agents.body')}</HelpRailSection>
      <HelpRailSection title={t('help.nessie.title')}>
        {passage('help.nessie.body1')}
        {passage('help.nessie.body2')}
        <ol className={`grid list-decimal gap-2 pl-5 ${PASSAGE}`}>
          {NESSIE_STEPS.map((step) => (
            <li key={step}><Trans components={{ strong }} i18nKey={`help.nessie.${step}`} ns="teamCalendar" /></li>
          ))}
        </ol>
        {passage('help.nessie.after')}
      </HelpRailSection>
      <HelpRailGuideLink href="https://nessie.works/docs/people#team-calendar" />
    </HelpRail>
  )
}
