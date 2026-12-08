import { useTranslation } from 'react-i18next'
import { Switch } from '../../../primitives/Switch'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import type { ComputerDetail, ComputerPageActions } from './computer-page-model'

type ComputerAgentsTabProps = { actions: ComputerPageActions; computer: ComputerDetail; pending: boolean }

/** Which agents may use this computer: one switch per agent, saved the moment it moves. */
export const ComputerAgentsTab = ({ actions, computer, pending }: ComputerAgentsTabProps) => {
  const { t } = useTranslation('computerPage')
  const choices = computer.agentChoices
  return (
    <Section
      description={choices
        ? `${t('agents.description', { name: computer.name })} ${t('agents.pausesWorkHint', { name: computer.name })}`
        : t('agents.adminsOnly', { name: computer.name })}
      title={t('agents.title')}
    >
      {choices && choices.length ? (
        <RowList label={t('agents.list')}>
          {choices.map((choice) => (
            <Row
              key={choice.id}
              subtitle={choice.role ?? undefined}
              title={choice.name}
              trailing={(
                <span className="flex flex-wrap items-center justify-end gap-x-5 gap-y-2">
                  {choice.allowed ? (
                    <span className="flex items-center gap-2 text-sm text-[color:var(--tx2)]">
                      <span aria-hidden="true">{t('agents.pausesWork')}</span>
                      <Switch checked={choice.pausesWork} disabled={pending}
                        label={t('agents.allowPausesWork', { agent: choice.name, name: computer.name })}
                        onChange={(pausesWork) => actions.onSetAgentPausesWork(choice.id, pausesWork)} />
                    </span>
                  ) : null}
                  <Switch checked={choice.allowed} disabled={pending}
                    label={t('agents.allow', { agent: choice.name, name: computer.name })}
                    onChange={(allowed) => actions.onSetAgent(choice.id, allowed)} />
                </span>
              )}
            />
          ))}
        </RowList>
      ) : choices ? <p className="text-sm text-[color:var(--tx3)]">{t('agents.none')}</p> : null}
    </Section>
  )
}
