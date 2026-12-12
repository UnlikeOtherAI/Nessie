import { useTranslation } from 'react-i18next'
import { Icon, type IconName } from '../../../primitives/icons'
import { HelpRail, HelpRailGuideLink, HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'

// The same capabilities the run launcher offers, in the words a first-time
// reader used when asked what they thought each one meant.
const CAN_DO: ReadonlyArray<{ icon: IconName; key: string }> = [
  { icon: 'folder', key: 'read' },
  { icon: 'pencilLine', key: 'edit' },
  { icon: 'play', key: 'run' },
  { icon: 'eye', key: 'browse' },
  { icon: 'code', key: 'code' },
  { icon: 'apps', key: 'apps' },
]

const WORDS = ['online', 'ownerPaused', 'offline', 'paused', 'disconnected', 'error'] as const

type ComputersHelpRailProps = {
  guideHref: string
  onClose: () => void
}

/**
 * What a computer is for, who decides what it may do, how it connects, and
 * what the status words mean. The shared HelpRail owns the heading, controls
 * and sections; HelpRailLayout places it beside the whole page or in a drawer.
 */
export const ComputersHelpRail = ({ guideHref, onClose }: ComputersHelpRailProps) => {
  const { t } = useTranslation('computersHome')
  return (
    <HelpRail id="computers-help-heading" onClose={onClose}>
      <HelpRailSection title={t('help.canDo.title')}>
        <ul className="grid gap-2.5">
          {CAN_DO.map((item) => (
            <li className="flex items-start gap-2.5 text-sm text-[color:var(--tx2)]" key={item.key}>
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[color:var(--overlay-weak)]
                text-[color:var(--tx3)]">
                <Icon name={item.icon} size="sm" />
              </span>
              <span>{t(`help.canDo.${item.key}`)}</span>
            </li>
          ))}
        </ul>
      </HelpRailSection>
      <HelpRailSection title={t('help.decides.title')}>{t('help.decides.body')}</HelpRailSection>
      <HelpRailSection title={t('help.connects.title')}>{t('help.connects.body')}</HelpRailSection>
      <HelpRailSection title={t('help.words.title')}>
        <HelpRailTerms terms={WORDS.map((word) => ({
          meaning: t(`help.words.${word}`), term: t(`presence.${word}.label`),
        }))} />
      </HelpRailSection>
      <HelpRailGuideLink href={guideHref} />
    </HelpRail>
  )
}
