import { PreparationDelivery, PreparationMailProposals } from './PreparationDelivery'
import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { FINANCE_NATIVE_RENDER_VERSION } from '@nessie/schemas/finance-invoice-appearance'
import { useTranslation } from 'react-i18next'
import type { NativeActionKind } from '../../../../facades/finance-native-actions/contracts'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { readTeamContentContext, runInTeamContent } from '../../../../lib/team-content-context'
import { nativeDocumentPath } from '../../../../facades/finance-native-documents/model'
import { createArtifact, downloadArtifact, finalizePreparation, preparationInventoryPath, readPreparation } from
  '../../../../facades/finance-native-preparations/api'
import { evidenceFacts, finalizationCandidate, legalFinalizeCommand, requireOperationReceipt,
  type ResponsibilityDraft } from '../../../../facades/finance-native-preparations/model'
import type { NativePreparation } from '../../../../facades/finance-native-preparations/contracts'
import { Icon } from '../../../primitives/icons'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { Dialog } from '../../../shared/Dialog'
import { PageBody, Section } from '../../../shared/PageBody'
import { FinanceFacts } from '../FinanceCatalogue'
import { FinanceReadState } from '../FinanceReadState'
import { PreparationEvidence } from './PreparationEvidence'
import { LegalEvidenceProposals } from './LegalEvidenceProposals'
import { DocumentProposals } from './DocumentProposals'

const button = 'admin-button admin-button-secondary admin-button-wrap min-h-11'

function PreparationDetail({ detail, canUse, canManage, reload, declaration, setDeclaration }: {
  detail: NativePreparation; canUse: () => boolean; canManage: boolean; reload: () => void;
  declaration: ResponsibilityDraft; setDeclaration: (value: ResponsibilityDraft) => void;
}) {
  const { t } = useTranslation('financeNativeActions')
  const api = useApiClient()
  const session = useOptionalAuthSession()
  const open = useOpenRoute()
  const [params] = useSearchParams()
  const reviewingIssue = FinanceNativeIdSchema.safeParse(params.get('proposal')).success
  const reviewingMail = FinanceNativeIdSchema.safeParse(params.get('mailProposal')).success
  const reviewingEvidence = FinanceNativeIdSchema.safeParse(params.get('evidenceProposal')).success
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [confirming, setConfirming] = useState(false)
  const [chosenId, setChosenId] = useState<string>()
  const [error, setError] = useState('')
  const { target } = detail.preparation
  const { documentId, documentKind: kind } = target
  const { ledgerId } = detail.preparedCommand
  const issued = detail.state.lifecycle === 'issued'
  const artifacts = detail.artifacts.filter(item => item.format === 'pdf')
  const currentPdfArtifacts = artifacts.filter(item => item.renderVersion === FINANCE_NATIVE_RENDER_VERSION)
  const artifact = currentPdfArtifacts.at(-1)
  const records = [...detail.state.records, ...detail.state.preparationRecords]
  const candidates = canManage ? detail.state.records.filter(row => finalizationCandidate(detail, row.id)) : []
  const recordId = chosenId ?? (candidates.length === 1 ? candidates[0]?.id : undefined)
  const candidate = recordId ? finalizationCandidate(detail, recordId) : undefined
  const save = async (selected?: typeof artifact) => {
    if (!canUse() || pending.current) return
    const context = readTeamContentContext()
    pending.current = true; setBusy(true); setError('')
    try {
      // For issued documents (and whenever no explicit mail-proposal artifact was picked), ask the
      // server to resolve the exact retained finalized artifact or current-version preparation PDF.
      const pdf = selected ?? await runInTeamContent(context, () => createArtifact(api, {
        ledgerId, documentId, kind, format: 'pdf',
      }))
      if (!canUse()) return
      await downloadArtifact({ ledgerId, kind, artifact: pdf, filename: detail.number + '.pdf',
        token: session?.token ?? null, context, canUse })
      if (canUse() && !selected && !issued) reload()
    } catch { if (canUse()) setError('preparation.downloadFailed') }
    finally { pending.current = false; setBusy(false) }
  }
  const finalize = async () => {
    if (!canUse() || !candidate || !recordId || pending.current) return
    const context = readTeamContentContext()
    pending.current = true; setBusy(true); setError('')
    try {
      const command = await legalFinalizeCommand(detail, recordId)
      if (!canUse()) return
      const result = await runInTeamContent(context, () => finalizePreparation(api, command))
      await requireOperationReceipt(result.receipt, kind === 'invoice' ? 'invoice.issue' : 'credit.issue', command, documentId)
      if (canUse()) { setConfirming(false); reload() }
    } catch { if (canUse()) { setConfirming(false); setError('preparation.finalizeFailed') } }
    finally { pending.current = false; setBusy(false) }
  }
  return <>
    <ScreenHeader title={t('preparation.detailTitle', { number: detail.number })}
      leading={<Icon name="fileText" size="lg" />} wrapTitle
      onBack={() => { void open(preparationInventoryPath(kind)) }}
      actions={[
        { id: 'download-frozen-pdf', label: t('preparation.downloadPdf'), priority: 20, disabled: busy || !canUse(),
          onSelect: () => { void save() } },
        ...(issued ? [{ id: 'open-issued', label: t('preparation.openIssued'), priority: 10, primary: true,
          disabled: !canUse(), onSelect: () => { if (canUse()) void open(nativeDocumentPath(kind, documentId)) } }]
          : candidate && !reviewingIssue ? [{ id: 'finalize-issue', label: t('preparation.finalize'), priority: 10, primary: true,
            disabled: busy || !canUse(), onSelect: () => { if (canUse()) setConfirming(true) } }] : []),
      ]} />
    <PageBody className="[overflow-wrap:anywhere]">
      <div className="grid min-w-0 gap-6" data-nessie-private>
        <p role="status">{t('preparation.lifecycle.' + detail.state.lifecycle)}</p>
        <DocumentProposals ledgerId={ledgerId} subjectId={documentId}
          stage={kind === 'invoice' ? 'invoiceIssue' : 'creditIssue'} canApprove={canManage && !issued}
          eligibleArtifacts={currentPdfArtifacts}
          onCompleted={id => { if (id && canUse()) void open(nativeDocumentPath(kind, id)); else reload() }} />
        {artifacts.length ? <PreparationMailProposals detail={detail} artifacts={artifacts}
          canUse={() => canUse() && canManage && !issued} onRecorded={reload}
          onDownload={id => {
            const exact = artifacts.find(item => item.artifactId === id)
            if (exact) void save(exact)
          }}
        /> : null}
        <FinanceFacts group={{ id: 'issue-date', title: t('preparation.detailTitle', { number: detail.number }),
          facts: [{ label: t('fields.issueDate'), value: detail.issueDate }] }} />
        {!issued && canManage && artifact && !reviewingMail ? <PreparationDelivery detail={detail} artifact={artifact}
          canUse={canUse} onRecorded={reload} /> : null}
        <LegalEvidenceProposals detail={detail} canManage={canManage} canUse={canUse} onRecorded={reload} />
        {!issued && canManage && !reviewingEvidence ? <PreparationEvidence detail={detail} artifact={artifact}
          canUse={canUse} onRecorded={reload} declaration={declaration} setDeclaration={setDeclaration} /> : null}
        {records.length > 0 ? <Section title={t('preparation.recordedEvidence')}>
          <div className="grid min-w-0 gap-4">
            {records.map(row => {
              const group = evidenceFacts(row.statement, t)
              const eligible = candidates.some(item => item.id === row.id)
              return <fieldset key={row.id} className="grid min-w-0 gap-2 border-b border-[color:var(--sep)] pb-3">
                <legend className="font-medium">{group.title}</legend>
                <FinanceFacts group={group} />
                {eligible && candidates.length > 1 ? <label className="flex min-h-11 items-center gap-2">
                  <input type="radio" name="issuance-evidence" checked={recordId === row.id}
                    onChange={() => setChosenId(row.id)} />{t('preparation.useObservation')}</label> : null}
              </fieldset>
            })}
          </div>
        </Section> : null}
        {!issued && canManage && !candidate && !candidates.length ? <p>{t(detail.issuingCountryCode === 'CZ'
          && detail.state.responsibilities.status !== 'recorded' ? 'preparation.responsibilityRequired'
          : 'preparation.finalizationRequired')}</p> : null}
        {busy ? <p role="status">{t('preparation.working')}</p> : null}
        {error ? <div className="grid gap-2"><p role="alert">{t(error)}</p>
          <button type="button" className={button + ' justify-self-start'} onClick={reload}>{t('checkOutcome')}</button>
        </div> : null}
      </div>
    </PageBody>
    <Dialog open={confirming} title={t('preparation.finalize')} dismissDisabled={busy} onClose={() => setConfirming(false)}
      footer={<div className="flex flex-wrap justify-end gap-3">
        <button className={button} type="button" disabled={busy} onClick={() => setConfirming(false)}>{t('close')}</button>
        <button className="admin-button admin-button-primary min-h-11" type="button" disabled={busy || !canUse() || !candidate}
          onClick={() => { void finalize() }}>{t('preparation.confirmIssue')}</button>
      </div>}>
      <p data-nessie-private>{t('preparation.confirmDetails', { number: detail.number })}</p>
    </Dialog>
  </>
}

export function FinanceNativePreparationPage({ ledgerId, kind, documentId, canManage }: {
  ledgerId: string; kind: NativeActionKind; documentId: string; canManage: boolean;
}) {
  const { t } = useTranslation('financeNativeActions')
  const admission = useFinancePageAdmission()
  // The selected route may refresh its protected reads while the person is writing.
  const [declaration, setDeclaration] = useState<ResponsibilityDraft>({ statement: '' })
  const api = useApiClient()
  const open = useOpenRoute()
  const query = useFinancePageRead(['native-preparation', ledgerId, kind, documentId], () =>
    readPreparation(api, { ledgerId, kind, documentId, organizationId: admission.organizationId,
      teamId: admission.teamId }), true)
  return <div className="flex h-full min-h-0 min-w-0 flex-col">
    {query.data ? <PreparationDetail detail={query.data} canUse={query.canUse}
      canManage={canManage} reload={query.refetch} declaration={declaration} setDeclaration={setDeclaration} /> : <>
      <ScreenHeader title={t('preparation.inventory')} onBack={() => { void open(preparationInventoryPath(kind)) }} />
      <PageBody>
        <FinanceReadState
          error={query.isError ? query.error ?? true : undefined}
          errorMessage={() => t('preparation.unavailable')}
          loadingMessage={t('loading')}
          retry={query.isError ? query.refetch : undefined}
          retryLabel={t('reload')} minHeight
        />
      </PageBody>
    </>}
  </div>
}
