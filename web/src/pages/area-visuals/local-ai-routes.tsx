// The two ways an agent can use AI from a computer of yours, drawn as where
// the request travels. Both start in Nessie and reach Nessie Computer; with
// your own AI plan the program then sends it on to the provider's cloud, with
// a model you host it stops at your model server. The dashed box is your
// computer or office network, so what leaves it is plain to see.
import { useCopy } from '../../i18n/catalog'
import { Arrow } from './parts'

const Node = ({ label, outside = false }: { label: string; outside?: boolean }) => (
  <span className={outside ? 'n-av-route-node n-av-route-outside' : 'n-av-route-node'}>{label}</span>
)

export const LocalAiRoutes = () => {
  const { routes } = useCopy('localAi')
  const lanes = [
    { key: 'plan', last: <Node label={routes.plan.program} />, note: routes.plan.note, title: routes.plan.title },
    { key: 'hosted', last: <Node label={routes.hosted.server} />, note: routes.hosted.note, title: routes.hosted.title },
  ]
  return (
    <figure aria-label={routes.label} className="n-av n-av-routes">
      {lanes.map(({ key, last, note, title }) => (
        <div className={`n-av-route n-av-route-${key}`} key={key}>
          <p className="n-av-heading">{title}</p>
          <div className="n-av-route-line">
            <Node label={routes.nessie} outside />
            <Arrow />
            <span className="n-av-route-network">
              <span className="n-av-route-network-name">{routes.network}</span>
              <span className="n-av-route-network-nodes">
                <Node label={routes.computer} />
                <Arrow />
                {last}
              </span>
            </span>
            {key === 'plan' ? (
              <>
                <Arrow />
                <Node label={routes.plan.provider} outside />
              </>
            ) : null}
          </div>
          <p className="n-av-route-note">{note}</p>
        </div>
      ))}
    </figure>
  )
}
