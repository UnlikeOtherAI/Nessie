import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { TabBar } from '../../../primitives/TabBar'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Heading } from '../../executors/home/AddComputerConnectSteps'
import {
  ADD_WAYS, canAdd, initialUnticked, tickedPeople,
  type AddProgress, type AddStep, type AddWay, type ContactList, type FoundPeople, type FoundPerson, type ListChoice,
} from './add-contacts-model'
import { AddingBody, DoneBody } from './AddingSteps'
import { ImportSourcePanel, importChoiceReady, type ImportChoice, type ImportConnections } from './ImportSourcePanel'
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
  renderForm: (listChooser: ReactNode) => ReactNode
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
  // Deliberately NOT a `useTabParam` host (docs/navigation/overview.md §1, "Tab
  // hosts"): the way in is one answer of a dialog that is thrown away with it,
  // and a URL param would outlive the dialog and collide with the Contacts page's own.
  const [way, setWay] = useState<AddWay>(initial?.way ?? 'hand')
  const [step, setStep] = useState<AddStep>(initial?.step ?? 'choose')
  const [importChoice, setImportChoice] = useState<ImportChoice>({
    app: '', file: initial?.file ?? null, source: initial?.source ?? 'file',
  })
  const [text, setText] = useState('')
  const [found, setFound] = useState<FoundPeople | null>(initial?.found ?? null)
  const [unticked, setUnticked] = useState<Set<string>>(() => initialUnticked(initial?.found?.people ?? []))
  const [search, setSearch] = useState('')
  const [list, setList] = useState<ListChoice>(initial?.list ?? { kind: 'none' })
  const [progress, setProgress] = useState<AddProgress | null>(initial?.progress ?? initial?.outcome?.progress ?? null)
  const [outcome, setOutcome] = useState<AddOutcome | null>(initial?.outcome ?? null)
  const [connecting, setConnecting] = useState(initial?.connecting ?? false)
  const [error, setError] = useState<string | null>(initial?.error ?? null)
  const busy = step === 'reading' || step === 'adding'
  const ticked = found ? tickedPeople(found.people, unticked) : []

  const read = async (request: ReadRequest) => {
    setError(null)
    setStep('reading')
    try {
      const next = await onRead(request)
      setFound(next)
      setUnticked(initialUnticked(next.people))
      setSearch('')
      setStep('review')
    } catch {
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
  const readingKey = importChoice.source === 'file' || importChoice.source === 'linkedin' || way === 'paste'
    ? (way === 'paste' ? 'add.reading.text' : 'add.reading.file') : `add.reading.${importChoice.source}`
  const listName = outcome?.list?.name ?? (list.kind === 'existing' ? lists.find((row) => row.id === list.id)?.name ?? null : null)

  const footer = (): ReactNode => {
    if (step === 'choose' && way === 'hand') return undefined
    if (step === 'choose') return (
      <FormActions>
        <button className={secondary} onClick={onClose} type="button">{t('add.cancel')}</button>
        {way === 'import' ? (
          <button className={primary} disabled={!importChoiceReady(importChoice, connections)} onClick={readImport} type="button">
            {t('add.continue')}
          </button>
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
        <ListChooser lists={lists} onChange={setList} value={list} />
        <FormActions>
          <button className={secondary} onClick={() => setStep('choose')} type="button">{t('add.review.back')}</button>
          <button className={primary} disabled={!canAdd(ticked.length, list)} onClick={() => void add()} type="button">
            {ticked.length > 0 ? t('add.review.add', { count: ticked.length, shown: number(ticked.length) }) : t('add.review.addNone')}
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
      description={t('add.lead')}
      dismissDisabled={busy}
      footer={footer()}
      onClose={onClose}
      open
      size="lg"
      title={t('add.title')}
    >
      <div className="grid gap-5 pt-4">
        {step === 'choose' ? (
          <TabBar
            ariaLabel={t('add.ways.label')}
            idPrefix="add-contacts"
            items={ADD_WAYS.map((value) => ({ label: t(`add.ways.${value}`), value }))}
            onChange={(next) => { setWay(next); setError(null) }}
            value={way}
          />
        ) : null}
        <FormError>{error ? t(error) : undefined}</FormError>
        {step === 'choose' && way === 'hand' ? (
          <div id="add-contacts-tabpanel-hand" role="tabpanel">
            {renderForm(<ListChooser lists={lists} onChange={setList} value={list} />)}
          </div>
        ) : null}
        {step === 'choose' && way === 'import' ? (
          <div id="add-contacts-tabpanel-import" role="tabpanel">
            <ImportSourcePanel
              choice={importChoice}
              connecting={connecting}
              connections={connections}
              onChange={setImportChoice}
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
            <Heading text={t('add.reading.wait')} title={t(readingKey, { name: importChoice.file?.name ?? '' })} />
            <progress aria-label={t('add.reading.wait')} className="h-2 w-full accent-[var(--accent)]" />
          </div>
        ) : null}
        {step === 'review' && found ? (
          <ReviewPeopleStep
            found={found}
            onChangeColumns={found.columns ? onChangeColumns : undefined}
            onSearch={setSearch}
            onTick={(id, isTicked) => setUnticked((previous) => {
              const next = new Set(previous)
              if (isTicked) next.delete(id)
              else next.add(id)
              return next
            })}
            onTickAll={(all) => setUnticked(all ? new Set() : new Set(found.people.map((person) => person.id)))}
            search={search}
            unticked={unticked}
          />
        ) : null}
        {step === 'adding' && progress ? <AddingBody progress={progress} /> : null}
        {step === 'done' && progress ? <DoneBody listName={listName} onSeeFailed={onSeeFailed} progress={progress} /> : null}
      </div>
    </Dialog>
  )
}
