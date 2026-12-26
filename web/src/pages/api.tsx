// The public API documentation page. The title, the lede, the route and every
// link to it come from `registry.ts`; this file is the structure, the words
// live in the `api` catalog and the samples in `api-samples.ts`.
import { Fragment, type ReactNode } from 'react'

import { fill, useCopy, type Catalogs } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { Rich } from '../i18n/rich'
import { GuideSection } from './guide-section'
import * as sample from './api-samples'

const mcpLink = (children: ReactNode) => <LocalLink to="/docs/mcp">{children}</LocalLink>

const tags = {
  mcp: mcpLink,
  hooks: (children: ReactNode) => <a href="#webhooks">{children}</a>,
}

const webhookTags = {
  channelDocs: (children: ReactNode) => (
    <LocalLink to="/docs/agent-conversations#channel-webhooks">{children}</LocalLink>
  ),
  automations: (children: ReactNode) => <LocalLink to="/docs/agent-automations">{children}</LocalLink>,
}

const Sample = ({ children }: { children: string }) => <pre><code>{children}</code></pre>

type ErrorMeaning = keyof Catalogs['api']['envelope']['errors']['meanings']

const errorRows: { code: string; key: ErrorMeaning; status: number }[] = [
  { code: 'VALIDATION_ERROR', key: 'validationError', status: 400 },
  { code: 'AUTH_REQUIRED', key: 'authRequired', status: 401 },
  { code: 'TOKEN_EXPIRED', key: 'tokenExpired', status: 401 },
  { code: 'TOKEN_REVOKED', key: 'tokenRevoked', status: 401 },
  { code: 'ACCOUNT_DEACTIVATED', key: 'accountDeactivated', status: 403 },
  { code: 'NOT_FOUND', key: 'notFound', status: 404 },
  { code: 'RATE_LIMITED', key: 'rateLimited', status: 429 },
  { code: 'INTERNAL_ERROR', key: 'internalError', status: 500 },
]

type Family = keyof Catalogs['api']['families']['rows']

const familyRows: { key: Family; prefixes: string[] }[] = [
  { key: 'auth', prefixes: ['/api/auth'] },
  { key: 'channels', prefixes: ['/api/v1/messaging/channels', '/api/v1/messaging/threads'] },
  { key: 'agents', prefixes: ['/api/v1/agents'] },
  {
    key: 'agentLibrary',
    prefixes: ['/api/v1/agents/agent-store', '/api/v1/agents/agent-templates', '/api/v1/agents/platform-skills'],
  },
  { key: 'projects', prefixes: ['/api/v1/tasks/projects', '/api/v1/tasks'] },
  {
    key: 'workPlanning',
    prefixes: [
      '/api/v1/tasks/board-sources', '/api/v1/tasks/goals', '/api/v1/tasks/task-sets', '/api/v1/tasks/shared-boards',
    ],
  },
  { key: 'knowledge', prefixes: ['/api/v1/knowledge'] },
  { key: 'mail', prefixes: ['/api/v1/comms/mail', '/api/v1/comms/mailbox-connections'] },
  { key: 'approvals', prefixes: ['/api/v1/workflows/approvals'] },
  { key: 'audit', prefixes: ['/api/v1/workflows/audit-log'] },
  { key: 'cost', prefixes: ['/api/v1/billing-platform/ledger', '/api/v1/billing-platform/billing'] },
  {
    key: 'organisation',
    prefixes: [
      '/api/v1/identity/organization', '/api/v1/identity/organizations', '/api/v1/identity/team',
      '/api/v1/identity/teams', '/api/v1/identity/users',
    ],
  },
  {
    key: 'people',
    prefixes: [
      '/api/v1/identity/people', '/api/v1/identity/statuses', '/api/v1/identity/supervision',
      '/api/v1/identity/safeguarding',
    ],
  },
  { key: 'triggers', prefixes: ['/api/v1/workflows/triggers'] },
  { key: 'events', prefixes: ['/api/v1/workflows/events'] },
  { key: 'receivers', prefixes: ['/api/triggers', '/api/channel-webhooks', '/api/comms/webhooks', '/api/board-sources'] },
  {
    key: 'workflows',
    prefixes: ['/api/v1/workflows/v2', '/api/v1/workflows/workflow-installations', '/api/v1/workflows/workflow-runs'],
  },
  { key: 'policy', prefixes: ['/api/v1/workflows/policy'] },
  {
    key: 'clientWork',
    prefixes: [
      '/api/v1/comms/conversations', '/api/v1/comms/contacts', '/api/v1/comms/customers',
      '/api/v1/comms/customer-imports', '/api/v1/comms/outbox',
    ],
  },
  {
    key: 'clientChannels',
    prefixes: [
      '/api/v1/comms/endpoints', '/api/v1/comms/website-chat', '/api/v1/comms/site-agents',
      '/api/v1/comms/whatsapp', '/api/v1/comms/meta',
    ],
  },
  { key: 'crm', prefixes: ['/api/v1/comms/crm-records', '/api/v1/comms/crm-profiles', '/api/v1/comms/hubspot-sync'] },
  {
    key: 'calendars',
    prefixes: ['/api/v1/comms/calendars', '/api/v1/comms/google', '/api/v1/comms/gmail', '/api/v1/comms/connections'],
  },
  { key: 'phone', prefixes: ['/api/v1/comms/sms-administration', '/api/v1/comms/sms', '/api/v1/comms/voice'] },
  { key: 'finance', prefixes: ['/api/v1/finance'] },
  { key: 'tables', prefixes: ['/api/v1/tables'] },
  { key: 'models', prefixes: ['/api/v1/inference', '/api/local-inference'] },
  {
    key: 'apps',
    prefixes: [
      '/api/v1/integrations/apps', '/api/v1/integrations/app-connections', '/api/v1/integrations/tools',
      '/api/v1/integrations/products', '/api/v1/integrations/capabilities',
    ],
  },
  {
    key: 'dashboards',
    prefixes: [
      '/api/v1/integrations/dashboards', '/api/v1/integrations/dashboard-widgets',
      '/api/v1/integrations/dashboard-sources',
    ],
  },
  { key: 'calls', prefixes: ['/api/v1/messaging/calls', '/api/v1/messaging/voice'] },
  {
    key: 'executors',
    prefixes: [
      '/api/v1/executors', '/api/v1/executors/execution-environment-templates', '/api/executor-daemon',
      '/api/executor-enrollments', '/api/executor-pairing',
    ],
  },
  {
    key: 'devSessions',
    prefixes: ['/api/v1/executors/dev', '/api/v1/executors/t3', '/api/v1/executors/browser-sessions'],
  },
  { key: 'runs', prefixes: ['/api/v1/agents/runs'] },
  { key: 'uploads', prefixes: ['/api/v1/knowledge/uploads', '/api/attachments'] },
  { key: 'search', prefixes: ['/api/v1/messaging/search'] },
  { key: 'secrets', prefixes: ['/api/v1/workflows/secrets', '/api/v1/workflows/settings/scoped'] },
  { key: 'connectedTools', prefixes: ['/api/v1/integrations/mcp'] },
  {
    key: 'platform',
    prefixes: [
      '/api/v1/billing-platform/platform', '/api/v1/billing-platform/ops', '/api/v1/billing-platform/announcements',
    ],
  },
  { key: 'publicForms', prefixes: ['/api/site-agent', '/api/newsletter', '/api/contact', '/api/widget'] },
  { key: 'health', prefixes: ['/api/health'] },
]

export const ApiPage = () => {
  const copy = useCopy('api')
  return (
    <>
      <h2 id="api-overview">{copy.what.heading}</h2>
      <p>{copy.what.oneApi}</p>
      <p><Rich text={copy.what.versioning} /></p>

      <h2 id="base-url">{copy.baseUrl.heading}</h2>
      <p><Rich text={copy.baseUrl.origin} /></p>
      <p><Rich text={copy.baseUrl.cors} /></p>

      <h2 id="authentication">{copy.auth.heading}</h2>
      <p>{copy.auth.intro}</p>
      <Sample>{sample.bearerHeader}</Sample>
      <p><Rich tags={tags} text={copy.auth.token} /></p>

      <h3 id="getting-a-token">{copy.auth.getting.heading}</h3>
      <p><Rich text={copy.auth.getting.session} /></p>
      <p><Rich text={copy.auth.getting.modes} /></p>

      <h3 id="single-sign-on">{copy.auth.sso.heading}</h3>
      <p>{copy.auth.sso.intro}</p>
      <ol>
        <li><Rich text={copy.auth.sso.providers} /></li>
        <li>
          <Rich text={fill(copy.auth.sso.authorize, { authorizeResponse: '{ data: { authorizeUrl } }' })} />
        </li>
        <li>
          <Rich
            text={fill(copy.auth.sso.exchange, {
              sessionBody: '{ providerId, code, codeVerifier, redirectUri }',
            })}
          />
        </li>
      </ol>

      <h3 id="renew-a-session">{copy.auth.renewing.heading}</h3>
      <p><Rich text={copy.auth.renewing.cookie} /></p>
      <p>
        <Rich
          tags={{ slotCookie: () => <code>nessie_refresh_&lt;slot&gt;</code> }}
          text={copy.auth.renewing.slots}
        />
      </p>
      <p><Rich text={copy.auth.renewing.cookieJar} /></p>

      <h3 id="request-checks">{copy.auth.checked.heading}</h3>
      <p><Rich text={copy.auth.checked.body} /></p>

      <h3 id="other-credentials">{copy.auth.other.heading}</h3>
      <p><Rich tags={tags} text={copy.auth.other.body} /></p>

      <GuideSection copy={copy.firstRequest} id="check-your-connection" tags={tags}>
        <Sample>{'curl -sS https://api.nessie.works/api/health'}</Sample>
      </GuideSection>
      <GuideSection copy={copy.recovery} id="recover-api-access" />

      <h2 id="response-envelope">{copy.envelope.heading}</h2>
      <p><Rich text={copy.envelope.success} /></p>
      <Sample>{sample.successEnvelope}</Sample>
      <p><Rich text={copy.envelope.lists} /></p>
      <p>{copy.envelope.failures}</p>
      <Sample>{sample.errorEnvelope}</Sample>
      <p><Rich text={copy.envelope.fields} /></p>

      <h3 id="error-codes">{copy.envelope.errors.heading}</h3>
      <table>
        <thead>
          <tr>
            <th>{copy.envelope.errors.columns.status}</th>
            <th>{copy.envelope.errors.columns.code}</th>
            <th>{copy.envelope.errors.columns.meaning}</th>
          </tr>
        </thead>
        <tbody>
          {errorRows.map((row) => (
            <tr key={row.code}>
              <td>{row.status}</td>
              <td><code>{row.code}</code></td>
              <td><Rich text={copy.envelope.errors.meanings[row.key]} /></td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 id="pagination">{copy.pagination.heading}</h2>
      <p>{copy.pagination.keyset}</p>
      <p><Rich text={copy.pagination.parameters} /></p>
      <p><Rich text={copy.pagination.meta} /></p>
      <Sample>{sample.pageMeta}</Sample>
      <p><Rich text={copy.pagination.cursors} /></p>

      <h2 id="rate-limits">{copy.rateLimits.heading}</h2>
      <p><Rich text={copy.rateLimits.window} /></p>
      <p><Rich text={copy.rateLimits.buckets} /></p>

      <h2 id="realtime">{copy.realtime.heading}</h2>
      <p>{copy.realtime.intro}</p>
      <ul>
        <li><Rich text={copy.realtime.events} /></li>
        <li><Rich text={copy.realtime.thread} /></li>
        <li><Rich text={copy.realtime.activity} /></li>
      </ul>
      <p><Rich text={copy.realtime.token} /></p>

      <h2 id="webhooks">{copy.webhooks.heading}</h2>
      <p>{copy.webhooks.intro}</p>

      <h3 id="channel-webhook">{copy.webhooks.channel.heading}</h3>
      <p><Rich tags={webhookTags} text={copy.webhooks.channel.body} /></p>
      <p><Rich text={copy.webhooks.channel.format} /></p>
      <Sample>{sample.channelWebhookRequest}</Sample>
      <p><Rich text={copy.webhooks.channel.responses} /></p>

      <h3 id="trigger-webhook">{copy.webhooks.trigger.heading}</h3>
      <p><Rich tags={webhookTags} text={copy.webhooks.trigger.body} /></p>
      <p><Rich text={copy.webhooks.trigger.key} /></p>
      <Sample>{sample.triggerKeyRequest}</Sample>
      <p><Rich text={copy.webhooks.trigger.signed} /></p>
      <Sample>{sample.triggerSignedRequest}</Sample>
      <p><Rich text={copy.webhooks.trigger.address} /></p>
      <p><Rich text={copy.webhooks.trigger.accepted} /></p>
      <Sample>{sample.triggerAccepted}</Sample>
      <p><Rich text={copy.webhooks.trigger.dedupe} /></p>
      <p><Rich text={copy.webhooks.trigger.refusals} /></p>
      <p><Rich text={copy.webhooks.trigger.untrusted} /></p>

      <h3 id="publish-an-event">{copy.webhooks.events.heading}</h3>
      <p><Rich text={copy.webhooks.events.body} /></p>
      <Sample>{sample.eventRequest}</Sample>
      <p><Rich text={copy.webhooks.events.responses} /></p>

      <h2 id="resource-families">{copy.families.heading}</h2>
      <p><Rich text={copy.families.intro} /></p>
      <table>
        <thead>
          <tr>
            <th>{copy.families.columns.family}</th>
            <th>{copy.families.columns.prefix}</th>
            <th>{copy.families.columns.covers}</th>
            <th>{copy.families.columns.who}</th>
          </tr>
        </thead>
        <tbody>
          {familyRows.map((row) => (
            <tr key={row.key}>
              <td>{copy.families.rows[row.key].family}</td>
              <td>
                {row.prefixes.map((prefix, index) => (
                  <Fragment key={prefix}>
                    {index ? ', ' : null}
                    <code>{prefix}</code>
                  </Fragment>
                ))}
              </td>
              <td><Rich tags={tags} text={copy.families.rows[row.key].covers} /></td>
              <td>{copy.families.rows[row.key].who}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{copy.families.rights}</p>

      <h2 id="examples">{copy.examples.heading}</h2>

      <h3 id="sign-in-example">{copy.examples.signIn.heading}</h3>
      <p><Rich text={copy.examples.signIn.intro} /></p>
      <Sample>{sample.signInRequest}</Sample>
      <Sample>{sample.signInResponse}</Sample>
      <p>{copy.examples.signIn.refresh}</p>
      <Sample>{sample.refreshRequest}</Sample>
      <p><Rich text={fill(copy.examples.signIn.refreshed, { shape: '{ token, me }' })} /></p>

      <h3 id="list-channels">{copy.examples.channels.heading}</h3>
      <Sample>{sample.channelsRequest}</Sample>
      <Sample>{sample.channelsResponse}</Sample>
      <p><Rich text={copy.examples.channels.filters} /></p>

      <h3 id="post-a-message">{copy.examples.post.heading}</h3>
      <p><Rich text={copy.examples.post.intro} /></p>
      <Sample>{sample.postRequest}</Sample>
      <p><Rich text={copy.examples.post.created} /></p>
      <Sample>{sample.postResponse}</Sample>
      <p><Rich text={copy.examples.post.replay} /></p>
      <p><Rich text={copy.examples.post.refusals} /></p>
    </>
  )
}
