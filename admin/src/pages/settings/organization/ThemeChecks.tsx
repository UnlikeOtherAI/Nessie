import { contrastRatio, type EvaluatedTheme } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Pill } from '../../../components/primitives/Pill'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'

/**
 * What this palette does to the text on it
 * (docs/done/2026-09-05-organisation-custom-theme.md §7.5).
 *
 * The guaranteed ratios are shown as well as the failures, because "why is this
 * fine?" is as real a question as "why is this refused?", and a palette that
 * says nothing until it breaks teaches an administrator nothing about the one
 * they are building.
 *
 * Not a card: it sits beside one, and a bordered box never goes inside another.
 */

type Row = {
  detail?: string
  label: string
  ratio?: number
  tone: 'danger' | 'success' | 'warning'
}

const round1 = (value: number): number => Math.round(value * 10) / 10

export function useThemeChecks(evaluated: EvaluatedTheme) {
  const { t } = useTranslation('settings')
  const { tokens } = evaluated
  const guaranteed: Row[] = [
    { label: t('organization.checks.text'), ratio: contrastRatio(tokens.tx, tokens.main), tone: 'success' },
    {
      label: t('organization.checks.secondaryText'),
      ratio: contrastRatio(tokens.tx3, tokens.main),
      tone: 'success',
    },
    { label: t('organization.checks.link'), ratio: contrastRatio(tokens.lnk, tokens.main), tone: 'success' },
    {
      label: t('organization.checks.button'),
      ratio: contrastRatio(tokens['on-accent'], tokens.accent),
      tone: 'success',
    },
  ]
  const measured: Row[] = evaluated.checks.map((check) => ({
    detail: t(`organization.checks.${check.id}.${check.id === 'surface-band'
      ? evaluated.colorScheme : 'detail'}`, { ratio: check.ratio }),
    label: t(`organization.checks.${check.id}.label`),
    ...(check.ratio === undefined ? {} : { ratio: check.ratio }),
    tone: check.level === 'blocking' ? ('danger' as const) : ('warning' as const),
  }))
  // Only report the accent as passing when nothing above already said it fails.
  const accentReported = evaluated.checks.some((check) => check.id === 'accent-on-main')
  const rows = [
    ...guaranteed,
    ...(accentReported
      ? []
      : [{
        label: t('organization.checks.accentMain'),
        ratio: contrastRatio(tokens.accent, tokens.main),
        tone: 'success' as const,
      }]),
    ...measured,
  ]

  return rows
}

export const ThemeChecks = ({ evaluated }: { evaluated: EvaluatedTheme }) => {
  const { t } = useTranslation('settings')
  const rows = useThemeChecks(evaluated)
  return (
    <SettingsGroup title={t('organization.checks.title')}>
        {rows.map((row) => (
          <SettingsRow key={`${row.label}-${row.tone}`} title={row.label}>
            <div className="flex min-w-0 items-start gap-3">
            <Pill tone={row.tone}>
              {row.ratio === undefined ? row.tone === 'danger' ? t('organization.checks.blocked') : t('organization.checks.check') : `${round1(row.ratio)}:1`}
            </Pill>
            <div className="min-w-0 flex-1">
              {row.detail ? (
                <div className="mt-0.5 text-sm text-[color:var(--tx2)]">{row.detail}</div>
              ) : null}
            </div>
            </div>
          </SettingsRow>
        ))}
    </SettingsGroup>
  )
}
