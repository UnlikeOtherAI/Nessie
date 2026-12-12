import { useState, type ComponentProps } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { FinanceNativeEvidenceProposalSchema,
  type FinanceNativeLegalSource } from '@nessie/schemas/finance-native-legal'
import { financeEvidencePreviewPath } from '../../../../facades/finance-drafts/evidence'
import type { NativePreparation } from '../../../../facades/finance-native-preparations/contracts'
import { evidenceFacts, readStatement, type ResponsibilityDraft } from '../../../../facades/finance-native-preparations/model'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { readTeamContentContext } from '../../../../lib/team-content-context'
import { readExportBytes, saveDownloadBlob } from '../../../../lib/uploads'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { Section } from '../../../shared/PageBody'
import { FinanceFacts } from '../FinanceCatalogue'
import { PreparationEvidence } from './PreparationEvidence'

const statusKey = {
  pending: 'child.approvalGate.statusPending', completed: 'child.approvalGate.statusApproved',
  declined: 'child.approvalGate.statusRejected', cancelled: 'child.approvalGate.statusCancelled',
  expired: 'child.approvalGate.statusExpired',
} as const
const button = 'admin-button admin-button-secondary min-h-11'

function SignedResponsibilityReview({ detail, canUse, onRecorded, proposed }: Pick<
  ComponentProps<typeof PreparationEvidence>, 'detail' | 'canUse' | 'onRecorded' | 'proposed'
>) {
  const [declaration, setDeclaration] = useState<ResponsibilityDraft>({ statement: '' })
  return <PreparationEvidence detail={detail} canUse={canUse} onRecorded={onRecorded}
    declaration={declaration} setDeclaration={setDeclaration} proposed={proposed} />
}

export function LegalEvidenceProposals({ detail, canManage, canUse, onRecorded }: {
  detail: NativePreparation; canManage: boolean; canUse: () => boolean; onRecorded: () => void
}) {
  const [params] = useSearchParams()
  const proposal = FinanceNativeIdSchema.safeParse(params.get('evidenceProposal'))
  const { t, i18n } = useTranslation('financeNativeActions')
  const { t: approval } = useTranslation('channels')
  const { t: decision } = useTranslation('emailTriggerReplies')
  const session = useOptionalAuthSession()
  const [fileError, setFileError] = useState(false)
  const { target } = detail.preparation
  const { documentId, documentKind: kind } = target
  const { ledgerId } = detail.preparedCommand
  const review = useFinanceProposalReview({ key: ['document-evidence-proposals', ledgerId, kind, documentId],
    proposalId: proposal.data?.toLowerCase(), schema: FinanceNativeEvidenceProposalSchema,
    listPath: '/api/v1/finance/native/document-evidence-proposals?'
      + new URLSearchParams({ kind, documentId }).toString(),
    matches: row => row.review.ledgerId === ledgerId && row.review.target.documentId === documentId
      && row.review.target.documentKind === kind && row.review.target.evidenceHash === target.evidenceHash,
    onCompleted: onRecorded,
  })
  if (!review.target && !review.data?.length) return null
  const expiry = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const ready = () => canUse() && review.canUse() && !review.saving
  const downloadOriginal = async (evidence: FinanceNativeLegalSource) => {
    if (!ready() || evidence.source.kind !== 'ticket') return
    const context = readTeamContentContext()
    setFileError(false)
    try {
      const path = financeEvidencePreviewPath(evidence.source, evidence.attachmentId)
      const bytes = Uint8Array.from(await readExportBytes(path, session?.token ?? null, 32768, context))
      const { sha256 } = await readStatement(bytes)
      if (sha256 !== evidence.sha256) throw new Error('Original evidence digest changed')
      if (ready()) await saveDownloadBlob(new Blob([bytes], { type: 'application/json' }), 'evidence.json', context)
    } catch { if (ready()) setFileError(true) }
  }
  return <Section title={t('preparation.addEvidence')}>
    {review.failure || review.isError ? <div>
      <p role="alert">{t('preparation.unavailable')}</p>
      <button className={button} type="button" onClick={review.refetch}>{t('reload')}</button>
    </div> : null}
    {review.target && review.isLoading ? <p role="status">{t('loading')}</p> : null}
    {fileError ? <p role="alert">{t('preparation.downloadFailed')}</p> : null}
    {review.data?.map(row => {
      const { role, statement, evidence } = row.review
      const ownRole = row.status === 'pending' && canManage ? role : null
      return <div key={row.id} className="grid gap-3" data-nessie-private>
        <p role="status">{approval(statusKey[row.status])}</p>
        {statement ? <FinanceFacts group={evidenceFacts(statement, t)} /> : null}
        {evidence ? <button type="button" className={button + ' justify-self-start'} disabled={!ready()}
          onClick={() => { void downloadOriginal(evidence) }}>{t('preparation.downloadOriginal')}</button> : null}
        {row.status === 'pending' ? <>
          <p>{decision('expires')} <time dateTime={row.expiresAt}>{expiry.format(new Date(row.expiresAt))}</time></p>
          {ownRole ? <SignedResponsibilityReview detail={detail} canUse={ready} onRecorded={onRecorded} proposed={{
            role: ownRole, record: input => review.decide(row, 'approved', input),
          }} /> : null}
          <div className="flex flex-wrap gap-2">
            {statement ? <button type="button" className="admin-button admin-button-primary min-h-11"
              disabled={!canManage || !ready()}
              onClick={() => { void review.decide(row, 'approved') }}>{approval('child.approvalGate.approve')}</button> : null}
            <button type="button" className={button} disabled={!ready()}
              onClick={() => { void review.decide(row, 'declined') }}>{decision('decline')}</button>
          </div>
        </> : null}
      </div>
    })}
  </Section>
}
