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

const tags = { mcp: mcpLink }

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
  { key: 'projects', prefixes: ['/api/v1/tasks/projects', '/api/v1/tasks', '/api/v1/tasks/iterations'] },
  { key: 'knowledge', prefixes: ['/api/v1/knowledge'] },
  { key: 'mail', prefixes: ['/api/v1/comms/mail', '/api/v1/comms/mailbox-connections'] },
  { key: 'approvals', prefixes: ['/api/v1/workflows/approvals'] },
  { key: 'audit', prefixes: ['/api/v1/workflows/audit-log'] },
  { key: 'cost', prefixes: ['/api/v1/billing-platform/ledger', '/api/v1/billing-platform/billing'] },
  { key: 'organisation', prefixes: ['/api/v1/identity/organizations', '/api/v1/identity/teams', '/api/v1/identity/users'] },
  { key: 'triggers', prefixes: ['/api/v1/workflows/triggers'] },
  { key: 'calls', prefixes: ['/api/v1/messaging/calls', '/api/v1/messaging/voice'] },
  { key: 'executors', prefixes: ['/api/v1/executors', '/api/v1/executors/execution-environment-templates'] },
  { key: 'runs', prefixes: ['/api/v1/agents/runs'] },
  { key: 'uploads', prefixes: ['/api/v1/knowledge/uploads', '/api/attachments'] },
  { key: 'search', prefixes: ['/api/v1/messaging/search'] },
  { key: 'secrets', prefixes: ['/api/v1/workflows/secrets', '/api/v1/workflows/settings/scoped'] },
  { key: 'connectedTools', prefixes: ['/api/v1/integrations/mcp'] },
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
      <p><Rich text={copy.auth.token} /></p>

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

      <h2 id="resource-families">{copy.families.heading}</h2>
      <p><Rich text={copy.families.intro} /></p>
      <table>
        <thead>
          <tr>
            <th>{copy.families.columns.family}</th>
            <th>{copy.families.columns.prefix}</th>
            <th>{copy.families.columns.covers}</th>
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
