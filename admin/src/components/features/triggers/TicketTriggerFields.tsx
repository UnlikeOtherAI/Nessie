import { useEffect, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'

import { useProjects } from '../../../facades/projects/hooks'
import { useBoardTaskTypes } from '../../../facades/task-types/hooks'
import { useProjectBoards } from '../../../facades/boards/hooks'
import { PROVIDER_LABEL, useProjectSources } from '../../../facades/board-sources/hooks'
import { Checkbox } from '../../primitives/Checkbox'
import { Switch } from '../../primitives/Switch'
import { SwitchRow } from '../../shared/SwitchRow'
import { projectBoardColumnName, projectBoardName } from '../../../facades/boards/board-name-presentation'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'
import { TriggerFieldError, TriggerFieldSection, triggerFieldErrorAria } from './TriggerFieldParts'
import { BoardResearchFields } from './BoardResearchFields'
import {
  columnEndsWork,
  getDefaultTicketState,
  TICKET_FOLLOW_KIND_OPTIONS,
  type TicketFieldErrors,
  type TicketFormField,
  type TicketTriggerFormState,
} from './ticket-trigger-form'

/**
 * The `ticket_changed` fields of the Triggers editor
 * (docs/standards/ticket-work.md). Columns are picked, not typed; a server
 * refusal lands on the field it names. It says what never starts work — an
 * agent's, a token's or a connected board's move — because a person looking
 * at an empty chip otherwise has no way to learn why.
 */

type TicketTriggerFieldsProps = {
  errors: TicketFieldErrors
  form: TriggerFormState
  /** The project of the chosen channel: the only project whose boards this trigger may work. */
  projectId: string | null
  privateHome?: boolean
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}

const FieldError = ({ field, message }: { field: TicketFormField; message?: string }) =>
  <TriggerFieldError field={field} message={message} />

const Section = TriggerFieldSection

/** A board's In progress columns: where a board's work usually starts, so a new trigger starts there. */
export const startColumnsOf = (board: { columns: { category: string; id: string }[] } | undefined): string[] =>
  (board?.columns ?? []).filter((column) => column.category === 'in_progress').map((column) => column.id)

export function useTicketTriggerFields({ form, projectId: channelProjectId, privateHome = false, setForm }:
  Omit<TicketTriggerFieldsProps, 'errors'>) {
  const { t } = useTranslation('triggers')
  const ticket = form.ticket ?? getDefaultTicketState()
  const { data: projects = [] } = useProjects(privateHome)
  const projectId = privateHome ? ticket.projectId ?? null : channelProjectId
  const { data: boards = [] } = useProjectBoards(projectId ?? undefined)
  const board = boards.find((candidate) => candidate.id === ticket.boardId)
  const { data: types = [] } = useBoardTaskTypes(projectId, board?.id)
  const { data: sources = [] } = useProjectSources(projectId ?? undefined, board?.id)
  const mirrored = sources.map((source) => PROVIDER_LABEL[source.provider])

  const manual = ticket.admission === 'manual'
  const combined = ticket.admission === 'assignment_and_column'
  const legacy = !manual && !combined
  const patch = (next: Partial<TicketTriggerFormState>) =>
    setForm((current) => ({ ...current, ticket: { ...(current.ticket ?? getDefaultTicketState()), ...next } }))
  const toggle = <T extends string>(list: readonly T[], value: T, on: boolean): T[] =>
    on ? [...new Set([...list, value])] : list.filter((entry) => entry !== value)

  // A board from another project, or none yet: the project's default board.
  useEffect(() => {
    if (boards.length === 0 || boards.some((candidate) => candidate.id === ticket.boardId)) return
    const fallback = boards.find((candidate) => candidate.isDefault) ?? boards[0]
    if (!fallback) return
    setForm((current) => ({
      ...current,
      ticket: {
        ...(current.ticket ?? getDefaultTicketState()),
        boardId: fallback.id,
        boardResearch: null,
        typeIds: [],
        endOnColumnIds: [],
        pickupColumnIds: privateHome || manual ? [] : startColumnsOf(fallback),
      },
    }))
  }, [boards, manual, privateHome, setForm, ticket.boardId])

  useEffect(() => {
    if (!privateHome || (legacy && ticket.onAssignment && ticket.pickupColumnIds.length === 0)) return
    setForm(current => ({ ...current, ticket: { ...(current.ticket ?? getDefaultTicketState()),
      admission: undefined, onAssignment: true, pickupColumnIds: [] } }))
  }, [legacy, privateHome, setForm, ticket.onAssignment, ticket.pickupColumnIds.length])

  const columns = board?.columns ?? []

  return { t, ticket, projects, boards, types, mirrored, manual, combined, legacy, patch, toggle, columns }
}

export const TicketTriggerFields = ({
  errors, form, projectId: channelProjectId, privateHome = false, setForm,
}: TicketTriggerFieldsProps) => {
  const { t, ticket, projects, boards, types, mirrored, manual, combined, legacy, patch, toggle, columns } =
    useTicketTriggerFields({ form, projectId: channelProjectId, privateHome, setForm })
  return (
    <div className="grid gap-5 md:grid-cols-2">
      {privateHome ? (
        <div className="grid gap-1.5 md:col-span-2">
          <label className={fieldLabelClass} htmlFor="ticket-trigger-project">{t('ticket.workProject')}</label>
          <select className="admin-input" id="ticket-trigger-project" value={ticket.projectId ?? ''}
            onChange={event => patch({ projectId: event.target.value, boardId: '', boardResearch: null,
              typeIds: [], endOnColumnIds: [], pickupColumnIds: [] })}>
            <option value="">{t('ticket.chooseWorkProject')}</option>
            {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          <p className="text-xs text-[color:var(--tx3)]">{t('ticket.privateAssignmentHint')}</p>
        </div>
      ) : null}
      <div className="grid gap-1.5 md:col-span-2">
        <label className={fieldLabelClass} htmlFor="ticket-trigger-board">{t('ticket.board')}</label>
        <select
          className="admin-input"
          {...triggerFieldErrorAria('boardId', errors.boardId)}
          id="ticket-trigger-board"
          onChange={(event) => patch({
            boardId: event.target.value,
            boardResearch: null,
            typeIds: [],
            endOnColumnIds: [],
            pickupColumnIds: privateHome || manual ? []
              : startColumnsOf(boards.find((candidate) => candidate.id === event.target.value)),
          })}
          value={ticket.boardId}
        >
          {boards.length === 0 ? <option value="">{t('ticket.noBoard')}</option> : null}
          {boards.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>{projectBoardName(candidate, t)}</option>
          ))}
        </select>
        <FieldError field="boardId" message={errors.boardId} />
      </div>

      {!privateHome && !ticket.boardResearch && <div className="grid gap-1.5 md:col-span-2">
        <label htmlFor="ticket-admission" className={fieldLabelClass}>{t('ticket.facts.startsWork')}</label>
        <select id="ticket-admission" className="admin-input" value={ticket.admission ?? 'legacy'}
          {...triggerFieldErrorAria('admission', errors.admission)}
          onChange={event => {
            const admission = event.target.value as TicketTriggerFormState['admission']
            patch({ admission, typeIds: admission === 'legacy' ? ticket.typeIds
              : ticket.typeIds.filter(id => !types.some(type => type.id === id && type.role === 'epic')),
              assignOnPickup: false, onAssignment: admission !== 'manual',
              pickupColumnIds: admission === 'manual' ? [] : ticket.pickupColumnIds })
          }}>
          <option value="legacy">{t('ticket.either')}</option>
          <option value="manual">{t('ticket.manual')}</option>
          <option value="assignment_and_column">{t('ticket.both')}</option>
        </select>
      </div>}
      {errors.admission && <div className="md:col-span-2">
        <FieldError field="admission" message={errors.admission} />
      </div>}
      <FieldError field="onAssignment" message={errors.onAssignment} />
      {types.length > 0 ? (
        <Section error={errors.typeIds} errorField="typeIds" title={t('ticket.typesTitle')} hint={t(legacy ? 'ticket.typesHint' : 'ticket.noEpics')}>
          {types.filter(type => legacy || type.role !== 'epic').map((type) => (
            <Checkbox key={type.id} checked={ticket.typeIds.includes(type.id)} label={type.name}
              onChange={(on) => patch({ typeIds: toggle(ticket.typeIds, type.id, on) })} />
          ))}
          <FieldError field="typeIds" message={errors.typeIds} />
        </Section>
      ) : null}
      {legacy && <SwitchRow
        checked={ticket.onAssignment}
        label={t('ticket.onAssignment')}
        disabled={privateHome}
        onChange={(onAssignment) => patch({ onAssignment })}
      />}
      {!privateHome && !manual ? <Section
        hint={t(combined ? 'ticket.bothHint' : 'ticket.startWorkHint')}
        title={t('ticket.startWorkTitle')}
        error={errors.pickup}
        errorField="pickup"
      >
        <div className="grid gap-2 sm:grid-cols-2">
          {columns.map((column) => {
            const ends = columnEndsWork(ticket, column)
            const columnName = projectBoardColumnName(column, t)
            return (
              <Checkbox
                checked={ticket.pickupColumnIds.includes(column.id)}
                description={ends
                  ? t('ticket.endsWorkCannotStart')
                  // The category, when the name does not already say it.
                  : columnName.trim().toLocaleLowerCase()
                    === t(`ticket.categories.${column.category}`).toLocaleLowerCase()
                    ? undefined
                    : t(`ticket.categories.${column.category}`)}
                disabled={ends && !ticket.pickupColumnIds.includes(column.id)}
                key={column.id}
                label={columnName}
                onChange={(on) => patch({ pickupColumnIds: toggle(ticket.pickupColumnIds, column.id, on) })}
              />
            )
          })}
        </div>
        {legacy && !ticket.onAssignment && ticket.pickupColumnIds.length === 0 ? (
          <p className="text-xs text-[color:var(--tx3)]">{t('ticket.noStartColumn')}</p>
        ) : null}
        {legacy && <label className="flex items-center gap-2 text-sm text-[color:var(--tx2)]">
          <Switch
            checked={ticket.assignOnPickup}
            label={t('ticket.assignSwitch')}
            onChange={(next) => patch({ assignOnPickup: next })}
          />
          {t('ticket.assignDescription')}
        </label>}
        <FieldError field="pickup" message={errors.pickup} />
      </Section> : null}

      {!privateHome && legacy ? <BoardResearchFields agentId={form.agentId} boardId={ticket.boardId} columns={columns}
        value={ticket.boardResearch} onChange={boardResearch => patch({ boardResearch })}
        error={errors.boardResearch} /> : null}

      <Section error={errors.follow} errorField="follow" hint={t('ticket.wakeHint')} title={t('ticket.wakeTitle')}>
        <div className="grid gap-2 sm:grid-cols-2">
          {TICKET_FOLLOW_KIND_OPTIONS.map(({ kind }) => (
            <Checkbox
              checked={ticket.followKinds.includes(kind)}
              key={kind}
              label={t(`ticket.followKinds.${kind}`)}
              onChange={(on) => patch({ followKinds: toggle(ticket.followKinds, kind, on) })}
            />
          ))}
        </div>
        <SwitchRow
          checked={ticket.includeSourceEvents}
          description={t('ticket.sourceEventsDescription')}
          label={t('ticket.sourceEvents')}
          onChange={(next) => patch({ includeSourceEvents: next })}
        />
        {mirrored.length > 0 ? (
          <p className="text-xs text-[color:var(--tx3)]" data-testid="ticket-trigger-mirrored">
            {t('ticket.mirroredBoards', { providers: mirrored.join(', ') })}
          </p>
        ) : null}
        <FieldError field="follow" message={errors.follow} />
      </Section>

      <Section error={errors.endOn} errorField="endOn" hint={t('ticket.endWorkHint')} title={t('ticket.endWorkTitle')}>
        <div className="grid gap-2 sm:grid-cols-2">
          <Checkbox checked={ticket.endOnTodo} label={t('ticket.anyTodoColumn')} onChange={(next) => patch({ endOnTodo: next })} />
          <Checkbox checked={ticket.endOnDone} label={t('ticket.anyDoneColumn')} onChange={(next) => patch({ endOnDone: next })} />
          {columns
            .filter((column) => column.category === 'in_progress' || column.category === 'review')
            .map((column) => (
              <Checkbox
                checked={ticket.endOnColumnIds.includes(column.id)}
                disabled={ticket.pickupColumnIds.includes(column.id)}
                key={column.id}
                label={projectBoardColumnName(column, t)}
                onChange={(on) => patch({ endOnColumnIds: toggle(ticket.endOnColumnIds, column.id, on) })}
              />
            ))}
        </div>
        <FieldError field="endOn" message={errors.endOn} />
      </Section>

      <Section
        hint={t('ticket.instructions.hint')}
        title={t('ticket.instructions.title')}
      >
        <textarea
          {...triggerFieldErrorAria('instructions', errors.instructions)}
          id="ticket-instructions-general"
          aria-label={t('ticket.instructions.title')}
          className="admin-input min-h-40"
          onChange={(event) => patch({ instructions: { general: event.target.value } })}
          value={ticket.instructions.general}
        />
        <FieldError field="instructions" message={errors.instructions} />
      </Section>
    </div>
  )
}
