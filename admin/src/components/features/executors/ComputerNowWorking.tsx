import { useTranslation } from 'react-i18next'

import { useExecutorRunSessions } from '../../../facades/executors/run-sessions'
import { Section } from '../../shared/PageBody'
import { Row, RowList } from '../../shared/RowList'

type ComputerNowWorkingProps = { executorId: string; computerName: string }

/**
 * Now working: one row per agent working on this computer, its unfinished
 * commands beneath — running, waiting for its turn, or waiting for the
 * computer's owner to allow it (contract §11.4). The computer page's Sessions
 * tab and the Dev section's computer page render this one component. Nothing
 * shows while no agent is working there.
 */
export const ComputerNowWorking = ({ executorId, computerName }: ComputerNowWorkingProps) => {
  const { t } = useTranslation('computerPage')
  const sessions = useExecutorRunSessions(executorId)
  const list = sessions.data?.sessions ?? []
  if (!list.length) return null
  return (
    <Section description={t('nowWorking.description', { name: computerName })} title={t('nowWorking.title')}>
      <RowList label={t('nowWorking.title')}>
        {list.map((session) => (
          <Row
            key={session.id}
            subtitle={session.commands.length
              ? t('nowWorking.commandCount', { count: session.commands.length })
              : t('nowWorking.idle')}
            title={session.agent.name}
          >
            {session.commands.length ? (
              <ul className="grid gap-1 text-xs text-[color:var(--tx3)]">
                {session.commands.map((command) => (
                  <li className="break-words" key={command.id}>
                    {t(`nowWorking.progress.${command.progress}`)}
                    {command.summary ? <> · <code>{command.summary}</code></> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </Row>
        ))}
      </RowList>
    </Section>
  )
}
