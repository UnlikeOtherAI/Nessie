import { useParams } from 'react-router-dom'
import { z } from 'zod'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { PayrollPage, usePayrollCopy } from '../payroll/shared'
import { PayslipDocument } from '../payroll/PayslipDocument'
import { OwnPayslipVerification, usePayslipExpiry } from './OwnPayslips'
import { myPayslipsPath, payslipApi, useOwnPayslip, useOwnPayslips } from './useEmployeeFinance'

export function OwnPayslipPage() {
  const { ownPayslipId } = useParams()
  const { t } = usePayrollCopy()
  const { t: finance } = useTranslation('finance')
  const list = useOwnPayslips(true)
  const listUntil = usePayslipExpiry(list.data?.verifiedUntil)
  const detail = useOwnPayslip(ownPayslipId, listUntil > Date.now())
  const until = usePayslipExpiry(detail.data?.verifiedUntil)
  const valid = z.string().uuid().safeParse(ownPayslipId).success
  const confirmationRequired = detail.error instanceof ApiClientError && detail.error.code === 'PAYSLIP_CONFIRMATION_REQUIRED'

  if (detail.data && listUntil > Date.now() && until > Date.now()) return <PayslipDocument
    view={detail.data.view} back={myPayslipsPath} downloadPath={payslipApi + '/' + encodeURIComponent(ownPayslipId!)}
    canUse={() => list.canUse() && detail.canUse() && Math.min(listUntil, until) > Date.now()} />
  return <PayrollPage title={t('payslip')} back={myPayslipsPath}>
    <OwnPayslipVerification query={list} requireFresh={confirmationRequired}>
      {!valid || detail.isError && !confirmationRequired ? <p role="alert">{t(
        !valid || detail.error instanceof ApiClientError && detail.error.status === 404 ? 'notFound' : 'unavailable')}</p>
        : <p role="status">{finance('cash.loading')}</p>}
    </OwnPayslipVerification>
  </PayrollPage>
}
