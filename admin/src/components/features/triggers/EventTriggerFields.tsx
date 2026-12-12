import { useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { internalEvents } from '@nessie/schemas'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'
import {
  chosenInternalEvent,
  getDefaultInternalEventState,
  type InternalEventFormState,
} from './internal-event-form'
import { internalEventFormFor } from './internal-event-forms'
import { internalEventDescription, internalEventLabel } from './internal-event-presentation'
import { EmailTriggerFields } from './EmailTriggerFields'
import { getDefaultEmailTriggerState } from './email-trigger-form'
import { TriggerFieldError, triggerFieldErrorAria } from './TriggerFieldParts'
import type { TriggerFieldErrors } from './trigger-refusals'

type EventTriggerFieldsProps = {
  /** The agent the trigger wakes, for a catalogue event's own form. */
  agentId: string
  /** Its name, as the email arm says what it does. */
  agentName: string
  /**
   * Whether the catalogue is offered: an ordinary agent's trigger. A workflow
   * has no thread of its own to wake in, and the Personal Assistant's triggers
   * act for its person, so both keep the open form.
   */
  catalogue: boolean
  emailOffered: boolean
  emailOnly?: boolean
  personalAssistant: boolean
  /** An edit: the event it listens to is fixed, and so is the choice of form. */
  eventLocked: boolean
  errors: TriggerFieldErrors
  form: TriggerFormState
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}

/**
 * What happens, in words first (docs/standards/internal-events.md → "The
 * admin"): the catalogue's events by label, each with what it does and its
 * own form (`internal-event-forms/`), and last "Another event (advanced)" —
 * the open names and filter, the technical part, under Advanced.
 */
export const EventTriggerFields = ({
  agentId,
  agentName,
  catalogue,
  emailOffered,
  emailOnly = false,
  personalAssistant,
  errors,
  eventLocked,
  form,
  setForm,
}: EventTriggerFieldsProps) => {
  const { t } = useTranslation('triggers')
  const state = form.internalEvent ?? getDefaultInternalEventState()
  const email = emailOffered && Boolean(form.email)
  const chosen = catalogue && !email ? chosenInternalEvent(state) : null
  const entries = catalogue && !emailOnly && !eventLocked ? internalEvents() : []
  const setState = (next: InternalEventFormState) => setForm((current) => ({ ...current, internalEvent: next }))
  const EventForm = chosen ? internalEventFormFor(chosen.name) : null
  return (
    <section className="grid gap-3 rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-4">
      {!emailOnly && !eventLocked && (entries.length > 0 || emailOffered) ? (
        <div className="grid gap-1.5">
          <label className={fieldLabelClass} htmlFor="trigger-internal-event">{t('fields.internalEvent')}</label>
          <select
            className="admin-input"
            {...triggerFieldErrorAria('event', errors.event)}
            id="trigger-internal-event"
            onChange={nextEvent => setForm(current => ({ ...current,
              email: nextEvent.target.value === 'email_received' ? getDefaultEmailTriggerState() : undefined,
              internalEvent: { event: nextEvent.target.value === 'email_received' ? 'open' : nextEvent.target.value, values: {} },
            }))}
            value={email ? 'email_received' : chosen?.name ?? 'open'}
          >
            {emailOffered ? <option value="email_received">{t('emailReceived.label')}</option> : null}
            {entries.map((entry) => (
              <option key={entry.name} value={entry.name}>{internalEventLabel(entry)}</option>
            ))}
            <option value="open">{t('fields.internalEventOpen')}</option>
          </select>
          <TriggerFieldError field="event" message={errors.event} />
        </div>
      ) : chosen ? (
        <div className="grid gap-1.5">
          <div className={fieldLabelClass}>{t('fields.internalEvent')}</div>
          <div className="admin-input cursor-default opacity-70">{internalEventLabel(chosen)}</div>
        </div>
      ) : null}
      {email ? <EmailTriggerFields agentId={agentId} agentName={agentName} personalAssistant={personalAssistant}
        locked={eventLocked} form={form} setForm={setForm} /> : chosen ? (
        <>
          <p className="text-sm text-[color:var(--tx2)]" data-testid="internal-event-description">
            {internalEventDescription(chosen)}
          </p>
          {EventForm ? (
            <EventForm
              agentId={agentId}
              errors={errors}
              onChange={(values) => setState({ event: chosen.name, values })}
              values={state.values}
            />
          ) : (
            <p className="text-xs text-[color:var(--tx3)]">{t('fields.internalEventNoForm')}</p>
          )}
        </>
      ) : (
        <OpenEventFields form={form} setForm={setForm} />
      )}
    </section>
  )
}

/**
 * An open event: the names and the filter under Advanced. The fold opens on
 * its own while no event is named — a new trigger needs one, and a closed fold
 * would hide the one field standing between the person and a save.
 */
const OpenEventFields = ({
  form,
  setForm,
}: Pick<EventTriggerFieldsProps, 'form' | 'setForm'>) => {
  const { t } = useTranslation('triggers')
  const [initiallyOpen] = useState(() => form.eventNames.trim().length === 0)
  return (
    <>
      <p className="text-sm text-[color:var(--tx2)]">
        {t('fields.eventIntro')}
      </p>
      {form.targetKind === 'agent' ? (
        <div className="grid gap-1.5">
          <label className={fieldLabelClass} htmlFor="trigger-event-instructions">{t('fields.instructions')}</label>
          <textarea
            className="admin-input min-h-24"
            id="trigger-event-instructions"
            onChange={(event) => setForm((current) => ({ ...current, prompt: event.target.value }))}
            value={form.prompt ?? ''}
          />
          <span className="text-xs text-[color:var(--tx3)]">{t('fields.instructionsHelp')}</span>
        </div>
      ) : null}
      <details data-testid="trigger-event-advanced" open={initiallyOpen}>
        <summary className="cursor-pointer text-xs text-[color:var(--tx3)]">{t('fields.advanced')}</summary>
        <div className="mt-3 grid gap-4">
          <div className="grid gap-1.5">
            <label className={fieldLabelClass} htmlFor="trigger-event-names">
              {t('fields.eventNames')}
            </label>
            <textarea
              className="admin-input admin-input-compact admin-input-mono min-h-24"
              id="trigger-event-names"
              onChange={(nextEvent) =>
                setForm((current) => ({
                  ...current,
                  eventNames: nextEvent.target.value,
                }))
              }
              placeholder={'task.state_changed\nworkflow.completed'}
              value={form.eventNames}
            />
            <span className="text-xs text-[color:var(--tx3)]">{t('fields.onePerLine')}</span>
          </div>

          <div className="grid gap-1.5">
            <label className={fieldLabelClass} htmlFor="trigger-event-filter">
              {t('fields.eventFilterJson')}
            </label>
            <textarea
              className="admin-input admin-input-compact admin-input-mono min-h-28"
              id="trigger-event-filter"
              onChange={(nextEvent) =>
                setForm((current) => ({
                  ...current,
                  eventFilter: nextEvent.target.value,
                }))
              }
              placeholder={'{\n  "status": "failed"\n}'}
              value={form.eventFilter}
            />
            <span className="text-xs text-[color:var(--tx3)]">{t('fields.eventFilterHelp')}</span>
          </div>
        </div>
      </details>
    </>
  )
}
