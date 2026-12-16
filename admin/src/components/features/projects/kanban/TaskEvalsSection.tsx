import { LiveEvalDeclaration } from './LiveEvalDeclaration'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TASK_EVAL_LIMIT, taskEvalPercent, type EditTaskEvalsBody, type LiveVerificationEval, type TaskEvalsRecord } from '@nessie/schemas'
import { useEditTaskEvals, useTaskEvals } from '../../../../facades/tasks/evals'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useAutosave } from '../../../../hooks/useAutosave'
import { draftKey, useDraft } from '../../../../hooks/useDraft'
import { Notice } from '../../../primitives/Notice'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { Skeleton } from '../../../primitives/Skeleton'
import { Input } from '../../../shared/FormControls'
import { SaveStatus } from '../../../shared/SaveStatus'
import { evalLinksReady, type EvalLinkDraft } from './TaskEvalLinks'
import { TaskEvalRow, type EvalText } from './TaskEvalRow'
import { useTaskEvalsSiteAgent } from './useTaskEvalsSiteAgent'

type Props = { canEdit: boolean; projectId: string | null; taskId: string }

// Key the editor by ticket so pending saves and open rows never leak into the next dialog.
export const TaskEvalsSection = (props: Props) => <EvalsEditor key={props.taskId} {...props} />

/** One write, named so a later write of the same thing replaces it in the queue. */
type EvalWrite = () => Promise<unknown>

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
  const creation = useDraft<{ title?: string }>(draftKey('task-evals', taskId), { initial: {} })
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
      if (await write() !== false) sent = true
      saved(key)
    }
    return sent ? undefined : false
  }, (_patch, cause) => {
    setTicks({})
    setError(formErrorMessage(cause, t('evals.saveError')))
  })
  const { flush, save, saveAfterRest } = writes
  const data = query.data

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

  const edit = (change: EditTaskEvalsBody) => update.mutateAsync({ taskId, projectId, change })
  const act = (key: string, write: EvalWrite) => {
    setError(null)
    save({ [key]: write })
  }
  const newTitle = creation.draft.title ?? ''
  const [liveEval, setLiveEval] = useState<LiveVerificationEval | null | undefined>(undefined)
  const add = (title: string, liveVerification?: LiveVerificationEval) => act(`add:${title}`, async () => {
    await edit({ action: 'add', title, liveVerification })
    setLiveEval(undefined)
    creation.setDraft((draft) => draft.title?.trim() === title ? {} : draft)
  })
  const check = (evalId: string, checked: boolean) => {
    setTicks((current) => ({ ...current, [evalId]: checked }))
    act(`check:${evalId}`, () => edit({ action: 'update', evalId, checked }))
  }

  useTaskEvalsSiteAgent(root, {
    canEdit, evals: data?.evals ?? [],
    check, add: (title) => add(title),
  })

  if (query.isLoading) return <Skeleton label={t('evals.loading')} variant="list" />
  if (query.isError) return <Notice tone="danger">{t('evals.loadError')}</Notice>
  if (!data) return null
  // A reader of a ticket with no evals has nothing to learn here.
  if (!canEdit && data.evals.length === 0) return null
  const busy = writes.state === 'saving'
  const canAdd = liveEval !== null && Boolean(newTitle.trim()) && data.evals.length < TASK_EVAL_LIMIT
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
      {canEdit ? (
        // Inside the ticket's own form, so Enter is caught here rather than submitting it.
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
              if (canAdd) add(newTitle.trim(), liveEval ?? undefined)
            }}
            placeholder={t('evals.newEvalPlaceholder')}
            value={newTitle}
          />
          <button className="admin-button admin-button-secondary admin-button-compact shrink-0"
            data-task-eval-add disabled={!canAdd} onClick={() => add(newTitle.trim(), liveEval ?? undefined)} type="button">
            {t('evals.add')}
          </button>
        </div>
      ) : null}
      {canEdit ? <LiveEvalDeclaration key={data.evals.length} onChange={setLiveEval} /> : null}
      {canEdit ? <SaveStatus error={error} onRetry={writes.retry} state={writes.state} /> : null}
    </section>
  )
}
