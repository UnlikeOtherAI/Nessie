import { useState } from 'react'
import { Switch } from '../../../primitives/Switch'
import { Section } from '../../../shared/PageBody'
import type { ComputerDetail } from './computers-home-model'

type ComputerSharingTabProps = { computer: ComputerDetail; mine: boolean; people: string[]; teamName: string }

/**
 * Who can use it: the whole team with one switch, named people with Can use or
 * Admin, projects. Sharing with the team or a project also lets the team's
 * administrators manage the computer, and the page says so.
 */
export const ComputerSharingTab = ({ computer, mine, people, teamName }: ComputerSharingTabProps) => {
  const [everyone, setEveryone] = useState(computer.sharing.everyoneInTeam)
  const [shared, setShared] = useState(computer.sharing.people)
  const [projects, setProjects] = useState(computer.sharing.projects)
  const [person, setPerson] = useState('')
  const [role, setRole] = useState<'admin' | 'use'>('use')
  return (
    <div className="grid gap-8">
      <Section
        description="They can start any agent allowed on the Agents tab, for their own work. Letting the whole team or a project use it also lets the team’s administrators manage it."
        title="Who can use it"
      >
        <div className="grid gap-4">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[color:var(--sep)] px-4 py-3">
            <span className="grid gap-0.5">
              <span className="text-sm font-medium text-[color:var(--tx)]">Everyone in {teamName}</span>
              <span className="text-xs text-[color:var(--tx3)]">Everyone who is in the team now or joins later.</span>
            </span>
            <Switch checked={everyone} disabled={!mine} label={`Everyone in ${teamName} can use ${computer.name}`} onChange={setEveryone} />
          </div>
          <ul className="divide-y divide-[color:var(--sep)]">
            <li className="flex items-center gap-3 py-3">
              <span className="min-w-0 flex-1 text-sm text-[color:var(--tx)]">{computer.sharing.owner}</span>
              <span className="text-xs text-[color:var(--tx3)]">Owner</span>
            </li>
            {shared.map((entry) => (
              <li className="flex items-center gap-3 py-3" key={entry.name}>
                <span className="min-w-0 flex-1 truncate text-sm text-[color:var(--tx)]">{entry.name}</span>
                <span className="w-28 shrink-0">
                  <select aria-label={`Access for ${entry.name}`} className="admin-input" disabled={!mine}
                    onChange={(event) => setShared(shared.map((other) => other.name === entry.name
                      ? { ...other, role: event.target.value as 'admin' | 'use' } : other))}
                    value={entry.role}>
                    <option value="use">Can use</option>
                    <option value="admin">Admin</option>
                  </select>
                </span>
                {mine ? (
                  <button className="admin-button admin-button-secondary" onClick={() => setShared(shared.filter((other) => other !== entry))}
                    type="button">Remove</button>
                ) : null}
              </li>
            ))}
          </ul>
          {mine ? (
            <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
              event.preventDefault()
              if (person) setShared([...shared, { name: person, role }])
              setPerson('')
            }}>
              <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium text-[color:var(--tx2)]">Person
                <select className="admin-input" onChange={(event) => setPerson(event.target.value)} value={person}>
                  <option value="">Choose a person</option>
                  {people.filter((name) => !shared.some((entry) => entry.name === name)).map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">Access
                <select className="admin-input" onChange={(event) => setRole(event.target.value as 'admin' | 'use')} value={role}>
                  <option value="use">Can use</option>
                  <option value="admin">Admin</option>
                </select>
              </label>
              <button className="admin-button admin-button-primary" disabled={!person} type="submit">Add person</button>
            </form>
          ) : null}
        </div>
      </Section>
      <Section description="Members of these projects can use it for that project’s work." title="Projects">
        {projects.length ? (
          <ul className="divide-y divide-[color:var(--sep)]">
            {projects.map((name) => (
              <li className="flex items-center gap-3 py-3" key={name}>
                <span className="min-w-0 flex-1 text-sm text-[color:var(--tx)]">{name}</span>
                <span className="text-xs text-[color:var(--tx3)]">Can use</span>
                {mine ? (
                  <button className="admin-button admin-button-secondary" onClick={() => setProjects(projects.filter((other) => other !== name))}
                    type="button">Remove</button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-[color:var(--tx3)]">No project yet.</p>}
        {mine ? <button className="admin-button admin-button-secondary justify-self-start" type="button">Add a project</button> : null}
      </Section>
    </div>
  )
}
