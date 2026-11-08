import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AppDetailRecord, FinanceBooksPreparation } from '@nessie/schemas'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useTeams } from '../../../facades/projects/hooks'
import { sectionFeatureEnabled } from '../../../navigation/section-feature-flags'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useFinanceBooks, booksErrorKey } from '../../../facades/apps/finance-books-hooks'
import { Section } from '../../shared/PageBody'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { AppFinanceBooksDeclaration } from './AppFinanceBooksDeclaration'

/** Xero's existing detail owns setup. Its header/Back/tab registry remains the only navigation owner. */
export const AppFinanceBooks = ({ app }: { app: AppDetailRecord }) => {
  const session = useOptionalAuthSession()
  const me = session?.me
  const context = useTeamContentContext()
  if (app.slug !== 'xero' || !me?.context.teamId || !sectionFeatureEnabled('finance', Boolean(me.user.superAdmin))) return null
  const identity = JSON.stringify([context.generation, me.user.id, me.session.sessionId,
    me.context.organizationId, me.context.teamId])
  return <BooksSetup app={app} identity={identity} key={identity} teamId={me.context.teamId} />
}
const BooksSetup = ({ app, identity, teamId }: { app: AppDetailRecord; identity: string; teamId: string }) => {
  const { t } = useTranslation('apps')
  const { data: teams } = useTeams()
  const [connectionId, setConnectionId] = useState(app.connections[0]?.id ?? '')
  const connection = app.connections.find(row => row.id === connectionId)
  const teamName = teams?.find(row => row.id === teamId)?.name
  return <section className="grid gap-4" data-nessie-private data-testid="finance-books-setup">
    <Section description={t('books.explanation')} title={t('books.title')}>
      {!connection ? <p>{t('books.connectFirst')}</p> : <div className="grid max-w-2xl gap-4">
        <FormField label={t('books.connection')}>
          <Select onChange={event => setConnectionId(event.target.value)} value={connectionId}>
            {app.connections.map(row => <option key={row.id} value={row.id}>{row.displayName} · {row.id}</option>)}
          </Select>
        </FormField>
        {teamName ? <BooksConnection connectionId={connection.id} connectionLabel={connection.displayName}
          identity={identity} key={connection.id} teamId={teamId} teamName={teamName} />
          : <p role="status">{t('books.teamLoading')}</p>}
      </div>}
    </Section>
  </section>
}
const BooksConnection = ({ connectionId, connectionLabel, identity, teamId, teamName }: {
  connectionId: string; connectionLabel: string; identity: string; teamId: string; teamName: string
}) => {
  const { t } = useTranslation('apps')
  const navigate = useOpenRoute()
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  const [cycle, setCycle] = useState(0)
  useEffect(() => {
    const change = () => { setVisible(document.visibilityState !== 'hidden'); setCycle(value => value + 1) }
    document.addEventListener('visibilitychange', change)
    window.addEventListener('focus', change)
    return () => { document.removeEventListener('visibilitychange', change); window.removeEventListener('focus', change) }
  }, [])
  // A hidden or newly focused page remounts all declaration controls and discards its checked state.
  return visible ? <BooksControls connectionId={connectionId} connectionLabel={connectionLabel}
    identity={identity + ':' + cycle} key={cycle} teamId={teamId} teamName={teamName} onPolicy={() => {
      void navigate('/admin/advanced/access-rules')
    }} /> : <p>{t('books.checkAgain')}</p>
}
const BooksControls = ({ connectionId, connectionLabel, identity, teamId, teamName, onPolicy }: {
  connectionId: string; connectionLabel: string; identity: string; teamId: string; teamName: string
  onPolicy: () => void
}) => {
  const { t } = useTranslation('apps')
  const { query, prepare, configure, retire } = useFinanceBooks(connectionId, identity, true)
  const [preparation, setPreparation] = useState<FinanceBooksPreparation | null>(null)
  const [retireOpen, setRetireOpen] = useState(false)
  const [readAfter, setReadAfter] = useState(0)
  const error = configure.error ?? retire.error ?? prepare.error ?? query.error
  const setup = !error && query.dataUpdatedAt >= readAfter ? query.data : undefined
  const reload = () => {
    setPreparation(null); configure.reset(); retire.reset(); prepare.reset()
    setReadAfter(Date.now()); void query.refetch()
  }
  const busy = prepare.isPending || configure.isPending || retire.isPending
  if (error) return <div className="grid gap-3" role="alert">
    <p>{t(booksErrorKey(error))}</p>
    <div className="flex flex-wrap gap-2">
      <button className="admin-button admin-button-secondary" onClick={reload} type="button">{t('books.checkAgain')}</button>
      <button className="admin-button admin-button-secondary" onClick={onPolicy} type="button">{t('books.accessRules')}</button>
    </div>
  </div>
  if (!setup) return <p role="status">{t('books.checking')}</p>
  const active = setup.binding && !setup.binding.retiredAt
  return <div className="grid gap-4">
    <p className="break-words">{t('books.source', { team: teamName, teamId,
      connection: connectionLabel, connectionId, books: setup.books.name, booksId: setup.books.id })}</p>
    <p role="status">{t(active ? 'books.configured' : setup.binding ? 'books.retired' : 'books.notConfigured')}</p>
    <p className="text-sm text-[color:var(--tx2)]">{t('books.noFinancialReads')}</p>
    {!setup.canAdmin ? <div className="grid gap-2"><p>{t('books.errors.adminDenied')}</p>
      <button className="admin-button admin-button-secondary" onClick={onPolicy} type="button">{t('books.accessRules')}</button>
    </div> : active ? <>
      <button className="admin-button admin-button-secondary justify-self-start" onClick={() => setRetireOpen(true)}
        type="button">{t('books.retire')}</button>
      <ConfirmDialog body={<div data-nessie-private>{t('books.retireBody', { books: setup.books.name, team: teamName })}</div>}
        cancelLabel={t('books.cancel')}
        confirmLabel={t('books.retire')} destructive onCancel={() => setRetireOpen(false)} open={retireOpen}
        onConfirm={() => retire.mutate({ contractVersion: 1, generationId: setup.binding!.generationId },
          { onSuccess: () => { setRetireOpen(false); reload() } })}
        pending={retire.isPending} title={t('books.retireTitle')} />
    </> : preparation ? <AppFinanceBooksDeclaration busy={busy} connectionLabel={connectionLabel}
      key={preparation.preparationId} onCancel={() => setPreparation(null)} onConfirm={input =>
        configure.mutate(input, { onSuccess: reload })} preparation={preparation} teamName={teamName} />
      : <button className="admin-button admin-button-primary justify-self-start" disabled={busy}
        onClick={() => prepare.mutate(undefined, { onSuccess: setPreparation })} type="button">{t('books.review')}</button>}
  </div>
}
