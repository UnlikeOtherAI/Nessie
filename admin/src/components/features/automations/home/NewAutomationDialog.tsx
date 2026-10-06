import { useState, type ReactNode } from 'react'
import { Icon } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'
import { Dialog } from '../../../shared/Dialog'
import { FormActions } from '../../../shared/FormActions'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { KindMark } from './automation-parts'
import { START_KINDS, START_ORDER, type StartKind } from './automations-home-model'
import {
  emptyDraft, EXAMPLE_INSTRUCTIONS, whenSentence, type AutomationDraft, type NewAutomationOptions,
} from './new-automation-draft'
import { WHEN_TITLES, WhenFields } from './NewAutomationWhen'

export type NewStep = 1 | 2 | 3 | 4 | 5

const STEPS: ReadonlyArray<{ label: string; step: NewStep }> = [
  { label: 'What starts it', step: 1 }, { label: 'Details', step: 2 }, { label: 'Agent and channel', step: 3 },
  { label: 'Instructions', step: 4 }, { label: 'Review', step: 5 },
]

export type NewAutomationDialogProps = {
  /**
   * The name of the automation being changed. Editing walks the same steps,
   * opens on the read-back, and lets the person jump to any step from it.
   */
  editing?: string
  /** A draft already filled in: an automation being edited, or a picture of a later step. */
  initialDraft?: Partial<AutomationDraft>
  initialKind?: StartKind
  initialStep?: NewStep
  onClose: () => void
  onFinished: (turnedOn: boolean) => void
  open: boolean
  options: NewAutomationOptions
}

const StepStrip = ({ current, onJump }: { current: NewStep; onJump?: (step: NewStep) => void }) => (
  <ol aria-label="Steps" className="grid grid-cols-5 gap-1 text-xs">
    {STEPS.map(({ label, step }) => {
      const state = step < current ? 'done' : step === current ? 'current' : 'later'
      const ring = state === 'current' ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)]'
        : state === 'done' ? 'bg-[color:var(--success-soft)] text-[color:var(--success-text)]'
          : 'bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]'
      const body = (
        <>
          <span className={`flex h-7 w-7 items-center justify-center rounded-full font-semibold ${ring}`}>
            {state === 'done' ? <Icon name="check" size="sm" /> : step}
          </span>
          <span className={state === 'current' ? 'font-medium text-[color:var(--tx)]' : 'text-[color:var(--tx3)]'}>
            {label}
          </span>
        </>
      )
      return (
        <li aria-current={state === 'current' ? 'step' : undefined} key={step} className="grid">
          {onJump && state !== 'current' ? (
            <button aria-label={`Change: ${label}`} className="grid min-h-[44px] justify-items-center gap-1.5
              text-center hover:underline" onClick={() => onJump(step)} type="button">{body}</button>
          ) : <span className="grid justify-items-center gap-1.5 text-center">{body}</span>}
        </li>
      )
    })}
  </ol>
)

const Heading = ({ text, title }: { text?: string; title: string }) => (
  <div className="grid gap-1">
    <h3 className="text-base font-semibold text-[color:var(--tx)]">{title}</h3>
    {text ? <p className="text-sm text-[color:var(--tx2)]">{text}</p> : null}
  </div>
)

const SummaryRow = ({ children, label }: { children: ReactNode; label: string }) => (
  <div className="grid gap-0.5 border-b border-[color:var(--sep)] py-2.5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-3">
    <dt className="text-sm text-[color:var(--tx3)]">{label}</dt>
    <dd className="min-w-0 text-sm text-[color:var(--tx)]">{children}</dd>
  </div>
)

export const NewAutomationDialog = (props: NewAutomationDialogProps) =>
  (props.open ? <NewAutomationFlow {...props} /> : null)

/**
 * New automation as five questions a person would answer out loud: what
 * starts it, when exactly, which agent and where, what it should do, and a
 * read-back before it is turned on. Every later setting has a sensible
 * default; the full editor keeps the rest under Advanced.
 */
const NewAutomationFlow = ({
  editing, initialDraft, initialKind, initialStep, onClose, onFinished, options,
}: NewAutomationDialogProps) => {
  const [step, setStep] = useState<NewStep>(initialStep ?? (editing ? 5 : initialKind ? 2 : 1))
  const [draft, setDraft] = useState<AutomationDraft>(() => ({
    ...emptyDraft(options), ...(initialKind ? { kind: initialKind } : {}), ...initialDraft,
  }))
  const update = (patch: Partial<AutomationDraft>) => setDraft((current) => ({ ...current, ...patch }))
  const next = () => setStep((current) => (current < 5 ? (current + 1) as NewStep : current))
  const back = () => setStep((current) => (current > 1 ? (current - 1) as NewStep : current))
  const primary = 'admin-button admin-button-primary'
  const secondary = 'admin-button admin-button-secondary'
  const kind = draft.kind
  const doer = draft.doer
  const projectOnly = kind === 'ticket' || kind === 'document'
  const whoReady = doer.kind === 'agent' ? Boolean(doer.agent && doer.channel) : Boolean(doer.workflow)
  const ticketReady = kind !== 'ticket' || draft.ticket.columns.length > 0 || draft.ticket.onAssign
  const example = kind ? EXAMPLE_INSTRUCTIONS[kind] : null

  return (
    <Dialog onClose={onClose} open size="lg" title={editing ? `Change ${editing}` : 'New automation'}>
      <div className="grid gap-6">
        <StepStrip current={step} {...(editing ? { onJump: setStep } : {})} />

        {step === 1 ? (
          <div className="grid gap-4">
            <Heading text="Pick one. You can change it later." title="What should start it?" />
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="What starts it">
              {START_ORDER.map((entry) => (
                <button aria-checked={kind === entry} key={entry} onClick={() => update({ kind: entry })} role="radio"
                  type="button"
                  className={`flex min-h-[44px] items-start gap-3 rounded-xl border p-3 text-left ${kind === entry
                    ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
                    : 'border-[color:var(--sep)] hover:bg-[color:var(--overlay-weak)]'}`}>
                  <KindMark icon={START_KINDS[entry].icon} size="sm" />
                  <span className="grid gap-0.5">
                    <span className="text-sm font-medium text-[color:var(--tx)]">{START_KINDS[entry].label}</span>
                    <span className="text-xs text-[color:var(--tx3)]">{START_KINDS[entry].example}</span>
                  </span>
                </button>
              ))}
            </div>
            <FormActions>
              <button className={secondary} onClick={onClose} type="button">Cancel</button>
              <button className={primary} disabled={!kind} onClick={() => setStep(kind === 'manual' ? 3 : 2)}
                type="button">Next</button>
            </FormActions>
          </div>
        ) : null}

        {step === 2 && kind ? (
          <div className="grid gap-4">
            <Heading title={WHEN_TITLES[kind] ?? ''} />
            <WhenFields draft={draft} options={options} update={update} />
            <FormActions>
              <button className={secondary} onClick={back} type="button">Back</button>
              <button className={primary} disabled={!ticketReady} onClick={next} type="button">Next</button>
            </FormActions>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="grid gap-4">
            <Heading
              text={doer.kind === 'agent'
                ? 'The agent does the work in the channel, where everyone in it can see what it did.'
                : 'Each step runs in turn, as the workflow describes.'}
              title={doer.kind === 'agent' ? 'Which agent should do it, and where?' : 'Which workflow should it start?'}
            />
            {doer.kind === 'agent' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Agent">
                  <Select onChange={(event) => update({ doer: { ...doer, agent: event.target.value } })}
                    value={doer.agent}>
                    <option value="">Choose an agent</option>
                    {options.agents.map((agent) => (
                      <option key={agent.name} value={agent.name}>{agent.name} — {agent.role}</option>
                    ))}
                  </Select>
                </FormField>
                <FormField
                  help={projectOnly
                    ? 'Only public project channels: everyone who can see the work must be able to open it.'
                    : doer.agent ? (
                      <>
                        Channel missing? {doer.agent} is not in it yet.{' '}
                        <button className="text-[color:var(--lnk)] hover:underline" type="button">
                          Add {doer.agent} to a channel
                        </button>
                      </>
                    ) : 'Only channels the agent is in are listed.'}
                  label="Channel it works in">
                  <Select onChange={(event) => update({ doer: { ...doer, channel: event.target.value } })}
                    value={doer.channel}>
                    <option value="">Choose a channel</option>
                    {options.channels.map((channel) => <option key={channel} value={channel}>#{channel}</option>)}
                  </Select>
                </FormField>
              </div>
            ) : (
              <FormField className="max-w-sm" label="Workflow">
                <Select onChange={(event) => update({ doer: { kind: 'workflow', workflow: event.target.value } })}
                  value={doer.workflow}>
                  <option value="">Choose a workflow</option>
                  {options.workflows.map((workflow) => <option key={workflow}>{workflow}</option>)}
                </Select>
              </FormField>
            )}
            {kind === 'schedule' || kind === 'manual' || kind === 'webhook' ? (
              <button className="justify-self-start text-sm text-[color:var(--lnk)] hover:underline" type="button"
                onClick={() => update({ doer: doer.kind === 'agent' ? { kind: 'workflow', workflow: '' }
                  : { agent: '', channel: '', kind: 'agent' } })}>
                {doer.kind === 'agent' ? 'Run a workflow instead of an agent (keeps your choices so far)'
                  : 'Have an agent do it instead'}
              </button>
            ) : null}
            <FormActions>
              <button className={secondary} onClick={() => setStep(kind === 'manual' ? 1 : 2)} type="button">
                Back
              </button>
              <button className={primary} disabled={!whoReady} onClick={() => setStep(doer.kind === 'agent' ? 4 : 5)}
                type="button">Next</button>
            </FormActions>
          </div>
        ) : null}

        {step === 4 && doer.kind === 'agent' ? (
          <div className="grid gap-4">
            <Heading text={`${doer.agent} reads this every time it runs. Say what a good result looks like.`}
              title="What should it do each time?" />
            <FormField label="Instructions">
              <Textarea onChange={(event) => update({ instructions: event.target.value })} rows={5}
                placeholder="For example: summarise yesterday in #sales, most urgent first."
                value={draft.instructions} />
            </FormField>
            {example && !draft.instructions ? (
              <button className="justify-self-start text-sm text-[color:var(--lnk)] hover:underline" type="button"
                onClick={() => update({ instructions: example.text, name: draft.name || example.name })}>
                Fill in an example to start from
              </button>
            ) : null}
            {kind === 'schedule' ? (
              <label className="flex items-center justify-between gap-3 text-sm text-[color:var(--tx)]">
                <span>
                  If there is nothing new to report, edit the previous message in #{doer.channel} instead of posting
                  a new one
                </span>
                <Switch checked={draft.updatesLastMessage} label="Edit the previous message when nothing is new"
                  onChange={(updatesLastMessage) => update({ updatesLastMessage })} />
              </label>
            ) : null}
            <FormActions>
              <button className={secondary} onClick={back} type="button">Back</button>
              <button className={primary} disabled={!draft.instructions.trim()} onClick={next} type="button">
                Next
              </button>
            </FormActions>
          </div>
        ) : null}

        {step === 5 ? (
          <div className="grid gap-4">
            {editing ? (
              <Heading text="Press a step above to change it. Changes apply from its next run."
                title="Review your changes" />
            ) : (
              <Heading text="Read it back. Turn it on now, or save it turned off and come back to it."
                title="Review it, then turn it on" />
            )}
            <FormField className="max-w-sm" label="Name">
              <Input onChange={(event) => update({ name: event.target.value })} placeholder="Morning sales summary"
                value={draft.name} />
            </FormField>
            <dl className="grid border-t border-[color:var(--sep)]">
              <SummaryRow label="Starts">{whenSentence(draft)}</SummaryRow>
              <SummaryRow label="Who">
                {doer.kind === 'agent' ? `${doer.agent}, working in #${doer.channel}` : `The workflow ${doer.workflow}`}
              </SummaryRow>
              {doer.kind === 'agent' ? (
                <SummaryRow label="Does">
                  <span className="text-[color:var(--tx2)]">{draft.instructions}</span>
                </SummaryRow>
              ) : null}
              <SummaryRow label="Uses the access of">
                You. <span className="text-[color:var(--tx2)]">
                  {doer.kind === 'agent' ? doer.agent : 'The workflow’s agents'} can only open channels, files and
                  apps that both you and {doer.kind === 'agent' ? doer.agent : 'they'} are allowed to open.
                </span>
              </SummaryRow>
            </dl>
            <FormActions>
              <button className={secondary} onClick={() => setStep(doer.kind === 'agent' ? 4 : 3)} type="button">
                Back
              </button>
              {editing ? (
                <button className={primary} disabled={!draft.name.trim()} onClick={() => onFinished(true)}
                  type="button">
                  Save changes
                </button>
              ) : (
                <>
                  <button className={secondary} disabled={!draft.name.trim()} onClick={() => onFinished(false)}
                    type="button">
                    Save, turned off
                  </button>
                  <button className={primary} disabled={!draft.name.trim()} onClick={() => onFinished(true)}
                    type="button">
                    Turn it on
                  </button>
                </>
              )}
            </FormActions>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
