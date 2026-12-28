import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TASK_EVAL_LIMIT, taskEvalPercent, type EditTaskEvalsBody, type TaskEvalsRecord } from '@nessie/schemas'
import { useEditTaskEvals, useTaskEvals } from '../../../../facades/tasks/evals'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useAutosave } from '../../../../hooks/useAutosave'
import { draftKey, useDraft } from '../../../../hooks/useDraft'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { Input } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'
import { SaveStatus } from '../../../shared/SaveStatus'
import { LiveEvalDeclaration, liveEvalFor, type EvalDeclarationDraft } from './LiveEvalDeclaration'
import { evalLinksReady, type EvalLinkDraft } from './TaskEvalLinks'
import { TaskEvalRow, type EvalText } from './TaskEvalRow'
import { useTaskEvalsSiteAgent } from './useTaskEvalsSiteAgent'

type Props = { canEdit: boolean; projectId: string | null; taskId: string }

// Key the editor by ticket so pending saves and open rows never leak into the next dialog.
export const TaskEvalsSection = (props: Props) => <EvalsEditor key={props.taskId} {...props} />

/** One write, named so a later write of the same thing replaces it in the queue. */
type EvalWrite = 'add' | (() => Promise<unknown>)

/** The stored text a typed field stands for: `<evalId>:<field>`. */
const storedText = (data: TaskEvalsRecord | undefined, key: string): string | undefined => {
  const [id, field] = key.split(':') as [string, EvalText]
  return data?.evals.find((entry) => entry.id === id)?.[field]
}

/**
 * *Evals*: how this ticket is judged done (docs/standards/ticket-activity.md →
 * "Ticket evals"). Each is a tick box with a title; its description and links
 * open under it. The heading carries how many are ticked, the share the board
 * prints under the ticket's priority bars. Ticking never moves the ticket.
 * Adding is a button, because it makes something; everything else saves as it
 * changes, through one queue, and the section says how that went on one line.
 */
const EvalsEditor = ({ canEdit, projectId, taskId }: Props) => {
  const { t } = useTranslation('projects')
  const root = useRef<HTMLElement>(null)
  const query = useTaskEvals(taskId)
  const update = useEditTaskEvals()
  const data = query.data
  const edit = (change: EditTaskEvalsBody) => update.mutateAsync({ taskId, projectId, change })
  const creation = useDraft<{ title?: string }>(draftKey('task-evals', taskId), { initial: {} })
  const [declaration, setDeclaration] = useState<EvalDeclarationDraft>({ method: '' })
  const [adding, setAdding] = useState(false)
  const [refusedAdd, setRefusedAdd] = useState(false)
  const newTitle = creation.draft.title ?? ''
  const liveEval = liveEvalFor(declaration)
  const canAdd = canEdit && liveEval !== null && Boolean(newTitle.trim())
    && !!data && data.evals.length < TASK_EVAL_LIMIT
  // Retry reads the current form, including corrections made after a refusal.
  const submitNew = async () => {
    if (!canAdd) return false
    setAdding(true)
    try {
      await edit({ action: 'add', title: newTitle.trim(), liveVerification: liveEval ?? undefined })
      creation.setDraft({})
      setDeclaration({ method: '' })
      return true
    } finally {
      setAdding(false)
    }
  }
  const [typed, setTyped] = useState<Record<string, string>>({})
  // A tick shows at once and holds until the stored eval says the same.
  const [ticks, setTicks] = useState<Record<string, boolean>>({})
  const [linkDrafts, setLinkDrafts] = useState<Record<string, EvalLinkDraft[]>>({})
  const [openId, setOpenId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Each write is acknowledged as it lands, so a retry after a later failure resends only what did not.
  // A write held back (an emptied title, an address that is not one) answers false: nothing was sent,
  // and the line must not say Saved.
  const writes = useAutosave<Record<string, EvalWrite>>(async (patch, saved) => {
    let sent = false
    for (const [key, write] of Object.entries(patch)) {
      if (await (write === 'add' ? submitNew() : write()) !== false) sent = true
      saved(key)
    }
    return sent ? undefined : false
  }, (patch, cause) => {
    setRefusedAdd(patch.add === 'add')
    setTicks({})
    setError(formErrorMessage(cause, t('evals.saveError')))
  })
  const { flush, save, saveAfterRest } = writes

  useEffect(() => {
    setTyped((current) => {
      const caughtUp = Object.keys(current).filter((key) => storedText(data, key) === current[key])
      if (caughtUp.length === 0) return current
      const next = { ...current }
      for (const key of caughtUp) delete next[key]
      return next
    })
    setTicks((current) => {
      const settled = Object.keys(current).filter((id) => {
        const stored = data?.evals.find((entry) => entry.id === id)
        return !stored || stored.checked === current[id]
      })
      if (settled.length === 0) return current
      const next = { ...current }
      for (const id of settled) delete next[id]
      return next
    })
  }, [data])

  const act = (key: string, write: EvalWrite) => {
    setError(null)
    save({ [key]: write })
  }
  const check = (evalId: string, checked: boolean) => {
    setTicks((current) => ({ ...current, [evalId]: checked }))
    act(`check:${evalId}`, () => edit({ action: 'update', evalId, checked }))
  }

  useTaskEvalsSiteAgent(root, {
    canEdit, evals: data?.evals ?? [],
    check, add: (title) => act(`add:${title}`, () => edit({ action: 'add', title })),
  })

  if (query.isLoading || query.isError) return <QueryState className="py-2" query={query}
    loadingLabel={t('evals.loading')} errorLabel={t('evals.loadError')}>{() => null}</QueryState>
  if (!data) return null
  // A reader of a ticket with no evals has nothing to learn here.
  if (!canEdit && data.evals.length === 0) return null
  const busy = writes.state === 'saving'
  const submit = () => { if (canAdd && !busy) act('add', 'add') }
  const shown = data.evals.map((entry) => ({ ...entry, checked: ticks[entry.id] ?? entry.checked }))
  const progress = shown.length
    ? { total: shown.length, checked: shown.filter((entry) => entry.checked).length } : null
  const heading = progress
    ? `${t('evals.title')} · ${t('evals.progress', { checked: progress.checked, total: progress.total, percent: taskEvalPercent(progress) })}`
    : t('evals.title')

  const startEditing = (evalId: string, editing: boolean) => {
    const entry = data.evals.find((candidate) => candidate.id === evalId)
    if (editing && entry) {
      setLinkDrafts((current) => ({ ...current, [evalId]: entry.links.map((link) => ({ ...link })) }))
    }
    if (!editing) setLinkDrafts((current) => {
      const next = { ...current }; delete next[evalId]; return next
    })
    setEditingId(editing ? evalId : null)
  }

  return (
    <section aria-label={t('evals.title')} className="grid min-w-0 gap-2" data-testid="task-evals" ref={root}>
      <SectionLabel as="span" size="sm">{heading}</SectionLabel>
      {data.evals.length === 0 ? <p className="text-sm text-[color:var(--tx3)]">{t('evals.empty')}</p> : (
        <ul className="grid min-w-0 divide-y divide-[color:var(--sep)]">
          {shown.map((entry, index, list) => (
            <TaskEvalRow
              editing={editingId === entry.id}
              entry={entry}
              first={index === 0}
              key={entry.id}
              last={index === list.length - 1}
              links={linkDrafts[entry.id] ?? entry.links}
              onCheck={(checked) => check(entry.id, checked)}
              onCommit={flush}
              onEditing={(editing) => startEditing(entry.id, editing)}
              onLinks={(next, immediate) => {
                setLinkDrafts((current) => ({ ...current, [entry.id]: next }))
                const ready = evalLinksReady(next)
                const write = ready ? () => edit({ action: 'update', evalId: entry.id, links: ready })
                  : async () => false as const
                if (immediate) act(`links:${entry.id}`, write)
                else saveAfterRest({ [`links:${entry.id}`]: write })
              }}
              onMove={(direction) => {
                const ids = list.map((candidate) => candidate.id)
                ;[ids[index], ids[index + direction]] = [ids[index + direction]!, ids[index]!]
                act('order', () => edit({ action: 'reorder', evalIds: ids }))
              }}
              onRemove={() => act(`remove:${entry.id}`, () => edit({ action: 'remove', evalId: entry.id }))}
              onToggleOpen={() => {
                if (openId === entry.id) startEditing(entry.id, false)
                setOpenId(openId === entry.id ? null : entry.id)
              }}
              onType={(field, value) => {
                const key = `${entry.id}:${field}`
                setTyped((current) => ({ ...current, [key]: value }))
                // An emptied title is held: never sent, and the field says why.
                saveAfterRest({ [key]: field === 'title' && !value.trim() ? async () => false as const
                  : () => edit({ action: 'update', evalId: entry.id,
                    ...(field === 'title' ? { title: value } : { description: value }) }) })
              }}
              open={openId === entry.id}
              pending={busy}
              readOnly={!canEdit}
              text={(field) => typed[`${entry.id}:${field}`] ?? entry[field]}
            />
          ))}
        </ul>
      )}
      {canEdit ? <fieldset className="grid min-w-0 gap-2" disabled={adding}>
        {/* Enter adds an eval without submitting the surrounding ticket form. */}
        <div className="flex min-w-0 gap-2">
          <Input
            aria-label={t('evals.newEval')}
            className="min-w-0 flex-1"
            data-task-eval-new
            maxLength={500}
            onChange={(event) => creation.setDraft({ title: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              submit()
            }}
            placeholder={t('evals.newEvalPlaceholder')}
            value={newTitle}
          />
          <button className="admin-button admin-button-secondary admin-button-compact shrink-0"
            data-task-eval-add disabled={!canAdd || busy} onClick={submit} type="button">
            {t('evals.add')}
          </button>
        </div>
        <LiveEvalDeclaration draft={declaration} onChange={setDeclaration} />
      </fieldset> : null}
      {canEdit ? <SaveStatus error={error} onRetry={refusedAdd && !canAdd ? undefined : writes.retry}
        state={writes.state} /> : null}
    </section>
  )
}
