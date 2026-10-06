import type { ReactNode } from 'react'
import { TabBar } from '../../../primitives/TabBar'
import { Switch } from '../../../primitives/Switch'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import type { AutomationDraft, NewAutomationOptions, Repeat } from './new-automation-draft'

type WhenProps = {
  draft: AutomationDraft
  options: NewAutomationOptions
  update: (patch: Partial<AutomationDraft>) => void
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const Note = ({ children }: { children: ReactNode }) => (
  <p className="text-xs text-[color:var(--tx3)]">{children}</p>
)

const ScheduleFields = ({ draft, options, update }: WhenProps) => {
  const schedule = draft.schedule
  const set = (patch: Partial<AutomationDraft['schedule']>) => update({ schedule: { ...schedule, ...patch } })
  return (
    <div className="grid gap-4">
      <TabBar
        ariaLabel="How often"
        items={[
          { label: 'Every day', value: 'daily' as Repeat },
          { label: 'Weekdays', value: 'weekdays' as Repeat },
          { label: 'Once a week', value: 'weekly' as Repeat },
          { label: 'Every few hours', value: 'every' as Repeat },
          { label: 'Just once', value: 'once' as Repeat },
        ]}
        onChange={(repeat) => set({ repeat })}
        role="radiogroup"
        touchTarget
        value={schedule.repeat}
      />
      <div className="flex flex-wrap items-end gap-3">
        {schedule.repeat === 'weekly' ? (
          <FormField className="w-40" label="On">
            <Select onChange={(event) => set({ day: event.target.value })} value={schedule.day}>
              {DAYS.map((day) => <option key={day}>{day}</option>)}
            </Select>
          </FormField>
        ) : null}
        {schedule.repeat === 'once' ? (
          <FormField className="w-44" label="On">
            <Input onChange={(event) => set({ date: event.target.value })} type="date" value={schedule.date} />
          </FormField>
        ) : null}
        {schedule.repeat === 'every' ? (
          <>
            <FormField className="w-24" label="Every">
              <Input min={1} onChange={(event) => set({ everyN: Number(event.target.value) || 1 })} type="number"
                value={schedule.everyN} />
            </FormField>
            <FormField className="w-32" label="Unit">
              <Select onChange={(event) => set({ everyUnit: event.target.value as 'hours' | 'minutes' })}
                value={schedule.everyUnit}>
                <option value="minutes">minutes</option>
                <option value="hours">hours</option>
              </Select>
            </FormField>
          </>
        ) : (
          <FormField className="w-32" label="At">
            <Input onChange={(event) => set({ time: event.target.value })} type="time" value={schedule.time} />
          </FormField>
        )}
      </div>
      <Note>Times are in {options.timeZone}, the team’s time zone.</Note>
      <details className="grid gap-2">
        <summary className="cursor-pointer text-sm text-[color:var(--lnk)] hover:underline">
          Something else, such as the first Monday of the month?
        </summary>
        <FormField className="mt-2 max-w-sm" help="Five parts: minute, hour, day of the month, month, day of the week."
          label="Custom timing (cron)">
          <Input mono placeholder="0 9 1-7 * 1" />
        </FormField>
      </details>
    </div>
  )
}

const TicketFields = ({ draft, options, update }: WhenProps) => {
  const board = options.boards.find((entry) => entry.name === draft.ticket.board) ?? options.boards[0]
  const set = (patch: Partial<AutomationDraft['ticket']>) => update({ ticket: { ...draft.ticket, ...patch } })
  const startable = (board?.columns ?? []).filter((column) => column !== 'Done')
  return (
    <div className="grid gap-4">
      <FormField className="max-w-sm" label="Board">
        <Select onChange={(event) => set({ board: event.target.value, columns: [] })} value={draft.ticket.board}>
          {options.boards.map((entry) => <option key={entry.name}>{entry.name}</option>)}
        </Select>
      </FormField>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium text-[color:var(--tx)]">
          Start work when a ticket is moved into
        </legend>
        {startable.map((column) => (
          <label className="flex min-h-[32px] items-center gap-2 text-sm text-[color:var(--tx2)]" key={column}>
            <input checked={draft.ticket.columns.includes(column)} type="checkbox"
              onChange={(event) => set({ columns: event.target.checked
                ? [...draft.ticket.columns, column] : draft.ticket.columns.filter((entry) => entry !== column) })} />
            {column}
          </label>
        ))}
        <Note>Done is not listed: moving a ticket to Done finishes the work.</Note>
      </fieldset>
      <label className="flex items-center justify-between gap-3 text-sm text-[color:var(--tx)]">
        <span>Also start when a ticket is assigned to the agent you pick in the next step</span>
        <Switch checked={draft.ticket.onAssign} onChange={(onAssign) => set({ onAssign })}
          label="Also start when a ticket is assigned to the agent you pick in the next step" />
      </label>
      {draft.ticket.columns.length === 0 && !draft.ticket.onAssign ? (
        <p className="text-sm text-[color:var(--warning-text)]">
          Tick at least one column, or turn on the switch above.
        </p>
      ) : null}
      <Note>Only moves made by people count. If an agent or another app moves a ticket, nothing starts.</Note>
    </div>
  )
}

const DocumentFields = ({ draft, options, update }: WhenProps) => {
  const space = options.spaces.find((entry) => entry.name === draft.document.space) ?? options.spaces[0]
  const set = (patch: Partial<AutomationDraft['document']>) => update({ document: { ...draft.document, ...patch } })
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-3">
        <FormField className="w-64" label="Documents of">
          <Select onChange={(event) => set({ folder: '', space: event.target.value })} value={draft.document.space}>
            {options.spaces.map((entry) => <option key={entry.name}>{entry.name}</option>)}
          </Select>
        </FormField>
        <FormField className="w-56" label="Folder">
          <Select onChange={(event) => set({ folder: event.target.value })} value={draft.document.folder}>
            <option value="">All of them</option>
            {(space?.folders ?? []).map((folder) => <option key={folder}>{folder}</option>)}
          </Select>
        </FormField>
      </div>
      <TabBar
        ariaLabel="Start it on"
        items={[
          { label: 'Every save', value: 'save' as const }, { label: 'Only when published', value: 'publish' as const },
        ]}
        onChange={(on) => set({ on })}
        role="radiogroup"
        touchTarget
        value={draft.document.on}
      />
      <Note>Several saves within a few minutes count as one. The agent’s own edits never start it.</Note>
    </div>
  )
}

const CommentFields = ({ draft, options, update }: WhenProps) => {
  const set = (patch: Partial<AutomationDraft['comment']>) => update({ comment: { ...draft.comment, ...patch } })
  return (
    <div className="grid gap-4">
      <FormField className="max-w-sm" label="Facebook Page or Instagram account">
        <Select onChange={(event) => set({ account: event.target.value })} value={draft.comment.account}>
          {options.accounts.map((account) => <option key={account}>{account}</option>)}
        </Select>
      </FormField>
      <TabBar
        ariaLabel="Replies"
        items={[{ label: 'Suggest replies for me to approve', value: 'suggest' as const },
          { label: 'Reply by itself', value: 'reply' as const }]}
        onChange={(mode) => set({ mode })}
        role="radiogroup"
        touchTarget
        value={draft.comment.mode}
      />
      <Note>Everyone who can see a post sees its replies.</Note>
    </div>
  )
}

/** Step 2: the one question its kind asks. The full editor holds the rarer settings under Advanced. */
export const WhenFields = (props: WhenProps) => {
  switch (props.draft.kind) {
    case 'schedule': return <ScheduleFields {...props} />
    case 'ticket': return <TicketFields {...props} />
    case 'document': return <DocumentFields {...props} />
    case 'comment': return <CommentFields {...props} />
    case 'webhook': return (
      <p className="text-sm text-[color:var(--tx2)]">
        Nothing to choose here. When you save, Nessie gives you a web address and a secret key to paste into the other
        app. Whatever it sends there starts the agent.
      </p>
    )
    default: return (
      <p className="text-sm text-[color:var(--tx2)]">
        Nothing to choose here. It runs only when someone presses Run now on its page.
      </p>
    )
  }
}

/** The question step 2 asks, as its heading. */
export const WHEN_TITLES: Record<string, string> = {
  comment: 'Which account’s posts?',
  document: 'Which documents should it watch?',
  manual: 'Started by hand',
  schedule: 'When should it run?',
  ticket: 'Which board, and which columns start work?',
  webhook: 'Another app starts it',
}
