import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useSearchParams } from 'react-router-dom'
import { inspectSchema, previewSchema, payFields, peopleFields, hoursFields, hoursTarget,
  type ImportChoices, type ImportField,
  type Inspection, type ImportSource, type Preview } from '@nessie/schemas/payroll-import'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { EmployerField, EmployerDoorway } from '../../components/features/finance/payroll/shared'
import { usePayrollHome } from '../../facades/finance-payroll/api'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { Icon } from '../../components/primitives/icons'
import { Notice } from '../../components/primitives/Notice'
import { DataTable } from '../../components/shared/DataTable'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { StepStrip } from '../../components/shared/StepStrip'
import { StepHeading } from '../../components/shared/StepHeading'
import { Select, Input, Textarea } from '../../components/shared/FormControls'
import { ImportCheck } from './ImportCheck'
import { importPath, PayrollImportHistory } from '../../components/features/finance/payroll/PayrollImportHistory'
import { FinanceTermsGate } from '../../components/features/finance/terms/FinanceTermsGate'

const fieldLabels = {
  date:'f_date', normalHours:'f_normalHours', extraHours:'f_extraHours',
  number: 'f_number',
  payslipName: 'f_payslipName',
  currency: 'f_currency',
  gross: 'f_gross',
  tax: 'f_tax',
  insurance: 'f_insurance',
  employer: 'f_employer',
  net: 'f_net',
  earned: 'f_earned',
  deducted: 'f_deducted',
  ignore: 'f_ignore',
  effective: 'f_effective',
  job: 'f_job',
  country: 'f_country',
  frequency: 'f_frequency',
  base: 'f_base',
} as const satisfies Record<ImportField, string>

async function readSource(file:File | null,paste:string):Promise<ImportSource> {
  if (file && file.size>262144) throw new Error()
  const bytes=file ? new Uint8Array(await file.arrayBuffer()) : new TextEncoder().encode(paste)
  if (!bytes.length || bytes.length>262144) throw new Error()
  let raw=''
  for (const b of bytes) raw+=String.fromCharCode(b)
  return {name:file?.name ?? 'clipboard.tsv',bytes:btoa(raw)}
}
export function PayrollImportPage() {
  const {runId}=useParams(), [query]=useSearchParams(), {me}=useAuthSession()
  const selected=query.get('import') ?? undefined
  return <FinanceTermsGate>
    <Flow key={[runId,selected,me?.user.id,me?.context.organizationId,me?.context.teamId,query.get('kind')].join('/')}
      runId={runId} selected={selected} history={!runId && !selected && query.get('view') === 'history'} hours={!!runId && query.get('kind') === 'hours'}/>
  </FinanceTermsGate>
}
function Flow({runId,selected,hours,history}:{runId?:string;selected?:string;hours:boolean;history:boolean}) {
  const {t}=useTranslation('payrollImport'), api=useApiClient(), open=useOpenRoute()
  const people=!runId, target = hours && runId ? hoursTarget(runId) : runId ?? 'people'
  const path='/api/v1/finance/payroll/imports/'+target, route=importPath(runId)
  const receiptRoute = (id:string) => route + '?import=' + id + (hours ? '&kind=hours' : '')
  const home = usePayrollHome(people && !selected && !history)
  const employers = home.canUse() ? home.data?.employers ?? [] : []
  const [chosen,setChosen] = useState<string | undefined>()
  const employerId = chosen ?? (employers.length === 1 ? employers[0]!.id : '')
  const employerChoice = people ? { employerId } : {}
  const [file,setFile]=useState<File|null>(null),[paste,setPaste]=useState('')
  const [step,setStep]=useState<'choose'|'map'|'check'|'done'>(selected?'done':'choose')
  const [source,setSource]=useState<ImportSource>(),[data,setData]=useState<Inspection>()
  const [choices, setChoices] = useState<ImportChoices>({ mapping: [], decisions: [], total: null })
  const [preview, setPreview] = useState<Preview>()
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[key,setKey]=useState(()=>crypto.randomUUID())
  const back=() => {
    if (people && selected) void open(route+'?view=history')
    else if (history) void open(route)
    else if (step==='check') {setError('');setStep('map')}
    else if (step==='map') {setError('');setData(undefined);setStep('choose')}
    else open(hours ? '/finance/live/payroll/time?period=' + runId : route.slice(0,-7))
  }
  const choose=async() => {
    const s=await readSource(file,paste)
    const d=inspectSchema.parse(await api.post(path+'/inspect',{source:s,...employerChoice}))
    setSource(s);setData(d);setPreview(undefined);setKey(crypto.randomUUID())
    setChoices({...employerChoice,mapping:d.mapping,decisions:[],total:d.total})
    if (!d.duplicate) setStep('map')
  }
  const check=async() => {
    const p=previewSchema.parse(await api.post(path+'/check',{source,choices}))
    setPreview(p);setStep('check')
  }
  const apply=async() => {
    if (!preview?.token) return
    await api.post(path+'/apply',{source,choices,key,token:preview.token})
    open(receiptRoute(key))
  }
  const act=async(fn:()=>Promise<void>,reason:string) => {
    setBusy(true);setError('')
    try {await fn()} catch {setError(reason)} finally {setBusy(false)}
  }
  const change=(next:ImportChoices) => {setChoices(next);setPreview(p=>p && {...p,token:null})}
  const title=t(hours?'hours':people?'people':'amounts')
  return <section data-nessie-private className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={history ? t('history') : title} leading={<Icon name="fileSpreadsheet"/>} flowOwnsBack onBack={back}
      actions={people && step==='choose' && !history ? [{id:'import-history',label:t('history'),priority:2,
        onSelect:()=>{void open(route+'?view=history')}}] : []}/>
    <PageBody>{history ? <PayrollImportHistory /> : <><StepStrip label={title} current={step} steps={(['choose','map','check','done'] as const).map(id=>({id,label:t(id)}))}/>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        {step==='choose' && people && home.data && home.canUse() && !employers.length ? <EmployerDoorway /> : step==='choose' && <>
          {people && <EmployerField employers={employers} value={employerId}
            onChange={id => { setChosen(id);setData(undefined) }} />}
          <StepHeading title={t('choose')} text={t('limits')}/>
          <label>{t('file')}<Input type="file" accept=".csv,.tsv,.xlsx" onChange={e=>{setFile(e.target.files?.[0] ?? null);setData(undefined)}}/></label>
          <label>{t('paste')}<Textarea disabled={!!file} value={paste} onChange={e=>{setPaste(e.target.value);setData(undefined)}}/></label>
          <button type="button" className="admin-button" disabled={(!file && !paste) || (people && !employerId)} onClick={()=>void act(choose,'readError')}>{t('map')}</button>
          {data?.duplicate && <Notice tone="info">{t('duplicate',{date:new Date(data.duplicate.date).toLocaleDateString()})}
            <button className="admin-button" onClick={()=>open(receiptRoute(data.duplicate!.id))}>{t('open')}</button></Notice>}
        </>}
        {step==='map' && data && <>
          <StepHeading title={t('map')} text={t(hours?'hoursMapping':people?'peopleMapping':'runMapping',{currency:data.currency})}/>
          <DataTable expandable={false} label={t('map')} rows={data.columns.map((name,i)=>({name,i}))} rowKey={r=>String(r.i)}
            columns={[
              {key:'col',header:t('column'),render:r=><>{r.name}<div>{data.rows.slice(0,3).map(row=>row[r.i]).join(' · ')}</div></>},
              {key:'field',header:t('field'),render:r=><label><Select aria-label={r.name} value={choices.mapping[r.i]}
                onChange={e => change({ ...choices,
                  mapping: choices.mapping.map((v, i) => i === r.i ? e.target.value as ImportField : v),
                })}>
                {(hours?hoursFields:people?peopleFields:payFields).map(f=>
                  <option key={f} value={f}>{t(fieldLabels[f])}</option>)}</Select>
                {choices.mapping[r.i]===data.mapping[r.i] && data.mapping[r.i]!=='ignore' && <small>{t('guess')}</small>}</label>},
            ]}/>
          {!people && !hours && <label>{t('totalRow')}<Select value={choices.total ?? ''} disabled={!!data.total}
            onChange={e=>change({...choices,total:e.target.value ? Number(e.target.value) : null})}>
            <option value="">{t('none')}</option>{data.rows.map((r,i)=><option key={i} value={i+2}>{i+2} · {r.slice(0,2).join(' · ')}</option>)}
          </Select></label>}
          <button className="admin-button" onClick={()=>void act(check,'mapError')}>{t('check')}</button>
        </>}
        {step==='check' && data && preview && <>
          <StepHeading title={t('check')} text={source?.name}/>
          <ImportCheck data={data} choices={choices} preview={preview} people={people} change={change}/>
          {preview.token ? <button className="admin-button" onClick={()=>void act(apply,'failure')}>{t('apply')}</button>
            : <button className="admin-button" onClick={()=>void act(check,'mapError')}>{t('recheck')}</button>}
        </>}
        {step==='done' && selected && <PayrollImportHistory runId={runId} selected={selected} hours={hours}/>}
        {error && <Notice role="alert" tone="danger">{t(error)}</Notice>}
      </fieldset></>}
    </PageBody>
  </section>
}

export default PayrollImportPage
