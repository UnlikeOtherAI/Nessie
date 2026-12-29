// /docs/connect: adding Nessie to ChatGPT, Claude and other MCP clients. The
// title, the lede, the route and every link to it come from `registry.ts`;
// this file is the structure, and the words live in the `connect` catalog. It
// is also the documentation link the MCP server's own discovery documents and
// directory listings point at, so it is written for the person who has just
// been sent here by one of them.
// The short address people are given; nessie.works proxies it to the API,
// which describes it as itself (NESSIE_MCP_ALIAS_ORIGINS). The API address is
// the same server, and the one the discovery documents and listings name.
import type { ReactNode } from 'react'

import { fill, useCopy } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { Rich } from '../i18n/rich'
import { GuideSection } from './guide-section'

export const MCP_ENDPOINT = 'https://nessie.works/mcp'
const API_ENDPOINT = 'https://api.nessie.works/mcp'
const CHATGPT_ENDPOINT = `${API_ENDPOINT}/chatgpt`

const external = (href: string) => (children: ReactNode) => <a href={href}>{children}</a>

const mcpLink = (children: ReactNode) => <LocalLink to="/docs/mcp">{children}</LocalLink>

const canTags = {
  sections: (children: ReactNode) => <LocalLink to="/docs/mcp#tool-sections">{children}</LocalLink>,
}

export const ConnectPage = () => {
  const copy = useCopy('connect')
  const endpoint = { endpoint: MCP_ENDPOINT }
  return (
    <>
      <h2 id="chatgpt">ChatGPT</h2>
      <p>{copy.chatgpt.scope}</p>
      <p>{copy.chatgpt.dev}</p>
      <p>
        <Rich
          tags={{ address: (children) => <a href="#server-address">{children}</a> }}
          text={copy.chatgpt.limits}
        />
      </p>
      <ol>
        {copy.chatgpt.steps.map((step) => (
          <li key={step}>
            <Rich
              tags={{ plugins: external('https://chatgpt.com/plugins') }}
              text={fill(step, { endpoint: CHATGPT_ENDPOINT })}
            />
          </li>
        ))}
      </ol>
      <p>
        <Rich
          tags={{ openai: external('https://developers.openai.com/api/docs/guides/custom-mcp-server') }}
          text={copy.chatgpt.plans}
        />
      </p>

      <h2 id="server-address">{copy.address.heading}</h2>
      <p>{copy.address.intro}</p>
      <pre><code>{MCP_ENDPOINT}</code></pre>
      <p>{copy.address.summary}</p>
      <p><Rich text={fill(copy.address.apiAddress, { apiEndpoint: API_ENDPOINT })} /></p>

      <h2 id="claude">Claude</h2>
      <p>{copy.claude.intro}</p>
      <ol>
        {copy.claude.steps.map((step) => (
          <li key={step}><Rich text={fill(step, endpoint)} /></li>
        ))}
      </ol>
      <p>
        <Rich
          tags={{ anthropic: external('https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp') }}
          text={copy.claude.teamPlans}
        />
      </p>

      <h2 id="claude-code">Claude Code</h2>
      <pre><code>{`claude mcp add --transport http nessie ${MCP_ENDPOINT}`}</code></pre>
      <p><Rich text={copy.claudeCode.afterAdd} /></p>

      <h2 id="codex">Codex</h2>
      <pre><code>{`codex mcp add nessie --url ${MCP_ENDPOINT}
codex mcp login nessie`}</code></pre>

      <h2 id="other-mcp-clients">{copy.other.heading}</h2>
      <p><Rich tags={{ mcp: mcpLink }} text={copy.other.body} /></p>

      <h2 id="choose-permissions">{copy.decide.heading}</h2>
      <p><Rich text={copy.decide.intro} /></p>
      <ul>
        {copy.decide.items.map((item) => (
          <li key={item}><Rich text={item} /></li>
        ))}
      </ul>
      <p>{copy.decide.lifetime}</p>

      <h2 id="what-it-can-do">{copy.can.heading}</h2>
      <ul>
        {copy.can.items.map((item) => (
          <li key={item}><Rich text={item} /></li>
        ))}
      </ul>
      <p><Rich tags={canTags} text={copy.can.sections} /></p>
      <p>{copy.can.phoneVerification}</p>
      <p>{copy.can.start}</p>

      <h2 id="how-apps-find-tools">{copy.tools.heading}</h2>
      <p>{copy.tools.body}</p>
      <p>{copy.tools.skills}</p>

      <h2 id="approval-permissions">{copy.approvals.heading}</h2>
      <p><Rich text={copy.approvals.body} /></p>

      <GuideSection copy={copy.agents} id="change-agents" />

      <h2 id="mailbox-access">{copy.mail.heading}</h2>
      <p><Rich text={copy.mail.intro} /></p>
      <ul>
        {copy.mail.items.map((item) => (
          <li key={item}><Rich text={item} /></li>
        ))}
      </ul>
      <p>{copy.mail.retention}</p>

      <h2 id="manage-connections">{copy.manage.heading}</h2>
      <p><Rich text={copy.manage.body} /></p>
      <p id="coding-launch">{copy.codingLaunch}</p>
      <p><LocalLink to="/docs/mcp#tool-sections"><code>/mcp</code></LocalLink> — {copy.devWork}</p>

      <GuideSection copy={copy.teamAccess} id="change-team-access" />

      <h2 id="connection-troubleshooting">{copy.trouble.heading}</h2>
      <ul>
        {copy.trouble.items.map((item) => (
          <li key={item}><Rich text={item} /></li>
        ))}
      </ul>

      <GuideSection copy={copy.externalServices} id="connect-external-services" tags={{ mcp: mcpLink }} />

      <h2 id="server-discovery">{copy.discover.heading}</h2>
      <p>{copy.discover.intro}</p>
      <ul>
        <li>
          <Rich
            text={fill(copy.discover.catalogs, {
              apiCatalog: 'https://api.nessie.works/.well-known/ai-catalog.json',
              catalog: 'https://nessie.works/.well-known/ai-catalog.json',
              serverCard: `${API_ENDPOINT}/server-card`,
            })}
          />
        </li>
        <li>
          <Rich
            text={fill(copy.discover.oauth, {
              authorizationServer: 'https://api.nessie.works/.well-known/oauth-authorization-server',
              protectedResource: 'https://api.nessie.works/.well-known/oauth-protected-resource',
            })}
          />
        </li>
        <li><Rich text={fill(copy.discover.registry, { registryName: 'works.nessie/nessie' })} /></li>
        <li><Rich text={fill(copy.discover.llms, { llms: 'https://nessie.works/llms.txt' })} /></li>
      </ul>
    </>
  )
}
