import { Icon } from '../../../primitives/icons'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import type { ComputerDetail } from './computers-home-model'
import { lastSeen } from './ComputersTable'

/**
 * Changes: what waits for the person (copies of folders an agent edited,
 * which nothing applies until they approve), who is using the computer's apps
 * right now, and what happened recently. The first is theirs whatever their
 * standing; the rest is the computer's administrators'.
 */
type ComputerChangesTabProps = { computer: ComputerDetail; mine: boolean; now: number }

export const ComputerChangesTab = ({ computer, mine, now }: ComputerChangesTabProps) => (
  <div className="grid gap-8">
    <Section
      description="An agent edited a copy of a folder. Your real files stay as they are until you look at the edits and approve them."
      title="Waiting for your approval"
    >
      {computer.drafts.length ? (
        <RowList label="Edits waiting for approval">
          {computer.drafts.map((draft) => (
            <Row
              key={draft.id}
              subtitle={`Reviewed ${lastSeen(draft.reviewedAt, now)}`}
              title={`${draft.agent} edited ${draft.folders === 1 ? 'a folder' : `${draft.folders} folders`}`}
              trailing={<span className="inline-flex items-center gap-1 text-sm text-[color:var(--lnk)]">
                Look and approve <Icon name="chevronRight" size="sm" />
              </span>}
            />
          ))}
        </RowList>
      ) : <p className="text-sm text-[color:var(--tx3)]">Nothing is waiting for you.</p>}
    </Section>
    {mine ? (
      <Section description="Agents using this computer’s apps for someone, for one conversation, until the time shown." title="In use right now">
        {computer.inUse.length ? (
          <RowList label="In use">
            {computer.inUse.map((lease) => (
              <Row
                key={`${lease.agent}-${lease.person}`}
                subtitle={`for ${lease.person} in ${lease.conversation} · until ${lease.until}`}
                title={lease.agent}
                trailing={<button className="admin-button admin-button-secondary" type="button">End</button>}
              />
            ))}
          </RowList>
        ) : <p className="text-sm text-[color:var(--tx3)]">Nobody is using its apps right now.</p>}
      </Section>
    ) : null}
    {mine ? (
      <Section title="Recently">
        <ul className="grid gap-2">
          {computer.history.map((entry) => (
            <li className="flex gap-3 text-sm" key={entry.at + entry.text}>
              <span className="w-24 shrink-0 text-xs text-[color:var(--tx3)]">{lastSeen(entry.at, now)}</span>
              <span className="text-[color:var(--tx2)]">{entry.text}</span>
            </li>
          ))}
        </ul>
      </Section>
    ) : null}
  </div>
)
