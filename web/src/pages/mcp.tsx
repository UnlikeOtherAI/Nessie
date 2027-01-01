// The MCP documentation page. The title, the lede, the route and every link to
// it come from `registry.ts`; this file is the structure, and the prose is the
// `mcp` catalog.
import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { Rich } from '../i18n/rich'
import { GuideSection } from './guide-section'
import { McpToolSections } from './mcp-tool-sections'

/** Scope names are protocol identifiers, so they stay here; the catalog keys the words about each. */
const scopes = [
  ['boards_read', 'boardsRead'],
  ['boards_write', 'boardsWrite'],
  ['documents_read', 'documentsRead'],
  ['documents_write', 'documentsWrite'],
  ['clients_read', 'clientsRead'],
  ['clients_write', 'clientsWrite'],
  ['clients_send', 'clientsSend'],
  ['mail_read', 'mailRead'],
  ['website_tools', 'websiteTools'],
  ['coding_sessions_read', 'codingSessionsRead'],
  ['coding_sessions_execute', 'codingSessionsExecute'],
  ['agents_read', 'agentsRead'],
  ['agents_write', 'agentsWrite'],
  ['approvals_read', 'approvalsRead'],
  ['approvals_write', 'approvalsWrite'],
  ['calendar_read', 'calendarRead'],
  ['calendar_write', 'calendarWrite'],
  ['finance_read', 'financeRead'],
  ['finance_write', 'financeWrite'],
  ['mail_write', 'mailWrite'],
  ['mail_send', 'mailSend'],
  ['channels_read', 'channelsRead'],
  ['channels_write', 'channelsWrite'],
] as const

const connectorTags = {
  connections: (children: ReactNode) => <LocalLink to="/docs/connections">{children}</LocalLink>,
  google: (children: ReactNode) => <LocalLink to="/docs/google-workspace">{children}</LocalLink>,
}

const List = ({ items }: { items: readonly string[] }) => (
  <ul>
    {items.map((item) => (
      <li key={item}><Rich text={item} /></li>
    ))}
  </ul>
)

type ConnectorGuideCopy = {
  heading: string
  purpose: string
  where: string
  before: string
  steps: readonly string[]
  goodToKnow: string
}

/** One connector's guide: what it is for, the way there, what to prepare, the steps and its limits. */
const ConnectorGuide = ({ id, copy }: { id: string; copy: ConnectorGuideCopy }) => (
  <>
    <h3 id={id}>{copy.heading}</h3>
    <p><Rich text={copy.purpose} /></p>
    <p><Rich text={copy.where} /></p>
    <p><Rich text={copy.before} /></p>
    <ol>
      {copy.steps.map((step) => (
        <li key={step}><Rich text={step} /></li>
      ))}
    </ol>
    <p><Rich text={copy.goodToKnow} /></p>
  </>
)

export const McpPage = () => {
  const copy = useCopy('mcp')
  const { outbound, inbound } = copy
  return (
    <>
      <h2 id="mcp-overview">{copy.whatIs.heading}</h2>
      <p>{copy.whatIs.body}</p>

      <h2 id="connection-directions">{copy.bothSides.heading}</h2>
      <p>{copy.bothSides.intro}</p>
      <List items={copy.bothSides.items} />

      <hr />

      <h2 id="connect-an-mcp-server">{outbound.heading}</h2>

      <GuideSection copy={copy.connectService} id="connect-a-service-in-apps" level={3} />
      <GuideSection copy={copy.reconnectService} id="repair-a-service-connection" level={3} />
      <GuideSection copy={copy.agentRequest} id="connect-an-app-an-agent-asks-for" level={3} />
      <GuideSection copy={copy.customApp} id="add-an-app-not-in-the-store" level={3} />

      <h3 id="catalogue-and-instances">{outbound.objects.heading}</h3>
      <p>{outbound.objects.intro}</p>
      <List items={outbound.objects.items} />
      <p><Rich text={outbound.objects.appStore} /></p>
      <p><Rich text={outbound.objects.discovery} /></p>

      <h3 id="transports">{outbound.transports.heading}</h3>
      <p><Rich text={outbound.transports.http} /></p>
      <p><Rich text={outbound.transports.stdio} /></p>

      <h3 id="server-authentication">{outbound.authentication.heading}</h3>
      <p><Rich text={outbound.authentication.methods} /></p>
      <p><Rich text={outbound.authentication.apiKey} /></p>
      <p><Rich text={outbound.authentication.oauth} /></p>
      <p>{outbound.authentication.personal}</p>

      <h3 id="secret-storage">{outbound.credentials.heading}</h3>
      <p><Rich text={outbound.credentials.body} /></p>

      <h3 id="connection-scope">{outbound.reach.heading}</h3>
      <p><Rich text={outbound.reach.scopes} /></p>
      <p><Rich text={outbound.reach.who} /></p>

      <h3 id="give-an-agent-a-tool">{outbound.tools.heading}</h3>
      <p><Rich text={outbound.tools.projection} /></p>
      <p><Rich text={outbound.tools.status} /></p>
      <p>{outbound.tools.whoMayCall}</p>
      <List items={outbound.tools.callItems} />
      <p><Rich text={outbound.tools.grants} /></p>
      <p><Rich text={outbound.tools.wrongPlace} /></p>

      <h3 id="tool-approvals">{outbound.approvals.heading}</h3>
      <p><Rich text={outbound.approvals.body} /></p>
      <p>{outbound.approvals.intro}</p>
      <List items={outbound.approvals.items} />

      <hr />

      <h2 id="official-connectors">{copy.officialConnectors.heading}</h2>
      <p><Rich text={copy.officialConnectors.intro} /></p>

      <h3 id="every-app">{copy.officialConnectors.supported.heading}</h3>
      <p><Rich text={copy.officialConnectors.supported.body} /></p>
      <p>{copy.officialConnectors.supported.audience}</p>
      <p><Rich text={copy.officialConnectors.supported.accounts} /></p>
      <p><Rich tags={connectorTags} text={copy.officialConnectors.supported.required} /></p>

      <h3 id="odoo">{copy.officialConnectors.odoo.heading}</h3>
      <p><Rich text={copy.officialConnectors.odoo.purpose} /></p>
      <p><Rich text={copy.officialConnectors.odoo.where} /></p>
      <p>
        <Rich
          tags={{
            odooApi: (children) => (
              <a href="https://www.odoo.com/documentation/19.0/developer/reference/external_api.html">
                {children}
              </a>
            ),
          }}
          text={copy.officialConnectors.odoo.before}
        />
      </p>
      <ol>
        {copy.officialConnectors.odoo.steps.map((step) => (
          <li key={step}><Rich text={step} /></li>
        ))}
      </ol>
      <p><Rich text={copy.officialConnectors.odoo.goodToKnow} /></p>

      <h3 id="google">{copy.officialConnectors.google.heading}</h3>
      <p><Rich text={copy.officialConnectors.google.purpose} /></p>
      <p><Rich text={copy.officialConnectors.google.where} /></p>
      <p><Rich tags={connectorTags} text={copy.officialConnectors.google.more} /></p>
      <ConnectorGuide copy={copy.officialConnectors.googleAnalytics} id="google-analytics" />
      <h3 id="stripe">{copy.officialConnectors.stripeApi.heading}</h3>
      <p><Rich text={copy.officialConnectors.stripeApi.body} /></p>
      <ConnectorGuide copy={copy.officialConnectors.braveSearch} id="brave-search" />
      <ConnectorGuide copy={copy.officialConnectors.discord} id="discord" />
      <ConnectorGuide copy={copy.officialConnectors.freshdesk} id="freshdesk" />
      <ConnectorGuide copy={copy.officialConnectors.zendesk} id="zendesk" />
      <ConnectorGuide copy={copy.officialConnectors.telegram} id="telegram" />
      <ConnectorGuide copy={copy.officialConnectors.wordpress} id="wordpress" />
      <ConnectorGuide copy={copy.officialConnectors.woocommerce} id="woocommerce" />
      <ConnectorGuide copy={copy.officialConnectors.shopify} id="shopify" />
      <h3 id="shopify-admin">Shopify Admin</h3>
      <p>{copy.officialConnectors.shopifyAdmin}</p>
      <h3 id="treg">Treg</h3>
      <p>{copy.officialConnectors.treg}</p>
      <ConnectorGuide copy={copy.officialConnectors.square} id="square" />
      <ConnectorGuide copy={copy.officialConnectors.quickbooksOnline} id="quickbooks-online" />
      <ConnectorGuide copy={copy.officialConnectors.mailchimp} id="mailchimp" />
      <ConnectorGuide copy={copy.officialConnectors.vercel} id="vercel" />
      <ConnectorGuide copy={copy.officialConnectors.bamboohr} id="bamboohr" />
      <ConnectorGuide copy={copy.officialConnectors.linkedin} id="linkedin" />
      <ConnectorGuide copy={copy.officialConnectors.slack} id="slack" />
      <ConnectorGuide copy={copy.officialConnectors.twilio} id="twilio" />
      <ConnectorGuide copy={copy.officialConnectors.whatsappBusiness} id="whatsapp-business" />
      <ConnectorGuide copy={copy.officialConnectors.googleAds} id="google-ads" />

      <hr />

      <h2 id="connect-an-outside-app">{inbound.heading}</h2>
      <p>
        <Rich
          tags={{ connect: (children) => <LocalLink to="/docs/connect">{children}</LocalLink> }}
          text={inbound.intro}
        />
      </p>

      <h3 id="connection-identity">{inbound.credential.heading}</h3>
      <p>{inbound.credential.intro}</p>
      <p><Rich text={inbound.credential.notIdentity} /></p>
      <p>{inbound.credential.liveness}</p>
      <p><Rich text={inbound.credential.token} /></p>

      <h3 id="authorisation-flows">{inbound.connect.heading}</h3>
      <p><Rich text={inbound.connect.browser} /></p>
      <p>{inbound.connect.device}</p>
      <ol>
        {inbound.connect.steps.map((step) => (
          <li key={step}><Rich text={step} /></li>
        ))}
      </ol>
      <p><Rich text={inbound.connect.humanStep} /></p>

      <h3 id="replace-a-team-avatar">{inbound.teamAvatar.heading}</h3>
      <p><Rich text={inbound.teamAvatar.consent} /></p>
      <p><Rich text={inbound.teamAvatar.upload} /></p>

      <h3 id="discovery">{inbound.discovery.heading}</h3>
      <p><Rich text={inbound.discovery.chain} /></p>
      <p><Rich text={inbound.discovery.alias} /></p>

      <h3 id="scopes-and-tools">{inbound.scopes.heading}</h3>
      <p><Rich text={inbound.scopes.intro} /></p>
      <table>
        <thead>
          <tr>
            <th>{inbound.scopes.scopeHeader}</th>
            <th>{inbound.scopes.reachesHeader}</th>
          </tr>
        </thead>
        <tbody>
          {scopes.map(([scope, key]) => (
            <tr key={scope}>
              <td><code>{scope}</code></td>
              <td><Rich text={inbound.scopes.rows[key]} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{inbound.scopes.outboxSender}</p>
      <p>{inbound.scopes.missingScope}</p>
      <p>{inbound.scopes.trackers}</p>
      <p><Rich text={inbound.scopes.archiveUpload} /></p>
      <p>{inbound.scopes.htmlEdit}</p>

      <McpToolSections copy={inbound.sections} />

      <h3 id="paired-app-access">{inbound.inheritance.heading}</h3>
      <p>{inbound.inheritance.body}</p>
      <p><Rich text={inbound.inheritance.limits} /></p>

      <h3 id="publishing-approval">{inbound.publishing.heading}</h3>
      <p><Rich text={inbound.publishing.rule} /></p>
      <p><Rich text={inbound.publishing.approval} /></p>
      <p><Rich text={inbound.publishing.noScope} /></p>
      <p><Rich text={inbound.publishing.identities} /></p>

      <h3 id="revoke-a-connection">{inbound.revoking.heading}</h3>
      <p><Rich text={inbound.revoking.list} /></p>
      <p>{inbound.revoking.audit}</p>

      <h3 id="limits">{inbound.gaps.heading}</h3>
      <p>{inbound.gaps.intro}</p>
      <List items={inbound.gaps.items} />
    </>
  )
}
