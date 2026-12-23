import { faCheck, faCopy } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useRef, useState } from 'react'

import { repositoryUrl } from '../home/content'
import { useCopy, type Catalogs } from '../i18n/catalog'

export const authenticatorUrl = 'https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator'

// A sample deployment, not a shell script. Keep the machine-readable section
// identical across languages and use reserved example names throughout.
export const serverHosts = `example.com → Nessie Admin (/login)
app.example.com → Nessie Admin
api.example.com → Nessie API (HTTP + WebSocket)
auth.example.com → UnlikeOtherAuthenticator
*.example.com → Nessie Admin
https://{org}.example.com/{team}/login
https://acme.example.com/design/channels`

export const serverOrigins = `NESSIE_MODE=selfHosted
NESSIE_DEEPSIGNAL_MCP_ENABLED=false
NESSIE_ADMIN_PUBLIC_URL=https://example.com
NESSIE_NATIVE_ADMIN_PUBLIC_URL=https://app.example.com
NESSIE_API_PUBLIC_URL=https://api.example.com
VITE_API_BASE_URL=https://api.example.com
NESSIE_CORS_ORIGINS=https://example.com,https://app.example.com
NESSIE_TEAM_HOST_BASE_DOMAIN=example.com
UOA_BASE_URL=https://auth.example.com
UOA_DOMAIN=api.example.com
UOA_CONFIG_URL=https://api.example.com/api/auth/sso/config
UOA_JWKS_URL=https://api.example.com/.well-known/jwks.json
UOA_REDIRECT_URL=https://example.com/login`

export const installPrompt = (copy: Catalogs['installation']['agent']) => `${copy.task}
${copy.safety}

git clone --recurse-submodules ${repositoryUrl}.git Nessie
git clone ${authenticatorUrl}.git UnlikeOtherAuthenticator

Nessie: docs/self-hosting.md, docs/deployment/configuration.md,
docs/deployment/sso.md, docs/standards/team-hosts.md
UnlikeOtherAuthenticator: Dockerfile, docker/start-production.sh,
API/src/config/env.ts, API/src/services/admin-auth-config.service.ts

Docker Compose v2 + Buildx
docker buildx build --load -t uoa-local -f UnlikeOtherAuthenticator/Dockerfile UnlikeOtherAuthenticator
docker buildx build --load -t nessie-app-local -f Nessie/infrastructure/docker/Dockerfile.app Nessie
docker buildx build --load -t nessie-admin-local -f Nessie/infrastructure/docker/Dockerfile.admin --build-arg VITE_API_BASE_URL=https://api.example.com Nessie

DNS + HTTPS
${serverHosts}
${copy.access}

UnlikeOtherAuthenticator (uoa-local:3000)
PUBLIC_BASE_URL=https://auth.example.com
PostgreSQL (UOA): DATABASE_URL (uoa_app) + DATABASE_ADMIN_URL (uoa_admin)
API/prisma/migrations/20260423000000_rls_roles_and_grants → docs/Requirements/row-level-security.md
TRUST_PROXY=<proxy-ip>
SHARED_SECRET, ADMIN_ACCESS_TOKEN_SECRET: 2 × randomBytes(32).toString('hex')
ADMIN_BOOTSTRAP_EMAILS=<admin-email>
ADMIN_AUTH_DOMAIN=auth.example.com
ADMIN_CONFIG_JWT: RSA-2048, RS256 + unique kid → CONFIG_JWKS_JSON={"keys":[<public JWK>]}
domain=auth.example.com, aud=auth.example.com
redirect_urls=["https://auth.example.com/admin/auth/callback"]
enabled_auth_methods=["email_password"], allow_registration=false, 2fa_enabled=true
language_config="en", ui_theme → API/tests/helpers/test-config.ts:testUiTheme()
CONFIG_JWKS_URL=https://auth.example.com/.well-known/jwks.json
ENTERPRISE_SSO_CUSTODY_PROVIDER=local
ENTERPRISE_SSO_KEYRING: JSON.stringify({current:"v1",keys:{v1:randomBytes(32).toString("base64")}})
EMAIL_PROVIDER=smtp, EMAIL_FROM, SMTP_HOST, SMTP_PORT
GET https://auth.example.com/health
GET https://auth.example.com/.well-known/jwks.json
API/src/routes/root/schema.auth.ts → POST /auth/register → email → POST /auth/verify-email
config_url=https://auth.example.com/internal/admin/config, redirect_url=https://auth.example.com/admin/auth/callback
ADMIN_BOOTSTRAP_EMAILS → PKCE S256 + state → /admin/ → Integration requests

Nessie (nessie-admin-local:80, nessie-app-local → nessie-api:5554 + worker)
${serverOrigins}
infrastructure/docker/admin-nginx.conf → /etc/nginx/conf.d/default.conf (ro)
Content-Security-Policy
connect-src: https://api.example.com wss://api.example.com
PostgreSQL (Nessie): DATABASE_URL + pgvector/pgvector:pg17
NESSIE_STORAGE_PROVIDER=s3, NESSIE_STORAGE_ENDPOINT, NESSIE_STORAGE_BUCKET
NESSIE_STORAGE_REGION, NESSIE_STORAGE_FORCE_PATH_STYLE, NESSIE_STORAGE_ACCESS_KEY_ID, NESSIE_STORAGE_SECRET_ACCESS_KEY
S3 (nessie-install-test-<uuid>): PutObject → GetObject → DeleteObject
NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION=v1
NESSIE_ENCRYPTION_KEY_RING: JSON.stringify({v1:randomBytes(32).toString("hex")})
NESSIE_AUTH_SECRET, NESSIE_INTERNAL_SERVICE_SECRET: 2 × randomBytes(32).toString('hex')
NESSIE_API_HOST=0.0.0.0, NESSIE_API_PORT=5554
NESSIE_API_INTERNAL_ORIGINS=http://nessie-api:5554
NESSIE_API_TRUSTED_PROXY_HOPS, NESSIE_API_TRUSTED_PROXY_PEERS
API + worker: NESSIE_MODEL_PROVIDER, NESSIE_MODEL_BASE_URL, NESSIE_MODEL_API_KEY, NESSIE_MODEL_NAME
Ollama (scripts/self-host.sh): http://ollama:11434/v1, qwen3:8b, NESSIE_EMBEDDING_MODEL=mxbai-embed-large (1024)
infrastructure/compose/nessie.config.json → /app/nessie.config.json (ro, auth.providers: uoa)
NESSIE_CONFIG_PATH=/app/nessie.config.json
RSA-2048 (Nessie): UOA_CONFIG_JWT_PRIVATE_KEY_B64 (base64 PEM), UOA_CONFIG_JWT_KID (unique), UOA_CONTACT_EMAIL
pnpm --filter @nessie/api prisma:migrate:deploy
pnpm --filter @nessie/api sync:apps
pnpm --filter @nessie/api reconcile
API: node --import ./api/dist/instrument.js api/dist/index.js
worker: node --import ./worker/dist/instrument.js worker/dist/index.js
GET https://api.example.com/api/health/ready
GET https://api.example.com/api/auth/providers → uoa
UOA → public DNS + HTTPS → UOA_CONFIG_URL + UOA_JWKS_URL
POST https://auth.example.com/config/validate {"config_url":"https://api.example.com/api/auth/sso/config"}
/login → /api/auth/providers/uoa/authorize → UOA /auth → /admin/integrations
UOA_CLIENT_SECRET → restart API + worker
TLS: NESSIE_TLS_CHECK_KEY → X-Nessie-TLS-Check-Key → /api/hosts/tls-check

${copy.checks}`

export function InstallPrompt() {
  const copy = useCopy('installation').agent
  const prompt = installPrompt(copy)
  const field = useRef<HTMLTextAreaElement>(null)
  const [result, setResult] = useState<'copied' | 'manual' | null>(null)

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt)
      setResult('copied')
    } catch {
      field.current?.focus()
      field.current?.select()
      setResult('manual')
    }
  }

  return (
    <section className="n-install-prompt" aria-labelledby="install-with-agent">
      <h3 id="install-with-agent">{copy.heading}</h3>
      <textarea ref={field} readOnly aria-labelledby="install-with-agent" rows={6} value={prompt} />
      <div className="n-actions">
        <button className="n-btn" type="button" onClick={copyPrompt}>
          <FontAwesomeIcon icon={result === 'copied' ? faCheck : faCopy} />
          {copy.copy}
        </button>
        <span role="status">{result && copy[result]}</span>
      </div>
    </section>
  )
}
