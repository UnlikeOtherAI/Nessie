import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { receiptSchema, sourceSchema } from '@nessie/schemas/payroll-import'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Notice } from '../../../primitives/Notice'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'

export function importPath(runId?:string) {
  return runId ? '/finance/live/payroll/runs/'+runId+'/import' : '/finance/live/payroll/people/import'
}
export function PayrollImportHistory(props:{runId?:string; selected?:string; hours?:boolean}) {
  const {me} = useAuthSession()
  return <History key={[me?.context.organizationId,me?.context.teamId,props.runId,props.selected,props.hours].join('/')} {...props}/>
}
function History({runId,selected,hours}:{runId?:string;selected?:string;hours?:boolean}) {
  const {t} = useTranslation('payrollImport'), api=useApiClient(), open=useOpenRoute()
  const [records,setRecords]=useState<z.infer<typeof receiptSchema>[]>([])
  const [error,setError]=useState(false), [busy,setBusy]=useState(false), [reload,refresh]=useState(0)
  const target=(hours?'hours-':'')+(runId ?? 'people'), path='/api/finance/payroll/imports/'+target
  useEffect(() => {
    let current=true
    api.get(path+'/history').then(result => {
      const items=receiptSchema.array().parse(result)
      if (current) {setRecords(items);setError(!!selected && !items.some(r => r.id === selected))}
    }).catch(() => {if (current) setError(true)})
    return () => {current=false}
  },[api,path,reload,selected])
  const action=async(id:string,undo:boolean) => {
    setBusy(true);setError(false)
    try {
      if (undo) {
        await api.post(path+'/undo',{id,key:crypto.randomUUID()})
        refresh(v => v+1)
      } else {
        const {source}=z.object({source:sourceSchema}).parse(await api.get(path+'/history?id='+id))
        const bytes=Uint8Array.from(atob(source.bytes),v => v.charCodeAt(0))
        const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}))
        const link=document.createElement('a')
        link.download=source.name;link.href=url;link.click()
        setTimeout(()=>URL.revokeObjectURL(url),1000)
      }
    } catch {setError(true)} finally {setBusy(false)}
  }
  return <div data-nessie-private className="grid gap-3">
    {error && <Notice tone="warning" role="alert">{t('failure')}</Notice>}
    {records.filter(r => !selected || selected===r.id).map(r => <div key={r.id} className="grid gap-2">
      {selected ? <>
        <p>{t('saved',{count:r.count,name:r.name})}</p>
        <button type="button" className="admin-button" disabled={busy} onClick={()=>void action(r.id,false)}>{t('source')}</button>
        {r.undone ? <p>{t('undone')}</p> : r.canUndo && <button className="admin-button" type="button"
          disabled={busy} onClick={()=>void action(r.id,true)}>{t('undo')}</button>}
      </> : <button type="button" className="admin-button" onClick={()=>open(importPath(runId)+'?import='+r.id+(hours?'&kind=hours':''))}>
        {r.name} · {new Date(r.date).toLocaleDateString()} {r.undone ? t('undone') : ''}</button>}
    </div>)}
  </div>
}
