import { useEffect, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { TICKET_QUIET_WAKE_MINUTES, TICKET_TRIGGER_LIMIT_CEILINGS, TICKET_WAITING_MACHINE_HOURS } from '@nessie/schemas'

import { useProjectBoards } from '../../../facades/boards/hooks'
import { PROVIDER_LABEL, useProjectSources } from '../../../facades/board-sources/hooks'
import { Checkbox } from '../../primitives/Checkbox'
import { Switch } from '../../primitives/Switch'
import { projectBoardColumnName, projectBoardName } from '../projects/board-name-presentation'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'
import { TriggerFieldError, TriggerFieldSection } from './TriggerFieldParts'
import {
  columnEndsWork,
  getDefaultTicketState,
  TICKET_FOLLOW_KIND_OPTIONS,
  TICKET_INSTRUCTION_SECTIONS,
  ticketInstructionExample,
  type TicketFieldErrors,
  type TicketFormField,
  type TicketInstructionSection,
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
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}

const FieldError = ({ field, message }: { field: TicketFormField; message?: string }) =>
  <TriggerFieldError field={field} message={message} />

const Section = TriggerFieldSection

/** A board's In progress columns: where a board's work usually starts, so a new trigger starts there. */
const startColumnsOf = (board: { columns: { category: string; id: string }[] } | undefined): string[] =>
  (board?.columns ?? []).filter((column) => column.category === 'in_progress').map((column) => column.id)

export const TicketTriggerFields = ({ errors, form, projectId, setForm }: TicketTriggerFieldsProps) => {
  const { t } = useTranslation('triggers')
  const ticket = form.ticket ?? getDefaultTicketState()
  const { data: boards = [] } = useProjectBoards(projectId ?? undefined)
  const board = boards.find((candidate) => candidate.id === ticket.boardId)
  const { data: sources = [] } = useProjectSources(projectId ?? undefined, board?.id)
  const mirrored = sources.map((source) => PROVIDER_LABEL[source.provider])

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
        endOnColumnIds: [],
        pickupColumnIds: startColumnsOf(fallback),
      },
    }))
  }, [boards, setForm, ticket.boardId])

  const columns = board?.columns ?? []
  const setInstruction = (key: TicketInstructionSection, value: string) =>
    patch({ instructions: { ...ticket.instructions, [key]: value } })
  const [shown, folded] = [TICKET_INSTRUCTION_SECTIONS.slice(0, 3), TICKET_INSTRUCTION_SECTIONS.slice(3)]
  const instructionField = ({ key }: (typeof TICKET_INSTRUCTION_SECTIONS)[number]) => (
    <div className="grid gap-1" key={key}>
      <label className="text-sm font-medium text-[color:var(--tx2)]" htmlFor={`ticket-instructions-${key}`}>
        {t(`ticket.instructions.labels.${key}`)}
        {key === 'general' ? null : <span className="font-normal text-[color:var(--tx3)]"> {t('editor.optional')}</span>}
      </label>
      <textarea
        className="admin-input min-h-16"
        id={`ticket-instructions-${key}`}
        onChange={(event) => setInstruction(key, event.target.value)}
        placeholder={ticketInstructionExample(key) ?? t(`ticket.instructions.hints.${key}`)}
        value={ticket.instructions[key]}
      />
      <p className="text-xs text-[color:var(--tx3)]">{t(`ticket.instructions.hints.${key}`)}</p>
    </div>
  )

  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="grid gap-1.5 md:col-span-2">
        <label className={fieldLabelClass} htmlFor="ticket-trigger-board">{t('ticket.board')}</label>
        <select
          className="admin-input"
          id="ticket-trigger-board"
          onChange={(event) => patch({
            boardId: event.target.value,
            endOnColumnIds: [],
            pickupColumnIds: startColumnsOf(boards.find((candidate) => candidate.id === event.target.value)),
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

      <Section
        hint={t('ticket.startWorkHint')}
        title={t('ticket.startWorkTitle')}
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
                  : columnName.trim().toLocaleLowerCase() === t(`ticket.categories.${column.category}`).toLocaleLowerCase()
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
        {ticket.pickupColumnIds.length === 0 ? (
          <p className="text-xs text-[color:var(--tx3)]">{t('ticket.noStartColumn')}</p>
        ) : null}
        <label className="flex items-center gap-2 text-sm text-[color:var(--tx2)]">
          <Switch
            checked={ticket.assignOnPickup}
            label={t('ticket.assignSwitch')}
            onChange={(next) => patch({ assignOnPickup: next })}
          />
          {t('ticket.assignDescription')}
        </label>
        <FieldError field="pickup" message={errors.pickup} />
      </Section>

      <Section hint={t('ticket.wakeHint')} title={t('ticket.wakeTitle')}>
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
        <Checkbox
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

      <Section hint={t('ticket.endWorkHint')} title={t('ticket.endWorkTitle')}>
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

      <Section title={t('ticket.limitsTitle')}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm text-[color:var(--tx2)]" htmlFor="ticket-trigger-wakes">
            {t('ticket.wakesPerTicket')}
            <input
              className="admin-input"
              id="ticket-trigger-wakes"
              inputMode="numeric"
              max={TICKET_TRIGGER_LIMIT_CEILINGS.wakesPerTicket}
              min={1}
              onChange={(event) => patch({ wakesPerTicket: event.target.value })}
              type="number"
              value={ticket.wakesPerTicket}
            />
          </label>
          <label className="grid gap-1 text-sm text-[color:var(--tx2)]" htmlFor="ticket-trigger-starts">
            {t('ticket.startsPerDay')}
            <input
              className="admin-input"
              id="ticket-trigger-starts"
              inputMode="numeric"
              max={TICKET_TRIGGER_LIMIT_CEILINGS.startsPerDay}
              min={1}
              onChange={(event) => patch({ startsPerDay: event.target.value })}
              type="number"
              value={ticket.startsPerDay}
            />
          </label>
        </div>
        <p className="text-xs text-[color:var(--tx3)]">
          {t('ticket.limitsHelp')}
        </p>
        <FieldError field="limits" message={errors.limits} />
        <label className="grid max-w-xs gap-1 text-sm text-[color:var(--tx2)]" htmlFor="ticket-trigger-waiting-hours">
          {t('ticket.waitingMachineHours')}
          <input
            className="admin-input"
            id="ticket-trigger-waiting-hours"
            inputMode="numeric"
            max={TICKET_WAITING_MACHINE_HOURS.max}
            min={TICKET_WAITING_MACHINE_HOURS.min}
            onChange={(event) => patch({ waitingMachineHours: event.target.value })}
            type="number"
            value={ticket.waitingMachineHours}
          />
        </label>
        <p className="text-xs text-[color:var(--tx3)]">
          {t('ticket.waitingMachineHelp')}
        </p>
        <FieldError field="waitingMachineHours" message={errors.waitingMachineHours} />
      </Section>

      <Section
        hint={t('ticket.quietWakeHint')}
        title={t('ticket.quietWakeTitle')}
      >
        <label className="flex items-center gap-2 text-sm text-[color:var(--tx2)]">
          <Switch
            checked={ticket.quietWakeEnabled}
            label={t('ticket.quietWakeSwitch')}
            onChange={(next) => patch({ quietWakeEnabled: next })}
          />
          {t('ticket.quietWakeSwitch')}
        </label>
        {ticket.quietWakeEnabled ? (
          <label className="grid max-w-xs gap-1 text-sm text-[color:var(--tx2)]" htmlFor="ticket-trigger-quiet">
            {t('ticket.quietMinutes')}
            <input
              className="admin-input"
              id="ticket-trigger-quiet"
              inputMode="numeric"
              max={TICKET_QUIET_WAKE_MINUTES.max}
              min={TICKET_QUIET_WAKE_MINUTES.min}
              onChange={(event) => patch({ quietWakeMinutes: event.target.value })}
              type="number"
              value={ticket.quietWakeMinutes}
            />
          </label>
        ) : null}
        <p className="text-xs text-[color:var(--tx3)]">
          {ticket.quietWakeEnabled
            ? t('ticket.quietWakeOnHelp')
            : t('ticket.quietWakeOffHelp')}
        </p>
        <FieldError field="quietWakeMinutes" message={errors.quietWakeMinutes} />
      </Section>

      <Section
        hint={t('ticket.instructions.hint')}
        title={t('ticket.instructions.title')}
      >
        {shown.map(instructionField)}
        <details className="grid gap-3">
          <summary className="cursor-pointer select-none text-xs font-semibold text-[color:var(--tx3)] hover:text-[color:var(--tx2)]">
            {t('ticket.instructions.moreSections')}
          </summary>
          <div className="mt-2 grid gap-3">{folded.map(instructionField)}</div>
        </details>
        <div>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => patch({
              instructions: Object.fromEntries(Object.entries(ticket.instructions).map(([key, value]) => [
                key,
                value.trim() ? value : ticketInstructionExample(key as TicketInstructionSection) ?? '',
              ])) as TicketTriggerFormState['instructions'],
            })}
            type="button"
          >
            {t('ticket.instructions.fillExamples')}
          </button>
        </div>
        <FieldError field="instructions" message={errors.instructions} />
      </Section>
    </div>
  )
}
