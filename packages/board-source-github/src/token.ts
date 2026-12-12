import { SourceAuthError, SourceCredentialRejectedError, type ApiKeyMethod } from '@nessie/board-sources'
import { GITHUB_ALLOWED_HOSTS, GITHUB_API_HOST, type GitHubTransport } from './http.js'

/** A personal token uses the same encrypted connection and authority path as OAuth. */
export const createGitHubTokenAuth = (http: GitHubTransport): ApiKeyMethod => ({
  form: {
    createUrl: 'https://github.com/settings/tokens',
    createLabel: 'GitHub token settings',
    fields: [{ key: 'token', label: 'Personal access token', kind: 'secret',
      help: 'Use a classic token with repo, read:project and read:org scopes. ' +
        'Repository webhooks also need admin:repo_hook; otherwise Nessie checks for updates periodically.' }],
  },
  verify: async (values) => {
    const token = (values.token ?? '').trim()
    if (!token) throw new SourceCredentialRejectedError('GITHUB_TOKEN_MISSING', 'Paste your GitHub token')
    let me: { id: number }
    try {
      me = await http.json<{ id: number }>({
        url: `https://${GITHUB_API_HOST}/user`, allowedHosts: GITHUB_ALLOWED_HOSTS,
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json',
          'user-agent': 'nessie-board-source', 'x-github-api-version': '2022-11-28' },
      })
    } catch (error) {
      if (error instanceof SourceAuthError) {
        throw new SourceCredentialRejectedError('GITHUB_TOKEN_REJECTED', 'GitHub did not accept that token')
      }
      throw error
    }
    if (!Number.isSafeInteger(me.id) || me.id <= 0) {
      throw new SourceCredentialRejectedError('GITHUB_ACCOUNT_MISSING', 'GitHub did not identify the account')
    }
    // GitHub does not return the token's scopes in this response; do not invent grants.
    return { externalAccountId: String(me.id), externalTenantId: '',
      credential: { accessToken: token, scopes: [] }, grantedScopes: [] }
  },
})
