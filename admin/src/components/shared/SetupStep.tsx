import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../primitives/icons'

/**
 * One numbered step of a setup guide: its number, what to do, and the thing
 * to do it with (skills/ui-design/SKILL.md §1, "a flow is steps a person
 * would say out loud"). A step that is done keeps its place in the list and
 * says so in its mark, so the person sees how far along they are without
 * the steps reordering under them.
 */
export const SetupStep = ({ children, done = false, number, testId, title }: {
  children: ReactNode
  done?: boolean
  number: number
  testId?: string
  title: string
}) => {
  const { t } = useTranslation('common')
  return (
    <section className="grid gap-4" data-setup-step-done={done ? 'true' : undefined} data-testid={testId}>
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
            done
              ? 'bg-[color:var(--success-soft)] text-[color:var(--success-text)]'
              : 'bg-[color:var(--accent)] text-[color:var(--on-accent)]'}`}
        >
          {done ? <Icon name="check" size="sm" /> : number}
        </span>
        <div className="min-w-0">
          <div className="text-xs font-medium text-[color:var(--tx3)]">
            {done ? t('setupStep.done') : t('setupStep.number', { number })}
          </div>
          <h2 className="text-base font-semibold text-[color:var(--tx)]">{title}</h2>
        </div>
      </div>
      <div className="grid gap-4 sm:pl-11">{children}</div>
    </section>
  )
}
