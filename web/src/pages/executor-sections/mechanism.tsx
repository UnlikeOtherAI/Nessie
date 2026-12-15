// How a computer connects, publishes what it can do and receives
// work, plus where to install it and how far each platform has been proven.
import { useCopy } from '../../i18n/catalog'
import { Code, Para, Table } from './parts'

const availabilityFormula = `available(operation, human, agent, immutableRunContext) =
  human may discover computer
  ∩ exact computer-agent-operation grant allows operation
  ∩ stable logical tool grant allows operation
  ∩ scope matches immutable run context
  ∩ computer is online, not paused by its owner, and descriptor is approved
  ∩ local policy permits operation`

export const ExecutorMechanism = () => {
  const { how, install } = useCopy('executors')
  const { dispatch, trust } = how
  return (
    <>
      <h2 id="how-it-works">{how.heading}</h2>

      <h3 id="outbound-connection">{how.outbound.heading}</h3>
      <p>{how.outbound.body}</p>
      <p>{how.outbound.https}</p>

      <h3 id="pairing">{how.pairing.heading}</h3>
      <p>{how.pairing.twoSided}</p>
      <Para text={how.pairing.machine} />
      <Para text={how.pairing.confirm} />
      <p>{how.pairing.lostKey}</p>

      <h3 id="descriptor">{how.descriptor.heading}</h3>
      <Para text={how.descriptor.claim} />
      <p>{how.descriptor.review}</p>
      <p>{how.descriptor.signature}</p>

      <h3 id="dispatch">{dispatch.heading}</h3>
      <Para text={dispatch.candidate} />
      <p>{dispatch.resolver}</p>
      <Code>{availabilityFormula}</Code>
      <Para text={dispatch.binding} />
      <p>{dispatch.queue}</p>
      <Code>leased → accepted → started → result-acknowledged</Code>
      <p>{dispatch.frames}</p>
      <Para text={dispatch.unknown} />

      <h3 id="trust-boundary">{trust.heading}</h3>
      <Table
        headers={[trust.headers.principal, trust.headers.can, trust.headers.cannot]}
        rows={trust.rows.map((row) => [row.principal, row.can, row.cannot])}
      />

      <h2 id="install">{install.heading}</h2>
      <p>{install.summary}</p>
      <Para text={install.guide} />

      <h3 id="platform-proof">{install.proven.heading}</h3>
      <p>{install.proven.body}</p>
    </>
  )
}
