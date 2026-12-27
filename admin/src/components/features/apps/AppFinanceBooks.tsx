import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { AppDetailRecord, FinanceBooksPreparation } from '@nessie/schemas'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useTeams } from '../../../facades/projects/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useFinanceBooks, booksErrorKey } from '../../../facades/apps/finance-books-hooks'
import { Section } from '../../shared/PageBody'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { QueryState } from '../../shared/QueryState'
import { AppFinanceBooksSource } from './AppFinanceBooksSource'
import { AppFinanceBooksDeclaration } from './AppFinanceBooksDeclaration'
import { AppFinanceBooksProposals } from './AppFinanceBooksProposals'

/** Xero's existing detail owns setup. Its header/Back/tab registry remains the only navigation owner. */
export const AppFinanceBooks = ({ app, onOpenAccounts, onOpenConnect }: {
  app: AppDetailRecord; onOpenAccounts: () => void; onOpenConnect: () => void
}) => {
  const scope = useBooksScope(app)
  if (!scope) return null
  const { teamId, identity } = scope
  return <BooksSetup app={app} identity={identity} key={identity} onOpenAccounts={onOpenAccounts}
    onOpenConnect={onOpenConnect} teamId={teamId} />
}

export function useBooksScope(app: AppDetailRecord) {
  const me = useOptionalAuthSession()?.me
  const context = useTeamContentContext()
  if (app.slug !== 'xero' || !me?.context.teamId || me.context.teamInterface === 'family') return null
  const identity = JSON.stringify([context.generation, me.user.id, me.session.sessionId,
    me.context.organizationId, me.context.teamId])
  return { teamId: me.context.teamId, identity }
}

export function useBooksConnection(app: AppDetailRecord, teamId: string) {
  const teams = useTeams()
  const [params, setParams] = useSearchParams()
  const linkedId = params.get('connection')
  const [selection, setSelection] = useState(app.connections[0]?.id)
  // A missing account in an ownership link must not open another account's books.
  const wanted = linkedId ?? selection ?? app.connections[0]?.id
  const connection = app.connections.find(row => row.id === wanted)
  const proposalId = linkedId && connection ? params.get('proposal') ?? undefined : undefined
  const teamName = teams.data?.find(row => row.id === teamId)?.name
  const teamHomonym = (teams.data?.filter(row => row.name === teamName).length ?? 0) > 1
  const teamRead = {
    isLoading: teams.isPending || (!teamName && teams.isFetching),
    isError: teams.isError || !teamName,
    refetch: teams.refetch,
  }
  const homonym = (label: string) => app.connections.filter(row => row.displayName === label).length > 1
  const select = (id: string) => {
    setSelection(id)
    if (linkedId !== null || params.has('proposal')) setParams(previous => {
      const next = new URLSearchParams(previous)
      next.delete('connection'); next.delete('proposal')
      return next
    }, { replace: true })
  }
  return { connection, proposalId, teamRead, teamName, teamHomonym, homonym, select }
}

const BooksSetup = ({ app, identity, teamId, onOpenAccounts, onOpenConnect }: {
  app: AppDetailRecord; identity: string; teamId: string; onOpenAccounts: () => void; onOpenConnect: () => void
}) => {
  const { t } = useTranslation('apps')
  const { connection, proposalId, teamRead, teamName, teamHomonym, homonym, select } = useBooksConnection(app, teamId)
  return <section className="grid gap-4" data-nessie-private data-testid="finance-books-setup">
    <Section description={t('books.explanation')} title={t('books.title')}>
      <p className="mb-4 text-sm text-[color:var(--tx2)]">{t('books.nativeIndependent')}</p>
      {app.connections.length === 0 ? <div className="grid justify-items-start gap-3"><p>{t('books.connectFirst')}</p>
        {app.availableForNewConnections !== false ? <button className="admin-button admin-button-secondary"
          onClick={onOpenConnect} type="button">{t('app.connect')}</button> : null}</div> : <div className="grid max-w-2xl gap-4">
        <FormField label={t('books.connection')} error={connection ? undefined : t('books.errors.connectionMissing')}>
          <Select onChange={event => select(event.target.value)} value={connection?.id ?? ''}>
            {!connection ? <option disabled value="">{t('app.unavailable')}</option> : null}
            {app.connections.map(row => <option key={row.id} value={row.id}>
              {homonym(row.displayName) ? row.displayName + ' · ' + row.id : row.displayName}
            </option>)}
          </Select>
        </FormField>
        {!connection ? <button className="admin-button admin-button-secondary justify-self-start"
          onClick={onOpenAccounts} type="button">{t('books.openAccounts')}</button> : (
          <QueryState errorLabel={t('books.errors.unavailable')} loadingLabel={t('books.teamLoading')}
            query={teamRead} retryLabel={t('books.checkAgain')}>
            {() => teamName ? <BooksConnection connectionId={connection.id} connectionLabel={connection.displayName}
              disambiguate={homonym(connection.displayName) || teamHomonym}
              identity={identity} key={connection.id}
              onOpenAccounts={onOpenAccounts} proposalId={proposalId} teamName={teamName} /> : null}
          </QueryState>
        )}
      </div>}
    </Section>
  </section>
}
export function useBooksVisibility() {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  const [cycle, setCycle] = useState(0)
  useEffect(() => {
    const change = () => { setVisible(document.visibilityState !== 'hidden'); setCycle(value => value + 1) }
    document.addEventListener('visibilitychange', change)
    window.addEventListener('focus', change)
    return () => { document.removeEventListener('visibilitychange', change); window.removeEventListener('focus', change) }
  }, [])
  return { visible, cycle }
}

const BooksConnection = ({ connectionId, connectionLabel, disambiguate, identity, teamName, onOpenAccounts,
  proposalId }: {
  connectionId: string; connectionLabel: string; disambiguate: boolean; identity: string; teamName: string
  onOpenAccounts: () => void; proposalId?: string | undefined
}) => {
  const { t } = useTranslation('apps')
  const navigate = useOpenRoute()
  const { visible, cycle } = useBooksVisibility()
  // A hidden or newly focused page remounts all declaration controls and discards its checked state.
  return visible ? <BooksControls connectionId={connectionId} connectionLabel={connectionLabel}
    disambiguate={disambiguate} identity={identity + ':' + cycle} key={cycle}
    onOpenAccounts={onOpenAccounts} proposalId={proposalId} teamName={teamName} onPolicy={() => {
      void navigate('/admin/advanced/access-rules')
    }} /> : <p>{t('books.checkAgain')}</p>
}
export function useBooksControls(connectionId: string, identity: string) {
  const { query, prepare, configure, retire } = useFinanceBooks(connectionId, identity, true)
  const [preparation, setPreparation] = useState<FinanceBooksPreparation | null>(null)
  const [readAfter, setReadAfter] = useState(0)
  const [completedProposal, setCompletedProposal] = useState<string>()
  const error = configure.error ?? retire.error ?? prepare.error ?? query.error
  const setup = !error && query.dataUpdatedAt >= readAfter ? query.data : undefined
  const reload = () => {
    setPreparation(null); configure.reset(); retire.reset(); prepare.reset()
    setReadAfter(Date.now()); void query.refetch()
  }
  const busy = prepare.isPending || configure.isPending || retire.isPending
  const reason = booksErrorKey(error)
  const policyDenied = reason === 'books.errors.viewDenied' || reason === 'books.errors.adminDenied'
  const accountRepair = ['connectionMissing', 'connectionInactive', 'booksMissing', 'credentialMissing',
    'credentialRejected', 'providerDenied', 'booksNotAuthorized'].some(code => reason === 'books.errors.' + code)
  return { prepare, configure, retire, preparation, setPreparation, completedProposal,
    setCompletedProposal, error, setup, reload, busy, reason, policyDenied, accountRepair }
}

const BooksControls = ({ connectionId, connectionLabel, disambiguate, identity, teamName, onPolicy, onOpenAccounts,
  proposalId }: {
  connectionId: string; connectionLabel: string; disambiguate: boolean; identity: string; teamName: string
  onPolicy: () => void; onOpenAccounts: () => void; proposalId?: string | undefined
}) => {
  const { t } = useTranslation('apps')
  const { prepare, configure, retire, preparation, setPreparation, completedProposal,
    setCompletedProposal, error, setup, reload, busy, reason, policyDenied, accountRepair,
  } = useBooksControls(connectionId, identity)
  if (error) return <div className="grid gap-3" role="alert">
    <p>{t(reason)}</p>
    <div className="flex flex-wrap gap-2">
      {policyDenied ? <button className="admin-button admin-button-secondary" onClick={onPolicy}
        type="button">{t('books.accessRules')}</button> : null}
      {accountRepair ? <button className="admin-button admin-button-secondary admin-button-wrap" onClick={onOpenAccounts}
        type="button">{t('books.openAccounts')}</button> : null}
      <button className="admin-button admin-button-secondary" onClick={reload} type="button">{t('books.checkAgain')}</button>
    </div>
  </div>
  if (!setup) return <p role="status">{t('books.checking')}</p>
  const active = setup.binding?.retiredAt === null ? setup.binding : null
  return <div className="grid gap-4">
    <AppFinanceBooksSource connectionLabel={connectionLabel} disambiguate={disambiguate}
      setup={setup} teamName={teamName} />
    <p role="status">{t(active ? 'books.configured' : setup.binding ? 'books.retired' : 'books.notConfigured')}</p>
    <p className="text-sm text-[color:var(--tx2)]">{t('books.noFinancialReads')}</p>
    {setup.canAdmin ? <AppFinanceBooksProposals connectionLabel={connectionLabel}
      disambiguate={disambiguate} identity={identity} onCompleted={id => { setCompletedProposal(id); reload() }}
      prepareSource={() => prepare.mutateAsync(undefined)} proposalId={proposalId ?? completedProposal}
      setup={setup} teamName={teamName} />
      : null}
    {!setup.canAdmin ? <div className="grid gap-2"><p>{t('books.errors.adminDenied')}</p>
      <button className="admin-button admin-button-secondary" onClick={onPolicy} type="button">{t('books.accessRules')}</button>
    </div> : active ? <RetireDeclaration key={active.generationId} books={setup.books.name} team={teamName}
      onConfirm={() => retire.mutate({ contractVersion: 1, generationId: active.generationId }, { onSuccess: reload })}
      pending={retire.isPending} />
      : preparation ? <AppFinanceBooksDeclaration busy={busy} connectionLabel={connectionLabel}
      disambiguate={disambiguate}
      key={preparation.preparationId} onCancel={() => setPreparation(null)} onConfirm={input =>
        configure.mutate(input, { onSuccess: reload })} preparation={preparation} teamName={teamName} />
      : <button className="admin-button admin-button-primary justify-self-start" disabled={busy}
        onClick={() => prepare.mutate(undefined, { onSuccess: setPreparation })} type="button">{t('books.review')}</button>}
  </div>
}

/** A failed read or a replacement declaration ends the review, even when the names stay the same. */
const RetireDeclaration = ({ books, team, onConfirm, pending }: {
  books: string; team: string; onConfirm: () => void; pending: boolean
}) => {
  const { t } = useTranslation('apps')
  const [open, setOpen] = useState(false)
  return <>
    <button className="admin-button admin-button-secondary justify-self-start" disabled={pending}
      onClick={() => setOpen(true)} type="button">{t('books.retire')}</button>
    <ConfirmDialog body={<div data-nessie-private>{t('books.retireBody', { books, team })}</div>}
      cancelLabel={t('books.cancel')} confirmLabel={t('books.retire')} destructive onCancel={() => setOpen(false)}
      onConfirm={onConfirm} open={open} pending={pending} title={t('books.retireTitle')} />
  </>
}
