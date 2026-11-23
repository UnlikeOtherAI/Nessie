import { Demo, type DemoSpec } from '../demos'
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { agentMedia, RichItems } from './agent-docs'
import { AgentReach } from './area-visuals/agent-reach'
import { DocFigure, DocVideo } from './doc-media'

// /agents: what an agent does for a team and how a person stays in charge of
// it — part pitch, part tour of the real screens. Every section ends in the
// guide that shows the steps (/docs/agents, /docs/agent-conversations,
// /docs/agent-automations). The pictures are the real admin over demo data; in
// the video the Agent Designer's answer is the agent-setup fixture's scripted
// stream.

const guide = (path: string) => linkTags({ guide: path })

export const AgentsPage = () => {
  const copy = useCopy('agents')
  return (
    <>
      <p className="n-prose-fork"><Rich tags={linkTags({ communication: '/communication' })} text={copy.area} /></p>
      <p>{copy.intro}</p>

      <div className="n-prose-demo">
        <Demo index={0} spec={{ kind: 'channel', ...copy.channelDemo } as DemoSpec} />
      </div>

      <h2 id="describe">{copy.describe.title}</h2>
      <p><Rich text={copy.describe.text} /></p>
      <DocVideo
        height={720}
        label={copy.describe.figureAlt}
        poster="/media/agents/agent-designer-poster.webp"
        src="/media/agents/agent-designer.mp4"
        width={1280}
      />
      <p><Rich tags={guide('/docs/agents#create')} text={copy.describe.link} /></p>

      <h2 id="access">{copy.access.title}</h2>
      <p><Rich text={copy.access.text} /></p>
      <AgentReach />
      <DocFigure alt={copy.access.figureAlt} {...agentMedia.access} />
      <p>
        <Rich
          tags={{ ...guide('/docs/agents#access'), ...linkTags({ browsers: '/browsers' }) }}
          text={copy.access.link}
        />
      </p>

      <h2 id="where">{copy.where.title}</h2>
      <p>{copy.where.text}</p>

      <h2 id="control">{copy.control.title}</h2>
      <RichItems items={copy.control.items} />
      <DocFigure alt={copy.control.figureAlt} {...agentMedia.working} />
      <div className="n-prose-demo">
        <Demo index={1} spec={{ kind: 'approval', ...copy.approvalDemo } as DemoSpec} />
      </div>
      <p><Rich tags={guide('/docs/agent-conversations')} text={copy.control.link} /></p>

      <h2 id="automations">{copy.automations.title}</h2>
      <p>{copy.automations.text}</p>
      <p><Rich tags={guide('/docs/agent-automations')} text={copy.automations.link} /></p>

      <h2 id="specialists">{copy.team.title}</h2>
      <p>{copy.team.text}</p>
      <p>
        <Rich
          tags={{ ...guide('/docs/agents#specialists'), ...linkTags({ memories: '/docs/agents#memories' }) }}
          text={copy.team.link}
        />
      </p>

      <h2 id="start">{copy.start.title}</h2>
      <p>
        <Rich
          tags={linkTags({
            agents: '/docs/agents',
            automations: '/docs/agent-automations',
            conversations: '/docs/agent-conversations',
          })}
          text={copy.start.text}
        />
      </p>
      <p><Button href={contactUrl}>{copy.start.cta}</Button></p>
    </>
  )
}
