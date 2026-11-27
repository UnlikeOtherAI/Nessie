import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceDraftEvidenceSource, FinanceDraftFileMetadata } from '@nessie/schemas'
import type { FinanceNativeLegalStatement } from '@nessie/schemas/finance-native-legal'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { readTeamContentContext, runInTeamContent } from '../../../../lib/team-content-context'
import { readExportBytes, saveDownloadBlob } from '../../../../lib/uploads'
import { financeEvidencePreviewPath } from '../../../../facades/finance-drafts/evidence'
import type { NativePreparation, NativePreparationArtifact } from '../../../../facades/finance-native-preparations/contracts'
import { evidenceFacts, legalRecordCommand, readStatement, recordAction, requireOperationReceipt,
  responsibilityForm, responsibilityStatement, statementCanBeRecorded, type ResponsibilityRole,
  availabilityTemplate, type ResponsibilityDraft } from '../../../../facades/finance-native-preparations/model'
import { recordLegalEvidence } from '../../../../facades/finance-native-preparations/api'
import { Section } from '../../../shared/PageBody'
import { FinanceCatalogueField, FinanceFacts } from '../FinanceCatalogue'
import { FinanceDraftEvidenceSelection } from '../evidence/FinanceDraftEvidenceSelection'

const button = 'admin-button admin-button-secondary admin-button-wrap min-h-11'
const statementFile = (value: unknown) => new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' })
const acceptsStatement = (file: FinanceDraftFileMetadata) =>
  file.mime === 'application/json' && Number(file.sizeBytes) > 1 && Number(file.sizeBytes) <= 32768

type Selected = { filename: string; statement: FinanceNativeLegalStatement;
  evidence: { attachmentId: string; source: FinanceDraftEvidenceSource; sha256: string } }

export function PreparationEvidence({ detail, artifact, canUse, onRecorded, declaration, setDeclaration, proposed }: {
  detail: NativePreparation; artifact?: NativePreparationArtifact; canUse: () => boolean; onRecorded: () => void;
  declaration: ResponsibilityDraft; setDeclaration: (value: ResponsibilityDraft) => void;
  proposed?: {
    role: ResponsibilityRole; record: (input: { text: string; source: Selected['evidence'] }) => Promise<void>
  }
}) {
  const { t } = useTranslation('financeNativeActions')
  const [picking, setPicking] = useState(false)
  const [selected, setSelected] = useState<Selected>()
  const roles = detail.state.responsibilities
  const choices: ResponsibilityRole[] = []
  if (!roles.transactionRecordId) choices.push('transaction_responsible')
  if (!roles.accountingRecordId) choices.push('accounting_entry_responsible')
  const selectedRole = proposed?.role
    ?? (declaration.role ? choices.find(item => item === declaration.role) : choices[0])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const api = useApiClient()
  const session = useOptionalAuthSession()
  const save = async (filename: string, value: unknown) => {
    if (!canUse()) return
    try { await saveDownloadBlob(statementFile(value), filename, readTeamContentContext()); setError('') }
    catch { if (canUse()) setError('preparation.downloadFailed') }
  }
  const select = async (attachmentId: string, source: FinanceDraftEvidenceSource, file: FinanceDraftFileMetadata) => {
    if (!canUse() || pending.current || !acceptsStatement(file)) return
    const context = readTeamContentContext()
    setPicking(false); setSelected(undefined); setError(''); setBusy(true); pending.current = true
    try {
      const bytes = await readExportBytes(financeEvidencePreviewPath(source, attachmentId),
        session?.token ?? null, 32768, context)
      const { statement, sha256 } = await readStatement(Uint8Array.from(bytes))
      if (!canUse()) return
      if (bytes.length !== Number(file.sizeBytes) || !statementCanBeRecorded(detail, statement, Boolean(proposed)))
        throw new Error('Evidence does not match the numbered preparation')
      if (proposed && (statement.kind !== 'responsibility' || statement.role !== proposed.role
        || statement.statement !== declaration.statement.trim() || source.kind !== 'ticket'))
        throw new Error('Declaration does not match the signed person’s input')
      setSelected({ filename: file.filename, statement, evidence: { attachmentId, source, sha256 } })
    } catch { if (canUse()) setError('preparation.invalidFile') }
    finally { pending.current = false; setBusy(false) }
  }
  const record = async () => {
    if (!canUse() || pending.current || !selected) return
    const context = readTeamContentContext()
    pending.current = true; setBusy(true); setError('')
    try {
      if (proposed) {
        if (selected.statement.kind !== 'responsibility' || selected.statement.statement !== declaration.statement.trim()
          || selected.statement.role !== proposed.role) return
        await proposed.record({ text: declaration.statement, source: selected.evidence })
        return
      }
      const command = await legalRecordCommand(detail, selected.statement, selected.evidence)
      if (!canUse()) return
      const outcome = await runInTeamContent(context, () => recordLegalEvidence(api, command))
      await requireOperationReceipt(outcome.receipt, recordAction(detail, selected.statement), command)
      if (canUse()) {
        if (selected.statement.kind === 'responsibility') setDeclaration({ statement: '' })
        setSelected(undefined); onRecorded()
      }
    } catch { if (canUse()) setError('preparation.recordFailed') }
    finally { pending.current = false; setBusy(false) }
  }
  const canDeclare = detail.issuingCountryCode === 'CZ' && detail.responsibilityReference && choices.length > 0
    && roles.status !== 'recorded'
  const canSign = Boolean(selectedRole && declaration.statement.trim())
  const model = responsibilityForm(selectedRole, declaration.statement, proposed ? [proposed.role] : choices, t)
  return <>
    {!proposed && artifact ? <Section title={t('preparation.addEvidence')} description={t('preparation.originalFileHint')}>
      <div className="flex flex-wrap gap-3">
        <button className={button} type="button" disabled={busy || !canUse()} onClick={() => setPicking(true)}>
          {t('preparation.chooseEvidence')}</button>
        <button className={button} type="button" disabled={busy || !canUse()} onClick={() => {
          void save('availability-template.json', availabilityTemplate(detail, artifact, crypto.randomUUID()))
        }}>{t('preparation.downloadTemplate')}</button>
      </div>
      <details className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center font-medium">{t('preparation.templateTitle')}</summary>
        <p>{t('preparation.templateHint')}</p>
        <p className="mt-2 break-words">{t('preparation.templateFields')}</p>
      </details>
    </Section> : !proposed ? <p>{t('preparation.artifactRequired')}</p> : null}
    {canDeclare ? <Section title={model.title} description={t('preparation.declarationHint')}>
      <form className="grid min-w-0 gap-4" onSubmit={event => {
        event.preventDefault()
        if (canUse() && selectedRole && canSign)
          void save('responsibility-statement.json', responsibilityStatement(detail, selectedRole, declaration.statement))
      }}>
        {model.fields.map(field => <FinanceCatalogueField key={field.id} field={field} maxLength={2000}
          disabled={busy} choose={t('choose')} onChange={value => setDeclaration(field.id === 'role'
            ? { ...declaration, role: choices.find(item => item === value) }
            : { ...declaration, statement: value })} />)}
        <button className={button + ' justify-self-start'} type="submit" disabled={busy || !canUse() || !canSign}>
          {model.submitLabel}</button>
      </form>
      {!artifact || proposed ? <button className={button} type="button" disabled={busy || !canUse()} onClick={() => setPicking(true)}>
        {t('preparation.chooseEvidence')}</button> : null}
    </Section> : null}
    {busy ? <p role="status">{t('preparation.working')}</p> : null}
    {error ? <p role="alert">{t(error)}</p> : null}
    {selected ? <Section title={t('preparation.reviewFile', { name: selected.filename })}>
      <FinanceFacts group={evidenceFacts(selected.statement, t)} />
      <div className="flex flex-wrap gap-3">
        <button type="button" className="admin-button admin-button-primary min-h-11"
          disabled={busy || !canUse()} onClick={() => { void record() }}>{t('preparation.recordEvidence')}</button>
        <button type="button" className={button} disabled={busy} onClick={() => { setSelected(undefined); setError('') }}>
          {t('close')}</button>
      </div>
    </Section> : null}
    {picking ? <FinanceDraftEvidenceSelection canSelect={acceptsStatement} onClose={() => setPicking(false)}
      onSelect={(id, source, file) => { void select(id, source, file) }} /> : null}
  </>
}
