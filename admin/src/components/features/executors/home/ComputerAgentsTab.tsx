import { useState } from 'react'
import { Switch } from '../../../primitives/Switch'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import type { ComputerDetail } from './computers-home-model'

/** Which agents may use this computer: one switch per agent, saved the moment it moves. */
export const ComputerAgentsTab = ({ computer, mine }: { computer: ComputerDetail; mine: boolean }) => {
  const [choices, setChoices] = useState(computer.agentChoices)
  const toggle = (name: string, allowed: boolean) =>
    setChoices(choices.map((choice) => (choice.name === name ? { ...choice, allowed } : choice)))
  return (
    <Section
      description={mine
        ? `An agent you switch on can use ${computer.name} within what Nessie Computer allows there. Changes save at once.`
        : `Only ${computer.name}’s administrators can change this.`}
      title="Agents that may use it"
    >
      <RowList label="Agents">
        {choices.map((choice) => (
          <Row
            key={choice.name}
            subtitle={choice.role}
            title={choice.name}
            trailing={<Switch checked={choice.allowed} disabled={!mine} label={`Let ${choice.name} use ${computer.name}`}
              onChange={(allowed) => toggle(choice.name, allowed)} />}
          />
        ))}
      </RowList>
    </Section>
  )
}
