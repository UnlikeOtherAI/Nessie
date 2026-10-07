import { useTranslation } from 'react-i18next'
import { Icon, type IconName } from '../../../primitives/icons'
import { SectionLabel } from '../../../primitives/SectionLabel'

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

const WORDS = ['online', 'offline', 'paused', 'disconnected', 'error'] as const

type ComputersHelpRailProps = {
  guideHref: string
  onClose: () => void
}

/**
 * The side column: what a computer is for, who decides what it may do, how it
 * connects, what the status words mean. On a wide screen it slides in beside
 * the content and pushes it; where the page cannot give up the width it slides
 * over the content as a drawer. The help icon at the right end of the
 * tab-strip row brings it back once closed.
 */
export const ComputersHelpRail = ({ guideHref, onClose }: ComputersHelpRailProps) => {
  const { t } = useTranslation('computersHome')
  return (
    <aside aria-labelledby="computers-help-heading" className="grid content-start gap-6">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel as="h2" id="computers-help-heading" size="sm">{t('help.title')}</SectionLabel>
        <button aria-label={t('help.hide')} className="admin-button admin-button-secondary !px-2 !py-1" onClick={onClose}
          type="button">
          <Icon name="x" size="sm" />
        </button>
      </div>
      <div className="grid gap-3">
        <SectionLabel as="div" size="sm">{t('help.canDo.title')}</SectionLabel>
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
      </div>
      <div className="grid gap-2">
        <SectionLabel as="div" size="sm">{t('help.decides.title')}</SectionLabel>
        <p className="text-sm text-[color:var(--tx2)]">{t('help.decides.body')}</p>
      </div>
      <div className="grid gap-2">
        <SectionLabel as="div" size="sm">{t('help.connects.title')}</SectionLabel>
        <p className="text-sm text-[color:var(--tx2)]">{t('help.connects.body')}</p>
      </div>
      <div className="grid gap-2">
        <SectionLabel as="div" size="sm">{t('help.words.title')}</SectionLabel>
        <dl className="grid gap-1.5 text-sm text-[color:var(--tx2)]">
          {WORDS.map((word) => (
            <div key={word}>
              <dt className="inline font-medium text-[color:var(--tx)]">{t(`presence.${word}.label`)}</dt>{' '}
              <dd className="inline">{t(`help.words.${word}`)}</dd>
            </div>
          ))}
        </dl>
      </div>
      <a className="inline-flex items-center gap-1.5 text-sm text-[color:var(--lnk)] hover:underline" href={guideHref}
        rel="noreferrer" target="_blank">
        {t('help.guide')}
        <Icon name="arrowUpRight" size="sm" />
      </a>
    </aside>
  )
}
