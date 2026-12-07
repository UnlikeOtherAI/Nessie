import { useTranslation } from 'react-i18next'
import type { Inspection, Preview, ImportChoices } from '@nessie/schemas/payroll-import'
import { DataTable } from '../../components/shared/DataTable'
import { Input, Select } from '../../components/shared/FormControls'
import { Notice } from '../../components/primitives/Notice'

import { PayrollMemberPicker } from '../../components/features/finance/payroll/PayrollMemberPicker'
import { useFinancePageAdmission } from '../../facades/finance-page-read'

const statusLabels = {
  repeatDay:'s_repeatDay', existingDay:'s_existingDay',
  ready: 's_ready',
  create: 's_create',
  skip: 's_skip',
  unmatched: 's_unmatched',
  missingName: 's_missingName',
  memberInUse: 's_memberInUse',
  repeat: 's_repeat',
  invalid: 's_invalid',
  currency: 's_currency',
  net: 's_net',
  terms: 's_terms',
} as const satisfies Record<Preview['rows'][number]['status'], string>

type Props = { data:Inspection; choices:ImportChoices; preview:Preview;
  people:boolean; change:(choices:ImportChoices)=>void }
export function ImportCheck({data,choices,preview,people,change}:Props) {
  const {t} = useTranslation('payrollImport')
  const { teamId } = useFinancePageAdmission()
  const modify = (row:number, patch:Partial<ImportChoices['decisions'][number]>) => {
    const decisions = choices.decisions.filter(d => d.row !== row)
    decisions.push({...choices.decisions.find(d => d.row === row),row,...patch})
    change({...choices,decisions})
  }
  return <>
    {preview.totals.map((diff,i) => <Notice key={i} tone="danger">{t('totalMismatch',diff)}</Notice>)}
    <DataTable label={t('check')} expandable={false} rowKey={r => String(r.row)} rows={preview.rows}
      columns={[
        {key:'person',header:t('f_number'),render:r => <>{r.number} <small>{t('row',{row:r.row})}</small></>},
        {key:'state',header:t('state'),render:r => t(statusLabels[r.status],{...r})},
        {key:'edit',header:t('decision'),render:r => {
          const d = choices.decisions.find(x => x.row === r.row)
          return <details><summary>{t('edit')}</summary><div className="grid gap-2">
            <label>{t('match')}<Select value={d?.skip ? 'skip' : d?.create ? 'create' : d?.employee ?? ''}
              onChange={e => {const v=e.target.value; modify(r.row,{skip:v==='skip',create:v==='create',
                employee:v && v!=='skip' && v!=='create' ? v : undefined, uoaSubject: undefined, payslipName: undefined})}}>
              <option value="">{t('byNumber')}</option>
              <option value="skip">{t('skip')}</option>
              {people && <option value="create">{t('newNumber')}</option>}
              {data.people.map(p => <option value={p.id} key={p.id}>{p.number}</option>)}
            </Select></label>
            {people && d?.create && !choices.mapping.includes('payslipName') &&
              <label>{t('f_payslipName')}<Input required maxLength={160} value={d.payslipName ?? ''}
                onChange={e => modify(r.row, { payslipName: e.target.value })} /></label>}
            {people && d?.create && teamId && <PayrollMemberPicker teamId={teamId} value={d.uoaSubject ?? null}
              onChange={subject => modify(r.row, { uoaSubject: subject ?? undefined })} />}
            {data.columns.map((col,c) => choices.mapping[c] !== 'ignore' && <label key={c}>{col}
              <Input value={d?.cells?.[c] ?? data.rows[r.row-2]?.[c] ?? ''}
                onChange={e => modify(r.row,{cells:{...d?.cells,[c]:e.target.value}})}/></label>)}
          </div></details>
        }},
      ]}/>
  </>
}
