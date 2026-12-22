import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_ACTIONS, FinanceBooksOwnershipProposalSchema, type FinanceBooksOwnershipProposal,
  type FinanceBooksPreparation, type FinanceBooksSetup } from '@nessie/schemas'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useFinanceProposalReview } from '../../../facades/finance-proposals'
import { booksErrorKey, booksPath } from '../../../facades/apps/finance-books-hooks'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Section } from '../../shared/PageBody'
import { AppFinanceBooksDeclaration } from './AppFinanceBooksDeclaration'
import { AppFinanceBooksSource } from './AppFinanceBooksSource'

export const isDeclaration = (row: FinanceBooksOwnershipProposal) =>
  row.operation === APPROVAL_ACTIONS.financeBooksDeclare
export const sameMap = (row: FinanceBooksOwnershipProposal, setup: FinanceBooksSetup) =>
  row.review.connectionId === setup.connection.id && row.review.connectionVersion === setup.connection.version
  && row.review.generationId === (setup.binding?.generationId ?? null)
  && (row.review.state === 'active') === Boolean(setup.binding && !setup.binding.retiredAt)

type ProposalProps = {
  setup: FinanceBooksSetup; identity: string; proposalId?: string | undefined
  prepareSource: () => Promise<FinanceBooksPreparation>; onCompleted: (id: string) => void
}

export function useBooksProposals({ setup, identity, proposalId, prepareSource, onCompleted }: ProposalProps) {
  const api = useApiClient()
  const [checked, setChecked] = useState<{ id: string; source: FinanceBooksPreparation }>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const listPath = booksPath(setup.connection.id) + '/proposals'
  const target = FinanceBooksOwnershipProposalSchema.shape.id.safeParse(proposalId)
  const review = useFinanceProposalReview({
    key: ['books-ownership-proposals', identity, setup.connection.id], listPath,
    ...(target.success ? { proposalId: target.data } : {}),
    schema: FinanceBooksOwnershipProposalSchema, matches: row => row.review.connectionId === setup.connection.id,
    onCompleted: row => onCompleted(row.id),
    submitDecision: (row, decision) => {
      if (decision === 'approved' && (checked?.id !== row.id || !sameMap(row, checked.source.setup)))
        throw new Error('The books ownership review changed')
      return api.post(listPath + '/' + row.id + '/decision', { decision, intentHash: row.intentHash,
        ...(decision === 'approved' && checked ? { preparationId: checked.source.preparationId,
          ...(isDeclaration(row) ? { exclusiveSalesOwnership: true } : {}) } : {}) })
    },
  })
  const checkSource = async (row: FinanceBooksOwnershipProposal) => {
    setChecked(undefined); setFailed(false); setBusy(true)
    try {
      const source = await prepareSource()
      if (!sameMap(row, source.setup)) setFailed(true)
      else setChecked({ id: row.id, source })
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  const admitted = review.canUse()
  const disabled = busy || review.saving || !admitted
  return { checked, setChecked, failed, review, checkSource, admitted, disabled }
}

export function AppFinanceBooksProposals({ connectionLabel, teamName, disambiguate, ...props }: ProposalProps & {
  connectionLabel: string; teamName: string; disambiguate: boolean
}) {
  const { setup } = props
  const { checked, setChecked, failed, review, checkSource, admitted, disabled } = useBooksProposals(props)
  const { t } = useTranslation('apps')
  const { t: approval } = useTranslation('emailTriggerReplies')
  const { t: common } = useTranslation('common')
  if (!review.target && !review.data?.length) return null
  return <Section title={t('books.requests')}>
    {review.isLoading ? <p role="status">{t('books.checking')}</p> : null}
    {review.isError || review.failure ? <div className="grid justify-items-start gap-2">
      <p role="alert">{t(booksErrorKey(review.failure?.error))}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={review.refetch}>
        {common('retry')}
      </button>
    </div> : null}
    {failed ? <p role="alert">{t('books.errors.bindingChanged')}</p> : null}
    {review.data?.map(row => {
      const source = admitted && sameMap(row, setup) && checked?.id === row.id ? checked.source : undefined
      const declaration = isDeclaration(row)
      return <section key={row.id} className="grid gap-3 py-3" data-nessie-private>
        <p className="font-medium">{t(declaration ? 'books.requestDeclare' : 'books.requestRetire')}</p>
        {row.status !== 'pending' ? <p role="status">{t('books.requestStatus.' + row.status)}</p> : <>
          {!sameMap(row, setup) ? <p role="alert">{t('books.errors.bindingChanged')}</p> : null}
          <div className="flex flex-wrap gap-2">
            {!source ? <button type="button" className="admin-button admin-button-primary"
              disabled={disabled || !sameMap(row, setup)} onClick={() => { void checkSource(row) }}>
              {t('books.reviewRequest')}
            </button> : null}
            <button type="button" className="admin-button admin-button-secondary" disabled={disabled}
              onClick={() => { setChecked(undefined); void review.decide(row, 'declined') }}>
              {approval('decline')}
            </button>
          </div>
          {source && declaration ? <AppFinanceBooksDeclaration busy={disabled} connectionLabel={connectionLabel}
            disambiguate={disambiguate} key={source.preparationId} preparation={source} teamName={teamName}
            onCancel={() => setChecked(undefined)} onConfirm={() => { void review.decide(row, 'approved') }} /> : null}
          {source && !declaration ? <ConfirmDialog open title={t('books.retireTitle')} destructive
            body={<div className="grid gap-3" data-nessie-private>
              <AppFinanceBooksSource connectionLabel={connectionLabel} disambiguate={disambiguate}
                setup={source.setup} teamName={teamName} />
              <p>{t('books.retireBody', { books: source.setup.books.name, team: teamName })}</p>
            </div>}
            cancelLabel={t('books.cancel')} confirmLabel={t('books.retire')} pending={review.saving}
            onCancel={() => setChecked(undefined)} onConfirm={() => { void review.decide(row, 'approved') }} /> : null}
        </>}
      </section>
    })}
  </Section>
}
