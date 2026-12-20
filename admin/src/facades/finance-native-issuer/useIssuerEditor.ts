import { z } from 'zod'
import { useEffect, useRef, useState } from 'react'
import { FinanceNativeMutationResultSchema } from '@nessie/schemas'
import { FinanceNativeIssuerStateSchema, FinanceNativeRecoveredOperationSchema } from '@nessie/schemas/finance-native-operations'
import { draftKey, useDraft } from '../../hooks/useDraft'
import { writeStored } from '../../lib/draft-storage'
import { isCurrentTeamContent, readTeamContentContext, runInTeamContent } from '../../lib/team-content-context'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import type { FinanceEntity } from '../finance-entities/api'
import { retainIssuerAttempt, retainIssuerReceipt, resolveIssuerAttempt, pendingIssuerAttempts } from './journal'
import {
  issuerForm, issuerSetup, prefillIssuerFormFromEntity, rebaseIssuerForm,
  issuerFieldForIssue, type IssuerField, type IssuerForm,
} from './model'
import { emptyIssuerBuffer, reviveIssuerBuffer, type IssuerBuffer } from './buffer'
import { createSeriesAttempt, emptySeriesForm, validateIssuerReceipt, type IssuerAttempt } from './attempts'
import { validateIssuerSetupRejection } from './reconciliation'
import { issuerFailure, validateIssuerSeries, type FinanceNativeIssuerGateway } from './gateway'

const Context = z.object({ organizationId: z.string().uuid(), teamId: z.string().uuid(),
  ledgerId: z.string().uuid().nullable(),
  actions: z.object({ view: z.boolean(), configure: z.boolean(), createSeries: z.boolean() }).strict() }).strict()

export const issuerBufferKey = (entityScope?: string | null) =>
  draftKey('finance-native-issuer', entityScope && entityScope !== 'default' ? `configuration:${entityScope}` : 'configuration')

export const useIssuerEditor = (
  gateway: FinanceNativeIssuerGateway,
  entityScope: string | null = null,
  entityReady = true,
) => {
  const admission = useFinancePageAdmission()
  const discovery = useFinancePageRead(['native-issuer-context', entityScope, entityReady], async () => {
    const value = Context.parse(await gateway.context())
    if (value.organizationId !== admission.organizationId || value.teamId !== admission.teamId)
      throw new Error('Finance context mismatch')
    return value
  }, entityReady)
  const initial = useRef(emptyIssuerBuffer({ organizationId: admission.organizationId!, teamId: admission.teamId!,
    ledgerId: crypto.randomUUID(), issuerId: crypto.randomUUID() }))
  const draft = useDraft<IssuerBuffer>(issuerBufferKey(entityScope), { initial: initial.current,
    isEmpty: value => !value.initialized && !value.attempt,
    revive: value => reviveIssuerBuffer(value, initial.current.scope, discovery.data?.ledgerId ?? null) })
  const { readDraft, setDraft, flush } = draft
  const record = useFinancePageRead(['native-issuer', entityScope, discovery.data?.ledgerId], async () => {
    const ledgerId = discovery.data!.ledgerId!
    const raw = await gateway.issuer(ledgerId)
    const issuer = raw === null ? null : FinanceNativeIssuerStateSchema.parse(raw)
    if (issuer && (issuer.configuration.reference.organizationId !== admission.organizationId
      || issuer.configuration.reference.teamId !== admission.teamId)) throw new Error('Finance issuer scope mismatch')
    return { issuer }
  }, Boolean(discovery.data?.actions.view && discovery.data.ledgerId))
  const series = useFinancePageRead(['native-issuer-series', entityScope, discovery.data?.ledgerId], async () => {
    const ledgerId = discovery.data!.ledgerId!
    return { rows: validateIssuerSeries(await gateway.series(ledgerId), ledgerId,
      record.data?.issuer?.configuration.reference.issuerId) }
  }, Boolean(discovery.data?.actions.view && discovery.data.ledgerId))
  const [state, setState] = useState('')
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<Record<string, boolean>>({})
  const [absent, setAbsent] = useState(false)
  const refusal = useRef('')
  const lock = useRef(false)
  const verifiedKey = useRef<string | null>(null)
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const current = useRef({ admission, discovery })
  current.current = { admission, discovery }
  const active = discovery.canUse()
  const saved = record.data?.issuer
  const first = discovery.data?.ledgerId === null
  const matchingLedger = !draft.draft.initialized || (discovery.data?.ledgerId === null
    ? draft.draft.base === null : discovery.data?.ledgerId === draft.draft.scope.ledgerId)
  const firstVisible = first && (discovery.data?.actions.view || discovery.data?.actions.configure)
  const canDisplay = active && matchingLedger && (firstVisible || discovery.data?.actions.view && record.canUse())
  const canConfigure = canDisplay && Boolean(discovery.data?.actions.configure)
  const canCreateSeries = canDisplay && Boolean(discovery.data?.actions.createSeries && saved)
  const pendingSetup = draft.draft.attempt?.action === 'issuer.configure' ? draft.draft.attempt : null
  const canRebaseSetup = active && Boolean(pendingSetup && !draft.draft.receipt && gateway.reconcileSetup
    && discovery.data?.actions.configure && discovery.data.actions.view && saved && record.canUse()
    && (pendingSetup.command.ledgerId !== discovery.data.ledgerId
      || pendingSetup.command.configuration.reference.issuerId !== saved.configuration.reference.issuerId))
  const version = saved?.configuration.reference.configurationVersion ?? 0
  const baseVersion = draft.draft.base?.configuration.reference.configurationVersion ?? 0
  const conflict = Boolean(saved && draft.draft.initialized && version !== baseVersion)
  useEffect(() => {
    if (!canDisplay) return
    const buffer = readDraft()
    if (buffer.attempt) return
    try {
      const pending = pendingIssuerAttempts(buffer.scope, entityScope)[0]
      if (pending) {
        const reference = pending.action === 'issuer.configure'
          ? pending.command.configuration.reference : pending.command.issuer
        setDraft({ ...buffer, scope: { ...buffer.scope, ledgerId: pending.command.ledgerId,
          issuerId: reference.issuerId },
          attempt: pending, initialized: true }); setState('unavailable'); return
      }
    } catch { setState('storage'); return }
    if (buffer.initialized) return
    if (saved === undefined && !first) return
    const scope = saved ? { ...buffer.scope, ledgerId: discovery.data!.ledgerId!,
      issuerId: saved.configuration.reference.issuerId }
      : { ...buffer.scope, ledgerId: discovery.data?.ledgerId ?? buffer.scope.ledgerId }
    setDraft({ ...buffer, scope, base: saved ?? null, form: issuerForm(saved ?? null), initialized: true })
  }, [canDisplay, discovery.data, draft.draft, entityScope, first, readDraft, saved, setDraft])
  // Persist the accepted receipt before doing any current-state read. A failed read cannot undo acceptance.
  const accept = async (attempt: IssuerAttempt, input: unknown, guard: () => boolean) => {
    const receipt = await validateIssuerReceipt(attempt, input)
    if (!guard()) return
    const buffer = readDraft()
    if (buffer.attempt?.command.key !== attempt.command.key) return
    verifiedKey.current = attempt.command.key
    setDraft({ ...buffer, receipt })
    try {
      if (!retainIssuerReceipt(attempt, receipt, entityScope)) { setState('storage'); return }
      await flush({ requireLocal: true })
    } catch { if (guard()) setState('storage'); return }
    // The current-version read can retire this attempt while its durable write is in flight.
    if (!guard() || readDraft().attempt?.command.key !== attempt.command.key) return
    setState('accepted'); record.refetch(); series.refetch(); discovery.refetch()
  }
  useEffect(() => {
    const buffer = readDraft(); const attempt = buffer.attempt
    if (!canDisplay || !attempt || !buffer.receipt || verifiedKey.current !== attempt.command.key
      || !record.canUse() || !saved) return
    if (attempt.action === 'issuer.configure'
      && version < attempt.command.configuration.reference.configurationVersion) return
    const changed = buffer.submitted ? buffer.touched.filter(field =>
      JSON.stringify(buffer.form[field as IssuerField]) !== JSON.stringify(buffer.submitted![field as IssuerField]))
      : buffer.touched
    const unchangedSeries = attempt.action === 'series.create' && buffer.series.kind === attempt.command.kind
      && buffer.series.prefix === attempt.command.prefix && buffer.series.firstNumber === attempt.command.firstNumber
    const next: IssuerBuffer = { ...buffer, base: saved,
      form: rebaseIssuerForm(saved, buffer.form, changed as IssuerField[]), touched: changed,
      series: unchangedSeries ? emptySeriesForm() : buffer.series, attempt: null, submitted: null, receipt: null,
      history: [...buffer.history.slice(-99), { attempt, receipt: buffer.receipt }] }
    // Do not clear the old attempt unless the replacement history has survived local readback.
    const key = issuerBufferKey(entityScope)
    if (!key || !writeStored(key, next)) { setState('storage'); return }
    if (!retainIssuerReceipt(attempt, buffer.receipt, entityScope) || !resolveIssuerAttempt(attempt, entityScope)) {
      setState('storage'); return
    }
    setDraft(next); setState('saved'); refusal.current = ''; setAbsent(false)
  }, [canDisplay, draft.draft, entityScope, readDraft, record, saved, setDraft, version])
  const perform = async (mode: 'configure' | 'series' | 'check' | 'retry') => {
    if (lock.current || !discovery.canUse()) return
    const context = readTeamContentContext(); const identity = admission.identity
    const guard = () => mounted.current && isCurrentTeamContent(context)
      && current.current.admission.identity === identity
    const dispatchable = () => guard() && current.current.discovery.canUse()
    lock.current = true; setBusy(true); setState('working'); setErrors({})
    try {
      let buffer = readDraft(); let attempt = buffer.attempt
      if (buffer.receipt && verifiedKey.current === attempt?.command.key) {
        setState('accepted'); record.refetch(); series.refetch(); return
      }
      if (!attempt) {
        if (mode === 'check' || mode === 'retry' || conflict
          || !buffer.initialized) return
        if (mode === 'configure' && !canConfigure || mode === 'series' && !canCreateSeries) return
        attempt = mode === 'configure' ? { action: 'issuer.configure',
          command: issuerSetup(buffer.scope, buffer.base, buffer.form, crypto.randomUUID()) }
          : createSeriesAttempt(buffer.scope.ledgerId, buffer.base!.configuration.reference, buffer.series)
        buffer = { ...buffer, attempt, submitted: structuredClone(buffer.form) }; setDraft(buffer)
      }
      try {
        if (!retainIssuerAttempt(attempt, entityScope)) { setState('storage'); return }
        await flush({ requireLocal: true })
      } catch { setState('storage'); return }
      if (!dispatchable()) return
      if (discovery.data?.actions.view && (mode === 'check' || mode === 'retry')) {
        let recovered
        try { recovered = FinanceNativeRecoveredOperationSchema.parse(
          await runInTeamContent(context, () => gateway.recover(attempt!))) }
        catch (error) { if (mode === 'check') throw error }
        if (!guard()) return
        if (recovered?.receipt) { await accept(attempt, recovered.receipt, guard); return }
        setAbsent(Boolean(recovered))
      } else if (mode === 'check') { setState('denied'); return }
      if (mode === 'check') { setState(refusal.current || 'retry'); return }
      const permitted = attempt.action === 'issuer.configure'
        ? discovery.data?.actions.configure : discovery.data?.actions.createSeries
      if (!dispatchable() || !permitted) { setState('denied'); return }
      const result = FinanceNativeMutationResultSchema.parse(
        await runInTeamContent(context, () => gateway.execute(attempt!)))
      if (guard()) await accept(attempt, result.receipt, guard)
    } catch (error) {
      if (!guard()) return
      if (error instanceof z.ZodError && !readDraft().attempt) {
        const fields = Object.fromEntries(error.issues.map(issue => [mode === 'series'
          ? String(issue.path[0] ?? '') : issuerFieldForIssue(issue.path) ?? '', true]))
        setErrors(fields); setState('invalid')
      } else {
        const failure = issuerFailure(error); refusal.current = failure
        setState(failure); setAbsent(false)
        if (failure === 'conflict') { record.refetch(); discovery.refetch() }
      }
    } finally { lock.current = false; if (guard()) setBusy(false) }
  }
  useEffect(() => {
    if (!active || !draft.draft.initialized) return
    const context = readTeamContentContext()
    const timer = window.setTimeout(() => {
      void flush({ requireLocal: true }).catch(() => {
        if (mounted.current && isCurrentTeamContent(context)) setState('storage')
      })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [active, draft.draft, flush])
  const continueCurrent = async () => {
    const buffer = readDraft()
    if (canRebaseSetup && buffer.attempt?.action === 'issuer.configure' && saved && gateway.reconcileSetup) {
      if (lock.current) return
      const context = readTeamContentContext(); const identity = admission.identity
      const guard = () => mounted.current && isCurrentTeamContent(context)
        && current.current.admission.identity === identity && current.current.discovery.canUse()
      const original = buffer.attempt
      lock.current = true; setBusy(true)
      try {
        const rejection = await validateIssuerSetupRejection(buffer.attempt,
          await runInTeamContent(context, () => gateway.reconcileSetup!(original)),
          discovery.data!.ledgerId!, saved)
        const latest = readDraft()
        if (!guard() || !record.canUse() || latest.attempt?.command.key !== original.command.key
          || latest.receipt) return
        const next: IssuerBuffer = { ...latest, scope: { ...latest.scope, ledgerId: rejection.canonical.ledgerId,
          issuerId: rejection.canonical.issuerId }, base: saved,
          form: rebaseIssuerForm(saved, latest.form, latest.touched as IssuerField[]),
          attempt: null, submitted: null, receipt: null,
          history: [...latest.history.slice(-99), { attempt: original, receipt: null, rejection }] }
        const key = issuerBufferKey(entityScope)
        if (!key || !writeStored(key, next) || !resolveIssuerAttempt(buffer.attempt, entityScope)) {
          setState('storage'); return
        }
        setDraft(next); setState('review'); setAbsent(false); refusal.current = ''
      } catch { if (guard()) { setState('unavailable'); record.refetch(); discovery.refetch() } }
      finally { lock.current = false; if (guard()) setBusy(false) }
      return
    }
    if (!canDisplay || !record.canUse() || buffer.receipt
      || buffer.attempt && (!absent || !['conflict', 'invalid'].includes(refusal.current))) return
    const next: IssuerBuffer = { ...buffer, base: saved ?? null,
      form: rebaseIssuerForm(saved ?? null, buffer.form, buffer.touched as IssuerField[]),
      attempt: null, submitted: null,
      history: buffer.attempt
        ? [...buffer.history.slice(-99), { attempt: buffer.attempt, receipt: null }] : buffer.history }
    const key = issuerBufferKey(entityScope)
    if (!key || !writeStored(key, next)) { setState('storage'); return }
    if (buffer.attempt && !resolveIssuerAttempt(buffer.attempt, entityScope)) { setState('storage'); return }
    setDraft(next); setState('review'); setAbsent(false); refusal.current = ''
  }
  const changeMany = (patch: Partial<IssuerForm>) => {
    if (!canConfigure) return
    const buffer = readDraft()
    const keys = Object.keys(patch) as IssuerField[]
    setDraft({
      ...buffer,
      form: { ...buffer.form, ...patch },
      touched: [...new Set([...buffer.touched, ...keys])],
    })
  }
  return { draft, discovery, record, series, active, canDisplay, canConfigure, canCreateSeries,
    conflict, state, errors, busy, absent, continueCurrent, canRebaseSetup,
    receiptVerified: Boolean(draft.draft.receipt && verifiedKey.current === draft.draft.attempt?.command.key),
    refresh: () => { discovery.refetch(); record.refetch(); series.refetch() },
    perform, change: <K extends IssuerField>(field: K, value: IssuerBuffer['form'][K]) => {
      if (!canConfigure) return
      const buffer = readDraft(); setDraft({ ...buffer, form: { ...buffer.form, [field]: value },
        touched: [...new Set([...buffer.touched, field])] })
    },
    changeMany,
    prefillFromEntity: (entity: FinanceEntity) => {
      if (!canConfigure) return
      const buffer = readDraft()
      const nextForm = prefillIssuerFormFromEntity(buffer.form, entity, buffer.touched as IssuerField[])
      const changedKeys = (Object.keys(nextForm) as IssuerField[]).filter(
        key => JSON.stringify(nextForm[key]) !== JSON.stringify(buffer.form[key]),
      )
      setDraft({
        ...buffer,
        form: nextForm,
        touched: [...new Set([...buffer.touched, ...changedKeys])],
      })
    },
    changeSeries: (value: IssuerBuffer['series']) => {
      if (canCreateSeries) setDraft(buffer => ({ ...buffer, series: value }))
    },
    retryStorage: async () => {
      try { await flush({ requireLocal: true }); setState(readDraft().receipt ? 'accepted' : 'retry') }
      catch { setState('storage') }
    },
  }
}
