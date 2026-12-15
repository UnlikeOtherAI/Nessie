import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../primitives/icons'

/**
 * The link from a screen to its written guide on nessie.works: a help rail's
 * closing line, a setup doorway, the first step of a connect dialog. It is one
 * component so the guide reads as the same thing wherever a person meets it
 * (docs/standards/setup-flows.md), and it opens in a new tab because the
 * person is in the middle of something here.
 */
export const GuideLink = ({ children, href, testId }: {
  /** What the guide covers; "Read the full guide" when the place already says. */
  children?: ReactNode
  href: string
  testId?: string
}) => {
  const { t } = useTranslation('common')
  return (
    <a className="inline-flex w-fit items-center gap-1.5 text-sm text-[color:var(--lnk)] hover:underline" data-testid={testId}
      href={href} rel="noreferrer" target="_blank">
      {children ?? t('helpRail.guide')}
      <Icon name="arrowUpRight" size="sm" />
    </a>
  )
}
