// What an agent can reach: Nessie's own tools by default, and what each
// switch in the agent's Access adds — the apps the team connected, the cloud
// browser, the computers it may work on and an email address of its own
// (/agents' "Only the access you give it", /docs/agents#access).
import { useCopy } from '../../i18n/catalog'

const switches = ['apps', 'browser', 'computers', 'email'] as const

export const AgentReach = () => {
  const { reach } = useCopy('agents')
  return (
    <figure aria-label={reach.label} className="n-av n-av-agent-reach">
      <div className="n-av-panel n-av-default">
        <p className="n-av-heading">{reach.default.title}</p>
        <p className="n-av-text">{reach.default.text}</p>
      </div>
      <div className="n-av-switches">
        <p className="n-av-heading">{reach.switches}</p>
        <ul>
          {switches.map((key) => (
            <li className="n-av-switch" key={key}>
              <span aria-hidden="true" className="n-av-toggle" />
              <span className="n-av-switch-words">
                <span className="n-av-heading">{reach[key].title}</span>
                <span className="n-av-text">{reach[key].text}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <figcaption>{reach.note}</figcaption>
    </figure>
  )
}
