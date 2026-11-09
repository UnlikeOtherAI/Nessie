// Running an executor day to day: health, logs, upgrades, removal and common failures.
import { useCopy } from '../../i18n/catalog'
import { Code, Para, Table } from './parts'

export const ExecutorOperating = () => {
  const { operating } = useCopy('executors')
  const { failures, health, logs, removing, upgrading } = operating
  return (
    <>
      <h2 id="running">{operating.heading}</h2>

      <h3 id="health">{health.heading}</h3>
      <p>{health.liveness}</p>
      <p>{health.noEndpoint}</p>
      <Code>{`nessie-executor status                # every paired executor, plus linger state
nessie-executor status <executorId>
systemctl --user status nessie-executor@<executorId>`}</Code>
      <Para text={health.where} />

      <h3 id="logs">{logs.heading}</h3>
      <Table
        headers={[logs.headers.platform, logs.headers.where]}
        rows={[
          ['Linux', logs.linux],
          ['Windows', logs.windows],
        ]}
      />
      <p>{logs.refusals}</p>
      <Para text={logs.mac} />

      <h3 id="upgrading">{upgrading.heading}</h3>
      <Para text={upgrading.body} />

      <h3 id="removing">{removing.heading}</h3>
      <Para text={removing.stopping} />
      <p>{removing.linux}</p>
      <Code>{`nessie-executor disable <executorId>   # stops and disables the service
sudo apt remove nessie-executor
loginctl disable-linger                # only if your user manager should stop running at boot too`}</Code>
      <Para text={removing.windows} />
      <Para text={removing.forget} />

      <h3 id="common-failures">{failures.heading}</h3>
      <Table
        headers={[failures.headers.symptom, failures.headers.meaning]}
        rows={failures.rows.map((row) => [row.symptom, row.meaning])}
      />
    </>
  )
}
