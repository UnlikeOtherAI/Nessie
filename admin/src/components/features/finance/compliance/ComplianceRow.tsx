import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { useMobileLayout } from '../../../../navigation/mobile-shell'
import { Disclosure } from '../../../shared/Disclosure'
import { Row } from '../../../shared/RowList'

/** The trailing lane does not shrink. Keep the due date and business readable on a phone. */
export function ComplianceRow({ subtitle, trailing, children, ...row }: ComponentProps<typeof Row>) {
  const mobile = useMobileLayout()
  const { t } = useTranslation('finance')
  if (!mobile) return <Row {...row} subtitle={subtitle} trailing={trailing}>{children}</Row>
  return <Row {...row} className="[&_.finder-row-icon]:self-start">
    <span className="mt-1 block text-xs text-[color:var(--tx2)] [overflow-wrap:anywhere]">{subtitle}</span>
    {trailing && <Disclosure label={<span className="flex min-h-11 items-center">{t('cashLabels.actions')}</span>}>
      {trailing}
    </Disclosure>}
    {children}
  </Row>
}
