import { Skeleton } from '../../../primitives/Skeleton'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ApiClientError } from '@nessie/client-core'
import { CommsCustomerImportBatchSchema, type CrmObject } from '@nessie/schemas'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'


import { useAddContactListMembers, useContactLists, useCreateContactList } from '../../../../facades/comms-contact-lists/hooks'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { crmRecordPath } from '../../../../facades/comms-crm/records'
import { importContextLost } from '../../../../facades/comms-customer-imports/errors'
import { useAddContactsImport } from '../../../../facades/comms-customer-imports/useAddContactsImport'
import { useImportPeople } from '../../../../facades/comms-customer-imports/useCustomerImport'
import { useImportSourceOptions } from '../../../../facades/comms-import-sources/hooks'
import { useAuthSession, useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { useToasts } from '../../../../providers/ToastProvider'
import { Button } from '../../../primitives/Button'
import { TabBar } from '../../../primitives/TabBar'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { CreateCrmRecordBody, NoCrmNotice } from '../crm-records/CreateCrmRecordBody'
import { canAdd, newListNameTaken, offeredWays, tickedOrdinals, type AddWay, type ListChoice } from './add-contacts-model'
import { AddingBody, DoneBody, ImportNotice } from './AddingSteps'
import { ImportSourcePanel } from './ImportSourcePanel'
import { ColumnsBody, ReadingBody, ReceiptsBody, readingOf, type Reading } from './ImportWorkSteps'
import { ListChooser } from './ListChooser'
import { ReviewPeopleStep } from './ReviewPeopleStep'
import { useImportChoice } from './useImportChoice'

export type AddContactsDialogProps = {
  /** The import the address refers to: one being checked, added, or just finished. */
  importId: string | null
  /** The list the dialog was opened from, chosen for the person until they choose another. */
  initialListId?: string | null | undefined
  onBatchId: (id: string) => void
  onClose: () => void
  /** Shows a list's page; the dialog is done with. */
  onOpenList: (id: string) => void
  /** Forget the import the address refers to. */
  onReset: () => void
  open: boolean
}

const SOURCE_NAMES = { hubspot: 'HubSpot', linkedin: 'LinkedIn', mailchimp: 'Mailchimp' } as const

/**
 * Add contacts: one dialog for the three ways a person brings people in.
 * By hand is the CRM's own form. Import and Paste text read people from
 * somewhere, show them with a tick each, ask which list they go into, and
 * add the ticked ones — one or five thousand — with nothing written before
 * the one button is pressed. Closing it before that button erases what was
 * read; closing it while people are being added pauses, and the address
 * keeps the import so opening it again carries on.
 */
const AddContactsFlow = ({
  importId, initialListId, onBatchId, onClose, onOpenList, onReset, scope,
}: Omit<AddContactsDialogProps, 'open'> & { scope: string }) => {
  const { t, i18n } = useTranslation('commsCrm')
  const { t: common } = useTranslation('common')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const navigate = useOpenRoute()
  const { pushToast } = useToasts()
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? ''
  const formId = useId()
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const authorities = useCustomerAuthorities()
  const noCrm = authorities.isSuccess && !authorities.data.authorities.some((row) => row.teamId === teamId)
  const canConfigure = authorities.data?.teams.find((team) => team.id === teamId)?.canConfigure ?? false
  const sourceOptions = useImportSourceOptions(scope, true)
  const sources = sourceOptions.data ?? null
  const lists = useContactLists().data ?? []
  const createList = useCreateContactList()
  const addMembers = useAddContactListMembers()
  const validId = importId && CommsCustomerImportBatchSchema.shape.id.safeParse(importId).success ? importId : null
  const flow = useAddContactsImport({ importId: validId, onBatchId, onReset, open: true, scope, teamId })
  const { batch, busy, phase } = flow
  // Deliberately NOT a `useTabParam` host (docs/navigation/overview.md §1, "Tab
  // hosts"): the way in is one answer of a dialog that is thrown away with it,
  // and a URL param would outlive the dialog and collide with the Contacts page's own.
  const [chosenWay, setWay] = useState<AddWay>('hand')
  const ways = offeredWays(sources)
  const way = ways.includes(chosenWay) ? chosenWay : 'hand'
  const choice = useImportChoice({
    canConnectHubSpot: me?.user.superAdmin ?? false, enabled: phase === 'choose' && way === 'import', scope, sources,
  })
  const [text, setText] = useState('')
  const [list, setList] = useState<ListChoice>(initialListId ? { id: initialListId, kind: 'existing' } : { kind: 'none' })
  const [unticked, setUnticked] = useState<Set<number>>(() => new Set())
  const [columns, setColumns] = useState<'mapping' | 'sheet' | null>(null)
  const [seeing, setSeeing] = useState(false)
  const [formPending, setFormPending] = useState(false)
  const [formRecovery, setFormRecovery] = useState(false)
  const [listPending, setListPending] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [reading, setReading] = useState<Reading | null>(null)
  const found = useImportPeople(scope, batch?.id ?? '', batch?.mappingHash ?? '',
    phase === 'review' && Boolean(batch?.mappingHash))
  const view = phase === 'review' && columns ? 'columns' : phase
  const error = localError ?? (flow.error || (importId && !validId ? 'import.errors.unavailable' : null))
  const { resetSignIns } = choice
  // A sign-in the service no longer honours is spent: the source asks for a new one.
  useEffect(() => {
    if (flow.error === 'import.errors.signInEnded') resetSignIns()
  }, [flow.error, resetSignIns])

  // Losing the right to the source takes the people it showed off the screen with it.
  const { forget } = flow
  const peopleError = found.error
  useEffect(() => {
    if (peopleError && importContextLost(peopleError)) forget(peopleError)
  }, [forget, peopleError])

  const listBusy = listPending || createList.isPending || addMembers.isPending
  const nameTaken = !listBusy && list.kind === 'new' && newListNameTaken(lists, list.name)
  const listName = list.kind === 'existing' ? lists.find((row) => row.id === list.id)?.name ?? null
    : list.kind === 'new' ? list.name.trim() || null : null
  const ticked = tickedOrdinals(found.people, unticked)

  /** The id of the list to fill: none, the one chosen, or the one named now; `undefined` when it could not be made. */
  const resolveList = async (): Promise<string | null | undefined> => {
    if (list.kind === 'none') return null
    if (list.kind === 'existing') return list.id
    try {
      const made = await createList.mutateAsync(list.name.trim())
      // A second press reuses the list this one made.
      setList({ id: made.id, kind: 'existing' })
      return made.id
    } catch (failure) {
      setLocalError(failure instanceof ApiClientError && failure.code === 'CONTACT_LIST_NAME_TAKEN'
        ? 'add.errors.listTaken' : 'add.errors.list')
      return undefined
    }
  }
  const read = async (next: Reading, build: () => Promise<Parameters<typeof flow.start>[0]>) => {
    setLocalError(null)
    flow.setError('')
    try {
      const source = await build()
      setReading(next)
      setUnticked(new Set())
      setColumns(null)
      await flow.start(source)
    } catch (failure) {
      setLocalError(failure instanceof Error && failure.message.startsWith('import.') ? failure.message : 'import.errors.source')
    }
  }
  const add = async () => {
    if (!found.complete || busy || listPending) return
    setLocalError(null)
    setListPending(true)
    const listId = await resolveList()
    setListPending(false)
    if (listId !== undefined) await flow.add(ticked, listId)
  }
  const created = async (id: string, schema: CrmObject) => {
    const listId = await resolveList()
    let listed = listId !== undefined
    if (listId) {
      try { await addMembers.mutateAsync({ id: listId, recordIds: [id] }) } catch { listed = false }
    }
    // The contact exists either way; a list that did not take them is said, not swallowed.
    if (!listed) pushToast({ body: t('add.hand.notListedBody'), title: t('add.hand.notListedTitle') })
    onClose()
    void navigate(crmRecordPath({ ...schema, kind: 'contacts' }, id))
  }
  const back = () => {
    setLocalError(null)
    setReading(null)
    setSeeing(false)
    setColumns(null)
    flow.discard()
  }
  const close = () => {
    // Finished: the next Add contacts starts afresh. Mid-add: paused, and the address keeps it.
    if (phase === 'done') onReset()
    else if (phase === 'adding') flow.pause()
    else if (phase !== 'choose') flow.discard()
    onClose()
  }
  const stop = async () => {
    flow.pause()
    if (batch) await flow.perform(() => flow.api.cancel(batch.id))
  }

  const waiting = phase === 'choose' && (authorities.isLoading || sourceOptions.isLoading)
  const listChooser = (
    <ListChooser disabled={listBusy} lists={lists}
      onChange={(next) => { setList(next); setLocalError(null) }} value={list} />
  )
  const fileSource = way === 'import' && (choice.source === 'file' || choice.source === 'linkedin')
  const doneList = batch?.listId ? lists.find((row) => row.id === batch.listId) ?? null : null

  const footer = (): ReactNode => {
    if (view === 'columns') return null
    if (view === 'choose') {
      if (waiting || noCrm) return <FormActions><Button onClick={close} variant="primary">{t('add.close')}</Button></FormActions>
      return (
        <FormActions>
          <Button disabled={formPending} onClick={close}>{t('add.cancel')}</Button>
          {way === 'hand' ? (
            <Button disabled={formPending || (!formRecovery && (nameTaken || !canAdd(1, list)))} form={formId} type="submit" variant="primary">
              {formRecovery && !formPending ? common('retry') : t(formPending ? 'create.pending' : 'create.submit')}
            </Button>
          ) : way === 'paste' ? (
            <Button disabled={text.trim().length === 0 || busy}
              onClick={() => void read({ kind: 'text' }, async () => ({ kind: 'text', text }))} variant="primary">
              {t('add.paste.find')}
            </Button>
          ) : (
            <Button disabled={!choice.request || busy} onClick={() => {
              const { request } = choice
              if (request) void read({ kind: request.reading, name: request.name }, request.build)
            }} variant="primary">
              {t('add.continue')}
            </Button>
          )}
        </FormActions>
      )
    }
    if (view === 'reading') {
      return <FormActions><Button onClick={back}>{t('add.review.back')}</Button></FormActions>
    }
    if (view === 'review') {
      return (
        <div className="grid gap-4 border-t border-[color:var(--sep)] pt-4">
          {listChooser}
          <FormActions>
            <Button disabled={listPending} onClick={back}>{t('add.review.back')}</Button>
            <Button disabled={!found.complete || busy || listPending || nameTaken || !canAdd(ticked.length, list)}
              onClick={() => void add()} variant="primary">
              {ticked.length === 0 ? t('add.review.addNone')
                : listName ? t('add.review.addToList', { list: listName, shown: number(ticked.length) })
                  : t('add.review.add', { count: ticked.length, shown: number(ticked.length) })}
            </Button>
          </FormActions>
        </div>
      )
    }
    if (view === 'adding') {
      return flow.running ? (
        <FormActions><Button onClick={flow.pause}>{t('import.pause')}</Button></FormActions>
      ) : (
        <FormActions>
          <Button disabled={busy} onClick={() => void stop()}>{t('add.adding.discard')}</Button>
          <Button disabled={busy} onClick={() => void flow.begin()} variant="primary">{t('import.resume')}</Button>
        </FormActions>
      )
    }
    return (
      <FormActions>
        {seeing ? <Button onClick={() => setSeeing(false)}>{t('add.review.back')}</Button>
          : doneList ? <Button onClick={() => onOpenList(doneList.id)}>{t('add.done.openList', { list: doneList.name })}</Button>
            : null}
        <Button onClick={close} variant="primary">{t('add.done.close')}</Button>
      </FormActions>
    )
  }

  const body = (): ReactNode => {
    if (view === 'choose') {
      if (waiting) return <Skeleton label={t('loading')} variant="list" />
      if (noCrm) return <NoCrmNotice canConfigure={canConfigure} onLeave={onClose} teamId={teamId} />
      return (
        <>
          <TabBar
            ariaLabel={t('add.ways.label')}
            idPrefix="add-contacts"
            items={ways.map((value) => ({ label: t(`add.ways.${value}`), value }))}
            onChange={(next) => { setWay(next); setLocalError(null); flow.setError('') }}
            value={way}
          />
          {error && !fileSource ? <FormError>{t(error)}</FormError> : null}
          <div id={`add-contacts-tabpanel-${way}`} role="tabpanel">
            {way === 'hand' ? (
              <CreateCrmRecordBody
                beforeActions={listChooser}
                formId={formId}
                kind="contacts"
                onCreated={(id, schema) => void created(id, schema)}
                onLeave={onClose}
                onPendingChange={setFormPending}
                onRecoveryChange={setFormRecovery}
              />
            ) : way === 'import' ? (
              <ImportSourcePanel choice={choice} disabled={busy} fileError={error && fileSource ? t(error) : undefined}
                onLeave={onClose} scope={scope} teamId={teamId} />
            ) : (
              <FormField help={t('add.paste.text')} label={t('add.paste.label')}>
                <Textarea autoFocus className="min-h-48" disabled={busy}
                  onChange={(event) => setText(event.target.value)} placeholder={t('add.paste.placeholder')}
                  rows={8} value={text} />
              </FormField>
            )}
          </div>
        </>
      )
    }
    const failure = error ? <FormError>{t(error)}</FormError> : null
    if (view === 'reading') {
      return (
        <>
          {failure}
          <ReadingBody batch={batch} error={error} onRetry={batch ? () => { setLocalError(null); flow.setError('') } : undefined}
            reading={reading ?? (batch ? readingOf(batch) : null)} />
        </>
      )
    }
    if (!batch) return failure
    if (view === 'columns') {
      return (
        <>
          {failure}
          <ColumnsBody batch={batch} flow={flow} onDiscard={back} onPreviewed={() => setUnticked(new Set())}
            onReview={() => setColumns(null)} onStep={setColumns}
            step={columns ?? (batch.selection ? 'mapping' : 'sheet')} />
        </>
      )
    }
    if (view === 'review') {
      const { source } = batch
      return (
        <>
          {failure}
          <ImportNotice batch={batch} />
          <ReviewPeopleStep
            batch={batch}
            found={found}
            listChosen={list.kind !== 'none'}
            onChangeColumns={() => setColumns('mapping')}
            onTick={(ordinal, isTicked) => setUnticked((previous) => {
              const next = new Set(previous)
              if (isTicked) next.delete(ordinal)
              else next.add(ordinal)
              return next
            })}
            onTickAll={(all) => setUnticked(all ? new Set()
              : new Set(found.people.filter((person) => !person.issue).map((person) => person.ordinal)))}
            sourceLabel={source.kind === 'text' ? t('add.theText')
              : source.kind === 'upload' || source.kind === 'document' ? source.filename
                : source.label ?? SOURCE_NAMES[source.kind]}
            unticked={unticked}
          />
        </>
      )
    }
    if (view === 'adding') return <>{failure}<AddingBody batch={batch} running={flow.running} /></>
    return (
      <>
        {failure}
        {seeing ? <ReceiptsBody batch={batch} flow={flow} scope={scope} />
          : <DoneBody batch={batch} listName={doneList?.name ?? null} onSeeWhich={() => setSeeing(true)} />}
      </>
    )
  }

  return (
    <Dialog
      description={view === 'choose' ? t('add.lead') : undefined}
      dismissDisabled={formPending || listPending}
      footer={footer()}
      initialFocusRef={bodyRef}
      onClose={close}
      open
      size={seeing ? 'xl' : 'lg'}
      title={t('add.title')}
    >
      {/* Focus lands on the body, not the close cross, so the first thing a
          keyboard reads is the question and the cross does not light up. */}
      <div className="grid min-w-0 gap-5 pt-4 outline-none" ref={bodyRef} tabIndex={-1}>{body()}</div>
    </Dialog>
  )
}

/** A new account mounts a fresh dialog before any previous account's people paint. */
export const AddContactsDialog = ({ open, ...props }: AddContactsDialogProps) => {
  // Optional: the menu that hosts this is drawn before a session exists, where the dialog is nothing.
  const me = useOptionalAuthSession()?.me ?? null
  const scope = me ? JSON.stringify([me.user.id, me.context.organizationId, me.context.teamId]) : ''
  const previousScope = useRef(scope)
  const { onClose, onReset } = props
  useEffect(() => {
    if (previousScope.current !== scope) { onReset(); onClose() }
    previousScope.current = scope
  }, [onClose, onReset, scope])
  return me && open ? <AddContactsFlow key={scope} {...props} scope={scope} /> : null
}
