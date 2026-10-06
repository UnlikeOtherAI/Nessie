import { Icon } from '../../../primitives/icons'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import type { ComputerDetail } from './computer-page-model'
import { useComputerWords } from './computer-presentation'

type ComputerActivityTabProps = { computer: ComputerDetail; mine: boolean; now: number }

/**
 * Activity: the edits waiting for the person's approval (an agent edited a
 * copy of a folder; nothing reaches the real files until they say so), and
 * what happened recently. The first is theirs whatever their standing; the
 * history is the computer's administrators'.
 */
export const ComputerActivityTab = ({ computer, mine, now }: ComputerActivityTabProps) => {
  const words = useComputerWords()
  return <div className="grid gap-8">
    <Section
      description="An agent edited a copy of a folder. Your real files stay as they are until you review the edits and approve them."
      title="Waiting for your approval"
    >
      {computer.drafts.length ? (
        <RowList label="Edits waiting for approval">
          {computer.drafts.map((draft) => (
            <Row
              key={draft.id}
              onClick={() => undefined}
              subtitle={`Edited ${words.ago(draft.reviewedAt, now)}`}
              title={`${draft.agent} edited ${draft.folders === 1 ? 'a folder' : `${draft.folders} folders`}`}
              trailing={<span className="inline-flex items-center gap-1 text-sm text-[color:var(--lnk)]">
                Review edits <Icon name="chevronRight" size="sm" />
              </span>}
            />
          ))}
        </RowList>
      ) : <p className="text-sm text-[color:var(--tx3)]">Nothing is waiting for you.</p>}
    </Section>
    {mine ? (
      <Section title="Recently">
        <ul className="grid gap-2">
          {computer.history.map((entry) => (
            <li className="flex gap-3 text-sm" key={entry.at + entry.text}>
              <span className="w-24 shrink-0 text-xs text-[color:var(--tx3)]">{words.ago(entry.at, now)}</span>
              <span className="text-[color:var(--tx2)]">{entry.text}</span>
            </li>
          ))}
        </ul>
      </Section>
    ) : null}
  </div>
}
