import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { TaskExternalLinkRecord, TaskLabelRecord, TaskLabelSummary } from '@nessie/schemas'
import { FieldLabel } from '../../../primitives/FieldLabel'
import { LabelPill } from '../../../primitives/LabelPill'
import { Notice } from '../../../primitives/Notice'
import { TokenInput } from '../../../shared/TokenInput'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { PROVIDER_LABEL } from '../../../../facades/board-sources/hooks'
import {
  nextLabelColor,
  useBoardLabels,
  useCreateBoardLabel,
} from '../../../../facades/task-labels/hooks'

type TaskLabelsFieldProps = {
  /**
   * The ticket's home board — the board whose labels the field lists and
   * creates on (a label belongs to a board). Null until the project's boards
   * have loaded; the field waits, disabled, rather than guess.
   */
  boardId: string | null
  disabled?: boolean
  onChange: (labelIds: string[]) => void
  /**
   * Called as *Manage labels…* is followed. The board's settings are pushed
   * over the board, which stays mounted beneath them, and the ticket dialog is
   * portalled out of that retained layer — so the host closes it here or it
   * stays open over the page it just opened.
   */
  onLeave?: () => void
  projectId: string
  /** The ticket's source determines which external labels it can change. */
  source?: Pick<TaskExternalLinkRecord, 'sourceId' | 'provider' | 'writeMode'> | null
  /** The task's labels as the server last sent them — names for ids the list has not loaded. */
  taskLabels?: TaskLabelSummary[]
  value: string[]
}

/**
 * The ticket's labels as pills inside one growing field (ui.md §5.7).
 *
 * Every label of the ticket's board is one focus away in the list, and a name
 * that does not exist yet is one Enter away from existing on that board: the
 * *Create label "x"* row adopts an existing label on a name clash instead of
 * failing, because the person meant "this label" either way. Management —
 * rename, recolour, delete — lives in Board → Settings → Labels, which the
 * list's footer links to.
 */
export const TaskLabelsField = ({
  boardId,
  disabled = false,
  onChange,
  onLeave,
  projectId,
  source,
  taskLabels = [],
  value,
}: TaskLabelsFieldProps) => {
  const { t } = useTranslation('projects')
  // The board's list is read when the picker first opens, not when the
  // dialog opens: a ticket's own pills are named by `taskLabels`, so a dialog
  // that is only read never asks for it. A list already cached still shows.
  const [entered, setEntered] = useState(false)
  const hasUnresolvedLabel = useMemo(
    () => value.some((id) => !taskLabels.some((label) => label.id === id)),
    [taskLabels, value],
  )
  const labelsQuery = useBoardLabels(projectId, boardId, { enabled: entered || hasUnresolvedLabel })
  const createLabel = useCreateBoardLabel(projectId, boardId ?? '')
  const labels = useMemo(() => labelsQuery.data ?? [], [labelsQuery.data])

  const byId = useMemo(() => {
    const map = new Map<string, TaskLabelSummary>()
    for (const label of taskLabels) map.set(label.id, label)
    for (const label of labels) map.set(label.id, label)
    return map
  }, [labels, taskLabels])

  const lockTitle = (label?: TaskLabelSummary & Partial<Pick<TaskLabelRecord, 'source'>>) => {
    if (!source || !label?.external) return undefined
    if (label.source && label.source.sourceId !== source.sourceId) {
      // A different source's label cannot be added, even on a writable mirror.
      // An old assignment may still be removed to repair the set.
      if (value.includes(label.id)) return undefined
      return t('taskLabels.ownedBy', { provider: PROVIDER_LABEL[label.source.provider] })
    }
    if (source.writeMode === 'read_only') return t('taskLabels.ownedBy', { provider: PROVIDER_LABEL[source.provider] })
    return undefined
  }

  const tokens = value.flatMap((id) => {
    const label = byId.get(id)
    if (label) return [{ id, label: label.name, removable: !lockTitle(label) }]
    // A restored draft can outlive a label. Never submit an invisible choice
    // the person cannot remove, or infer deletion from an unfinished read.
    if (!boardId || labelsQuery.isPending) return []
    return [{ id, label: t('taskLabels.unavailable'), removable: source?.writeMode !== 'read_only' }]
  })
  const options = labels.map((label) => {
    const title = lockTitle(label)
    return { disabled: title ? true : undefined, id: label.id, label: label.name, title }
  })

  // No board yet reads as loading: the list it would show is not known. Once
  // entered, the field stays enabled while the list loads, so focus is kept.
  const waiting = !boardId
  const loading = waiting || (entered && labelsQuery.isPending)
  const unavailable = labelsQuery.isError ? t('taskLabels.loadError') : t('taskLabels.loading')
  const inputId = `task-labels-${projectId}`

  return (
    <div className="grid gap-1.5">
      <FieldLabel htmlFor={inputId}>{t('taskLabels.title')}</FieldLabel>
      <TokenInput
        ariaLabel={t('taskLabels.title')}
        createLabel={(text) => t('taskLabels.create', { name: text })}
        disabled={disabled || waiting}
        emptyMessage={labelsQuery.isSuccess ? undefined : unavailable}
        footer={boardId
          ? <Link onClick={onLeave} to={`/projects/${projectId}/boards/${boardId}/settings?tab=labels`}>{t('taskLabels.manage')}</Link>
          : undefined}
        id={inputId}
        key={boardId}
        onAdd={(id) => onChange(value.includes(id) ? value : [...value, id])}
        onCreate={labelsQuery.isSuccess ? async (text) => {
          const created = await createLabel.mutateAsync({
            adoptExisting: true,
            color: nextLabelColor(labels.length),
            name: text.trim(),
          }).catch((cause: unknown) => {
            throw new Error(formErrorMessage(cause, t('taskLabels.createError')))
          })
          // A concurrent import can win the name and be returned by adoptExisting.
          const reason = lockTitle(created)
          if (reason) throw new Error(reason)
          return { id: created.id }
        } : undefined}
        onOpen={() => setEntered(true)}
        onRemove={(id) => onChange(value.filter((entry) => entry !== id))}
        options={options}
        placeholder={loading ? t('taskLabels.loading') : t('taskLabels.add')}
        renderOption={(option) => {
          const label = byId.get(option.id)
          return label
            ? <LabelPill color={label.color} external={label.external} name={label.name} size="sm" />
            : option.label
        }}
        renderToken={(token, remove) => {
          const label = byId.get(token.id)
          return (
            <LabelPill
              color={label?.color ?? ''}
              external={label?.external}
              name={token.label}
              onRemove={remove}
              size="sm"
              title={lockTitle(label)}
            />
          )
        }}
        tokens={tokens}
      />
      {labelsQuery.isError ? (
        <Notice role="alert" size="sm" tone="danger">
          {t('taskLabels.loadError')}{' '}
          <button className="underline" onClick={() => void labelsQuery.refetch()} type="button">
            {t('taskLabels.retry')}
          </button>
        </Notice>
      ) : null}
    </div>
  )
}
