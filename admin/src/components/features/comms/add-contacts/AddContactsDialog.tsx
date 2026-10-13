import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { TabBar } from '../../../primitives/TabBar'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import {
  ADD_WAYS, canAdd, initialUnticked, newListNameTaken, tickedPeople,
  type AddProgress, type AddStep, type AddWay, type ContactList, type FoundPeople, type FoundPerson, type ListChoice,
} from './add-contacts-model'
import { AddingBody, DoneBody } from './AddingSteps'
import {
  ImportSourcePanel, importChoiceReady, importHasNoContinue, type ImportChoice, type ImportConnections,
} from './ImportSourcePanel'
import { ListChooser } from './ListChooser'
import { PasteTextPanel } from './PasteTextPanel'
import { ReviewPeopleStep } from './ReviewPeopleStep'

/** What a bulk way asks to be read. */
export type ReadRequest =
  | { kind: 'file'; file: File; source: 'file' | 'linkedin' }
  | { kind: 'text'; text: string }
  | { kind: 'mailchimp'; audienceId: string }
  | { kind: 'hubspot'; listId: string }

/** How an add run ended: the counts, and the list the contacts went into, created if it was new. */
export type AddOutcome = { list: ContactList | null; progress: AddProgress }

/** What the By-hand form needs from its host: the id its buttons submit by, and where to say it is busy. */
export type HostedForm = { id: string; onPendingChange: (pending: boolean) => void }

export type AddContactsDialogProps = {
  connections: ImportConnections
  /** Pictures of one state: the dialog opens already there. */
  initial?: {
    connecting?: boolean
    error?: string
    file?: File | null
    found?: FoundPeople
    list?: ListChoice
    outcome?: AddOutcome
    progress?: AddProgress
    source?: ImportChoice['source']
    step?: AddStep
    way?: AddWay
  }
  lists: readonly ContactList[]
  onAdd: (people: FoundPerson[], list: ListChoice, report: (progress: AddProgress) => void) => Promise<AddOutcome>
  /** Opens the column mapping of the file the people were read from. */
  onChangeColumns?: (() => void) | undefined
  onClose: () => void
  /** Opens Mailchimp's sign-in; resolves when the caller's `connections` carry the result. */
  onConnectMailchimp: () => Promise<void>
  onOpenList: (id: string) => void
  onRead: (request: ReadRequest) => Promise<FoundPeople>
  onSeeFailed: () => void
  open: boolean
  /** The By-hand form — the CRM's own record form — given the list chooser to place before its buttons. */
  renderForm: (listChooser: ReactNode, form: HostedForm) => ReactNode
}

const secondary = 'admin-button admin-button-secondary'
const primary = 'admin-button admin-button-primary'

export const AddContactsDialog = (props: AddContactsDialogProps) => (props.open ? <AddContactsFlow {...props} /> : null)

/**
 * Add contacts: one dialog for the three ways a person brings people in.
 * By hand is the CRM's own form. Import and Paste text read people from
 * somewhere, show them with a tick each, ask which list they go into, and
 * add the ticked ones — one or five thousand — with nothing written before
 * the one button is pressed.
 */
const AddContactsFlow = ({
  connections, initial, lists, onAdd, onChangeColumns, onClose, onConnectMailchimp, onOpenList, onRead, onSeeFailed,
  renderForm,
}: AddContactsDialogProps) => {
  const { t, i18n } = useTranslation('commsCrm')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const formId = useId()
  const bodyRef = useRef<HTMLDivElement | null>(null)
  // Deliberately NOT a `useTabParam` host (docs/navigation/overview.md §1, "Tab
  // hosts"): the way in is one answer of a dialog that is thrown away with it,
  // and a URL param would outlive the dialog and collide with the Contacts page's own.
  const [way, setWay] = useState<AddWay>(initial?.way ?? 'hand')
  const [step, setStep] = useState<AddStep>(initial?.step ?? 'choose')
  const [importChoice, setImportChoice] = useState<ImportChoice>({
    app: '', file: initial?.file ?? null, source: initial?.source ?? 'file',
  })
  const [failedFile, setFailedFile] = useState<File | null>(initial?.error && initial.file ? initial.file : null)
  const [text, setText] = useState('')
  const [found, setFound] = useState<FoundPeople | null>(initial?.found ?? null)
  const [list, setList] = useState<ListChoice>(initial?.list ?? { kind: 'none' })
  const [unticked, setUnticked] = useState<Set<string>>(() => initialUnticked(initial?.found?.people ?? []))
  const [search, setSearch] = useState('')
  const [onlyExisting, setOnlyExisting] = useState(false)
  const [progress, setProgress] = useState<AddProgress | null>(initial?.progress ?? initial?.outcome?.progress ?? null)
  const [outcome, setOutcome] = useState<AddOutcome | null>(initial?.outcome ?? null)
  const [connecting, setConnecting] = useState(initial?.connecting ?? false)
  const [formPending, setFormPending] = useState(false)
  const [error, setError] = useState<string | null>(initial?.error ?? null)
  const busy = step === 'reading' || step === 'adding'
  const listChosen = list.kind !== 'none'
  const nameTaken = list.kind === 'new' && newListNameTaken(lists, list.name)
  const ticked = found ? tickedPeople(found.people, unticked) : []
  const existingIds = (people: readonly FoundPerson[]) =>
    people.filter((person) => person.existing).map((person) => person.id)

  // Someone already a contact is never added twice: without a list they have
  // nowhere to go, so they stay unticked; with one, the reader may tick them in.
  const chooseList = (next: ListChoice) => {
    setList(next)
    if (next.kind === 'none' && found) setUnticked((previous) => new Set([...previous, ...existingIds(found.people)]))
  }
  const tickAll = (all: boolean) => {
    if (!found) return
    setUnticked(all
      ? new Set(listChosen ? [] : existingIds(found.people))
      : new Set(found.people.map((person) => person.id)))
  }
  const read = async (request: ReadRequest) => {
    setError(null)
    setStep('reading')
    try {
      const next = await onRead(request)
      setFound(next)
      setUnticked(initialUnticked(next.people))
      setSearch('')
      setOnlyExisting(false)
      setStep('review')
    } catch {
      if (request.kind === 'file') setFailedFile(request.file)
      setError(request.kind === 'text' ? 'add.errors.text' : request.kind === 'file' ? 'add.errors.file' : 'add.errors.app')
      setStep('choose')
    }
  }
  const readImport = () => {
    const { app, file, source } = importChoice
    if ((source === 'file' || source === 'linkedin') && file) void read({ file, kind: 'file', source })
    else if (source === 'mailchimp') void read({ audienceId: app, kind: 'mailchimp' })
    else if (source === 'hubspot') void read({ kind: 'hubspot', listId: app })
  }
  const add = async () => {
    if (!found) return
    setError(null)
    setStep('adding')
    const total = ticked.length
    setProgress({ added: 0, failed: 0, total })
    try {
      const result = await onAdd(ticked, list, setProgress)
      setOutcome(result)
      setProgress(result.progress)
      setStep('done')
    } catch {
      setError('add.errors.add')
      setStep('review')
    }
  }
  const connectMailchimp = async () => {
    setConnecting(true)
    try { await onConnectMailchimp() } finally { setConnecting(false) }
  }
  const fileError = error === 'add.errors.file' ? t(error, { name: failedFile?.name ?? importChoice.file?.name ?? '' }) : undefined
  const fileUnchanged = failedFile !== null && importChoice.file === failedFile
  const readingKey = way === 'paste' ? 'add.reading.text'
    : importChoice.source === 'file' || importChoice.source === 'linkedin' ? 'add.reading.file' : `add.reading.${importChoice.source}`
  const chosenListName = outcome?.list?.name
    ?? (list.kind === 'existing' ? lists.find((row) => row.id === list.id)?.name ?? null : list.kind === 'new' ? list.name.trim() : null)
  const addLabel = ticked.length === 0 ? t('add.review.addNone')
    : chosenListName ? t('add.review.addToList', { list: chosenListName, shown: number(ticked.length) })
      : t('add.review.add', { count: ticked.length, shown: number(ticked.length) })

  const footer = (): ReactNode => {
    if (step === 'choose' && way === 'hand') return (
      <FormActions>
        <button className={secondary} disabled={formPending} onClick={onClose} type="button">{t('add.cancel')}</button>
        <button className={primary} disabled={formPending} form={formId} type="submit">
          {t(formPending ? 'create.pending' : 'create.submit')}
        </button>
      </FormActions>
    )
    if (step === 'choose') return (
      <FormActions>
        <button className={secondary} onClick={onClose} type="button">{t('add.cancel')}</button>
        {way === 'import' ? (
          importHasNoContinue(importChoice, connections) ? null : (
            <button
              className={primary}
              disabled={!importChoiceReady(importChoice, connections) || fileUnchanged}
              onClick={readImport}
              type="button"
            >
              {t('add.continue')}
            </button>
          )
        ) : (
          <button className={primary} disabled={text.trim().length === 0} onClick={() => void read({ kind: 'text', text })}
            type="button">
            {t('add.paste.find')}
          </button>
        )}
      </FormActions>
    )
    if (step === 'reading') return (
      <FormActions>
        <button className={secondary} onClick={() => setStep('choose')} type="button">{t('add.review.back')}</button>
      </FormActions>
    )
    if (step === 'review') return (
      <div className="grid gap-4 border-t border-[color:var(--sep)] pt-4">
        <ListChooser lists={lists} onChange={chooseList} value={list} />
        <FormActions>
          <button className={secondary} onClick={() => setStep('choose')} type="button">{t('add.review.back')}</button>
          <button className={primary} disabled={!canAdd(ticked.length, list) || nameTaken} onClick={() => void add()} type="button">
            {addLabel}
          </button>
        </FormActions>
      </div>
    )
    if (step === 'adding') return (
      <FormActions>
        <button className={secondary} onClick={onClose} type="button">{t('add.adding.cancel')}</button>
      </FormActions>
    )
    return (
      <FormActions>
        {outcome?.list ? (
          <button className={secondary} onClick={() => onOpenList(outcome.list?.id ?? '')} type="button">
            {t('add.done.openList', { list: outcome.list.name })}
          </button>
        ) : null}
        <button className={primary} onClick={onClose} type="button">{t('add.done.close')}</button>
      </FormActions>
    )
  }

  return (
    <Dialog
      description={step === 'choose' ? t('add.lead') : undefined}
      dismissDisabled={busy}
      footer={footer()}
      initialFocusRef={bodyRef}
      onClose={onClose}
      open
      size="lg"
      title={t('add.title')}
    >
      {/* Focus lands on the body, not the close cross, so the first thing a
          keyboard reads is the question and the cross does not light up. */}
      <div className="grid gap-5 pt-4 outline-none" ref={bodyRef} tabIndex={-1}>
        {step === 'choose' ? (
          <TabBar
            ariaLabel={t('add.ways.label')}
            idPrefix="add-contacts"
            items={ADD_WAYS.map((value) => ({ label: t(`add.ways.${value}`), value }))}
            onChange={(next) => { setWay(next); setError(null) }}
            value={way}
          />
        ) : null}
        {error && error !== 'add.errors.file' ? <FormError>{t(error)}</FormError> : null}
        {step === 'choose' && way === 'hand' ? (
          <div id="add-contacts-tabpanel-hand" role="tabpanel">
            {renderForm(<ListChooser lists={lists} onChange={chooseList} value={list} />, {
              id: formId, onPendingChange: setFormPending,
            })}
          </div>
        ) : null}
        {step === 'choose' && way === 'import' ? (
          <div id="add-contacts-tabpanel-import" role="tabpanel">
            <ImportSourcePanel
              choice={importChoice}
              connecting={connecting}
              connections={connections}
              fileError={fileError}
              onChange={(next) => { setImportChoice(next); if (next.file !== importChoice.file) setError(null) }}
              onConnectMailchimp={() => void connectMailchimp()}
            />
          </div>
        ) : null}
        {step === 'choose' && way === 'paste' ? (
          <div id="add-contacts-tabpanel-paste" role="tabpanel">
            <PasteTextPanel onChange={setText} value={text} />
          </div>
        ) : null}
        {step === 'reading' ? (
          <div className="grid gap-4">
            <h3 className="text-base font-semibold text-[color:var(--tx)]">
              {t(readingKey, { name: importChoice.file?.name ?? '' })}
            </h3>
            <progress aria-label={t(readingKey, { name: importChoice.file?.name ?? '' })} className="h-2 w-full"
              style={{ accentColor: 'var(--accent)' }} />
          </div>
        ) : null}
        {step === 'review' && found ? (
          <ReviewPeopleStep
            found={found}
            listChosen={listChosen}
            onChangeColumns={found.columns ? onChangeColumns : undefined}
            onOnlyExisting={setOnlyExisting}
            onSearch={setSearch}
            onTick={(id, isTicked) => setUnticked((previous) => {
              const next = new Set(previous)
              if (isTicked) next.delete(id)
              else next.add(id)
              return next
            })}
            onTickAll={tickAll}
            onlyExisting={onlyExisting}
            search={search}
            unticked={unticked}
          />
        ) : null}
        {step === 'adding' && progress ? <AddingBody progress={progress} /> : null}
        {step === 'done' && progress ? (
          <DoneBody listName={chosenListName} onSeeFailed={onSeeFailed} progress={progress} />
        ) : null}
      </div>
    </Dialog>
  )
}
