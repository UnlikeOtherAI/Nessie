import { useTranslation } from 'react-i18next'
import type { PillTone } from '../../../primitives/Pill'
import type { ComputerAccess, ComputerOs, ComputerPresence } from './computers-home-model'

const PRESENCE_TONES: Record<ComputerPresence, PillTone> = {
  disconnected: 'muted', error: 'danger', offline: 'muted', online: 'success', paused: 'warning',
}

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [['minute', 60], ['hour', 48], ['day', Infinity]]

/**
 * The words every Computers screen uses for the same facts — whether a
 * computer is on, when it was last heard from, how the reader reaches it — so
 * the list, the computer's page and its tabs never say one thing two ways.
 */
export const useComputerWords = () => {
  const { t, i18n } = useTranslation('computersHome')
  const language = i18n.resolvedLanguage ?? i18n.language
  return {
    /** The platform's everyday name; "Computer" before the machine has reported one. */
    os: (os: ComputerOs | null | undefined) => (os ? t(`os.${os}`) : t('os.unknown')),
    presence: (presence: ComputerPresence) => ({
      label: t(`presence.${presence}.label`),
      title: t(`presence.${presence}.title`),
      tone: PRESENCE_TONES[presence],
    }),
    /** "5 minutes ago", in the reader's language; "not yet" before the first report. */
    ago: (iso: string | undefined, now: number) => {
      if (!iso) return t('ago.never')
      let amount = (new Date(iso).getTime() - now) / 60_000
      if (Math.abs(amount) < 1) return t('ago.now')
      const format = new Intl.RelativeTimeFormat(language, { numeric: 'auto' })
      for (const [unit, size] of UNITS) {
        if (Math.abs(amount) < size) return format.format(Math.round(amount), unit)
        amount /= unit === 'minute' ? 60 : 24
      }
      return format.format(Math.round(amount), 'day')
    },
    access: (access: ComputerAccess, teamName: string) =>
      access.kind === 'yours' ? t('access.yours')
        : access.kind === 'person' ? t('access.person', { name: access.by })
          : access.kind === 'team' ? t('access.team', { team: teamName })
            : t('access.project', {
              project: access.nameRedacted
                ? t('access.privateProject')
                : access.name ?? t('access.projectUnavailable'),
            }),
    privateProject: () => t('access.privateProject'),
    projectUnavailable: () => t('access.projectUnavailable'),
  }
}
