import type { ReactNode } from 'react'
import { AgentAvatar } from '../../components/shared/AgentAvatar'
import type { AgentRecord, UserRecord } from '../../lib/api-client'
import { HelperPortrait } from '../shell'
import { FamilyPersonPicture } from './FamilyChatPicture'

type Toggle = (id: string) => void

const Tile = ({ children, label, onToggle, selected }: {
  children: ReactNode
  label: string
  onToggle: () => void
  selected: boolean
}) => (
  <button aria-pressed={selected} className="family-chat-choice" onClick={onToggle} type="button">
    {children}
    <span>{label}</span>
  </button>
)

/**
 * The people and helpers a chat can hold, as large pictures to press: the
 * New chat dialog's and Add people's. Pressing one chooses it; pressing it
 * again lets it go.
 */
export const FamilyChoices = ({ helpers, helpersTitle, nessieName, onToggleHelper, onTogglePerson, people,
  peopleTitle, selectedHelpers, selectedPeople, token }: {
  helpers: readonly AgentRecord[]
  helpersTitle: string
  /** What the family calls each person's own assistant. */
  nessieName: string
  onToggleHelper: Toggle
  onTogglePerson: Toggle
  people: readonly UserRecord[]
  peopleTitle: string
  selectedHelpers: ReadonlySet<string>
  selectedPeople: ReadonlySet<string>
  token: string | null
}) => (
  <>
    {people.length > 0 ? (
      <section className="family-chat-choices">
        <h2>{peopleTitle}</h2>
        <div className="family-chat-choice-grid">
          {people.map((user) => (
            <Tile key={user.id} label={user.displayName ?? ''} onToggle={() => onTogglePerson(user.id)}
              selected={selectedPeople.has(user.id)}>
              <FamilyPersonPicture size={56} token={token} user={user} />
            </Tile>
          ))}
        </div>
      </section>
    ) : null}
    {helpers.length > 0 ? (
      <section className="family-chat-choices">
        <h2>{helpersTitle}</h2>
        <div className="family-chat-choice-grid">
          {helpers.map((agent) => {
            const label = agent.agentKind === 'personal_assistant' ? nessieName : agent.name
            return (
              <Tile key={agent.id} label={label} onToggle={() => onToggleHelper(agent.id)}
                selected={selectedHelpers.has(agent.id)}>
                {agent.agentKind === 'personal_assistant'
                  ? <HelperPortrait helper="nessie" label={label} size={56} />
                  : <AgentAvatar agent={{ ...agent, name: label }} size={56} token={token} />}
              </Tile>
            )
          })}
        </div>
      </section>
    ) : null}
  </>
)

/** Add or remove one id from a chosen set. */
export const toggled = (set: ReadonlySet<string>, id: string): Set<string> => {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}
