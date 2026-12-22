// Getting started on Nessie Cloud or your own infrastructure.
import type { ReactNode } from 'react'

import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { LocalLink } from '../i18n/paths'
import { repositoryUrl, signInUrl } from '../home/content'
import { SelfHostingTerms } from '../home/self-hosting'
import { Rich } from '../i18n/rich'
import { GuideSection } from './guide-section'
import { DownloadCard } from './docs-card'

type Installation = Catalogs['installation']

const Sample = ({ children }: { children: string }) => <pre><code>{children}</code></pre>

const euLink = (children: ReactNode) => <LocalLink to="/eu">{children}</LocalLink>

type ComponentRow = { key: keyof Installation['components']['rows']; ingress: boolean; name: ReactNode }

const componentRows: ComponentRow[] = [
  { ingress: true, key: 'api', name: <code>api/</code> },
  { ingress: false, key: 'worker', name: <code>worker/</code> },
  { ingress: true, key: 'admin', name: <code>admin/</code> },
  { ingress: true, key: 'web', name: <code>web/</code> },
  { ingress: false, key: 'postgres', name: 'PostgreSQL' },
  { ingress: false, key: 'objectStorage', name: null },
  { ingress: true, key: 'gateway', name: <code>gateway/</code> },
]

const Components = ({ copy }: { copy: Installation['components'] }) => (
  <>
    <h2 id="platform-components">{copy.heading}</h2>
    <table>
      <thead>
        <tr>
          <th>{copy.columns.component}</th>
          <th>{copy.columns.whatItIs}</th>
          <th>{copy.columns.ingress}</th>
        </tr>
      </thead>
      <tbody>
        {componentRows.map((row) => (
          <tr key={row.key}>
            <td>{row.name ?? copy.objectStorageName}</td>
            <td>{copy.rows[row.key]}</td>
            <td>{row.ingress ? copy.yes : copy.no}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <p><Rich text={copy.oneImage} /></p>
    <p><Rich text={copy.noRedis} /></p>

    <h3 id="ports">{copy.ports.heading}</h3>
    <p><Rich text={copy.ports.local} /></p>
    <p><Rich text={copy.ports.production} /></p>
  </>
)

type ConfigRow = { key: keyof Installation['configuration']['rows']; variables: ReactNode }

const configRows: ConfigRow[] = [
  { key: 'database', variables: <><code>DATABASE_URL</code> / <code>NESSIE_DB_URL</code></> },
  { key: 'authSecret', variables: <code>NESSIE_AUTH_SECRET</code> },
  {
    key: 'keyRing',
    variables: <><code>NESSIE_ENCRYPTION_KEY_RING</code>, <code>NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION</code></>,
  },
  { key: 'storage', variables: <code>NESSIE_STORAGE_PROVIDER</code> },
  { key: 'cors', variables: <code>NESSIE_CORS_ORIGINS</code> },
  { key: 'publicUrls', variables: <><code>NESSIE_API_PUBLIC_URL</code>, <code>NESSIE_ADMIN_PUBLIC_URL</code></> },
  { key: 'model', variables: <><code>NESSIE_MODEL_PROVIDER</code>, <code>_BASE_URL</code>, <code>_API_KEY</code></> },
]

const Configuration = ({ copy }: { copy: Installation['configuration'] }) => (
  <>
    <h2 id="configuration">{copy.heading}</h2>
    <p><Rich text={copy.layers} /></p>
    <p><Rich text={copy.mode} /></p>
    <p><Rich text={copy.tableIntro} /></p>
    <table>
      <thead>
        <tr>
          <th>{copy.columns.variable}</th>
          <th>{copy.columns.why}</th>
        </tr>
      </thead>
      <tbody>
        {configRows.map((row) => (
          <tr key={row.key}>
            <td>{row.variables}</td>
            <td><Rich text={copy.rows[row.key]} /></td>
          </tr>
        ))}
      </tbody>
    </table>
    <p><Rich text={copy.example} /></p>
  </>
)

type HealthRow = { key: keyof Installation['domain']['health']['rows']; endpoint: string }

const healthRows: HealthRow[] = [
  { endpoint: 'GET /api/health', key: 'alive' },
  { endpoint: 'GET /api/health/ready', key: 'ready' },
  { endpoint: 'GET /api/v1/billing-platform/ops/health', key: 'ops' },
]

const Domain = ({ copy }: { copy: Installation['domain'] }) => (
  <>
    <h2 id="domain-and-tls">{copy.heading}</h2>
    <p><Rich text={copy.origins} /></p>
    <p><Rich text={copy.proxy} /></p>
    <p><Rich text={copy.hops} /></p>
    <p><Rich text={copy.subdomains} /></p>

    <h3 id="health-checks">{copy.health.heading}</h3>
    <table>
      <thead>
        <tr>
          <th>{copy.health.columns.endpoint}</th>
          <th>{copy.health.columns.question}</th>
        </tr>
      </thead>
      <tbody>
        {healthRows.map((row) => (
          <tr key={row.key}>
            <td><code>{row.endpoint}</code></td>
            <td>{copy.health.rows[row.key]}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <p><Rich text={copy.health.drain} /></p>
  </>
)

export const InstallationPage = () => {
  const copy = useCopy('installation')
  const hosting = useCopy('common').hosting
  const links = linkTags({
    app: 'http://localhost:5455',
    computers: '/docs/executor-setup',
    guide: `${repositoryUrl}/blob/main/docs/self-hosting.md`,
  })
  return (
    <>
      <GuideSection
        copy={copy.hosted}
        id="get-started-with-nessie-cloud"
        tags={{
          signIn: (children) => <a href={signInUrl}>{children}</a>,
          people: (children) => <LocalLink to="/docs/people">{children}</LocalLink>,
        }}
      />
      <h2 id="self-hosting"><span id="enterprise-hosting" />{hosting.title}</h2>
      <SelfHostingTerms />
      <p><a href={repositoryUrl}>GitHub</a> · <a href={`${repositoryUrl}/blob/main/docs/self-hosting.md`}>{hosting.install}</a></p>
      <h3 id="local-development">{copy.needs.heading}</h3>
      <p><Rich tags={links} text={copy.needs.intro} /></p>
      <ol>
        <li><Rich tags={links} text={copy.needs.prepare} /> Node.js 24 · pnpm 10.22.0</li>
        <li>
          <Rich tags={links} text={copy.development.intro} />
          <Sample>{`git clone --recurse-submodules ${repositoryUrl}.git Nessie
cd Nessie
bash scripts/self-host.sh`}</Sample>
        </li>
        <li><Rich tags={links} text={copy.needs.open} /> <code>~/.nessie/self-host/api.log</code></li>
      </ol>
      <Sample>{'curl -fsS http://localhost:5455/api/health/ready'}</Sample>

      <GuideSection copy={copy.hostedRecovery} id="find-your-team" />

      <h2 id="signing-in">{copy.signIn.heading}</h2>
      <p>{copy.signIn.mobileLaunch}</p>
      <p>{copy.signIn.intro}</p>
      <p>{copy.signIn.iphoneDuo}</p>
      <h3 id="switching-teams">{copy.signIn.switchHeading}</h3>
      <p>{copy.signIn.switchSteps}</p>
      <p>{copy.signIn.switchRecovery}</p>
      <DownloadCard />

      <h2 id="server-deployment">{copy.needs.production}</h2>
      <ul>
        {copy.needs.items.map((item) => (
          <li key={item}><Rich text={item} /></li>
        ))}
      </ul>
      <p>{copy.needs.tooling}</p>
      <p className="n-placeholder">{copy.needs.sizingGap}</p>

      <Components copy={copy.components} />

      <h2 id="postgres">{copy.postgres.heading}</h2>
      <p><Rich text={copy.postgres.extensions} /></p>
      <p><Rich text={copy.postgres.vectorWidth} /></p>
      <p><Rich text={copy.postgres.sharedNetwork} /></p>

      <Configuration copy={copy.configuration} />

      <h2 id="docker-compose">{copy.compose.heading}</h2>
      <p><Rich tags={links} text={copy.compose.intro} /></p>
      <p>{copy.compose.lint}</p>

      <h3 id="reconcile">{copy.compose.reconcile.heading}</h3>
      <p><Rich text={copy.compose.reconcile.body} /></p>

      <h2 id="first-owner">{copy.firstOwner.heading}</h2>
      <p><Rich text={copy.firstOwner.intro} /></p>
      <p>
        <Rich
          tags={{ bootstrapUrl: () => <code>https://&lt;your-admin-host&gt;/bootstrap?token=&lt;token&gt;</code> }}
          text={copy.firstOwner.open}
        />
      </p>
      <p><Rich text={copy.firstOwner.sso} /></p>
      <h3 id="enterprise-single-sign-on">{copy.signIn.enterpriseHeading}</h3>
      <p><Rich text={copy.signIn.flow} /></p>

      <h2 id="inference">{copy.inference.heading}</h2>
      <p><Rich text={copy.inference.chat} /></p>
      <p><Rich text={copy.inference.embeddings} /></p>
      <p>{copy.inference.accounting}</p>

      <Domain copy={copy.domain} />

      <h2 id="upgrading">{copy.upgrading.heading}</h2>
      <p><Rich text={copy.upgrading.steps} /></p>
      <p><Rich text={copy.upgrading.appUpdate} /></p>
      <p><Rich text={copy.upgrading.tested} /></p>
      <p><Rich text={copy.upgrading.parked} /></p>
      <p className="n-placeholder">{copy.upgrading.backupGap}</p>

      <h2 id="troubleshooting">{copy.scaling.heading}</h2>
      <p>{copy.scaling.proven}</p>
      <p><Rich text={copy.scaling.enforced} /></p>
      <p><Rich text={copy.scaling.cloud} /></p>
      <p><Rich text={copy.scaling.unwalked} /></p>
      <p><Rich tags={{ eu: euLink }} text={copy.scaling.dataPage} /></p>
    </>
  )
}
