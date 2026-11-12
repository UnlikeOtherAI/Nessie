import { API_URL } from './config.mjs'
import { readBootstrapToken } from './servers.mjs'

// Local-only fixtures use the product's one-time bootstrap on a fresh database
// and the localhost dev-login once that database has an owner.
export const signInLocalOwner = async (apiServer, owner) => {
  const bootstrapToken = readBootstrapToken(apiServer)
  const path = bootstrapToken ? '/api/auth/bootstrap' : '/api/auth/dev-login'
  const response = await fetch(`${API_URL}${path}`, bootstrapToken ? {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...owner, bootstrapToken }),
  } : {})
  if (!response.ok) throw new Error(`Local fixture sign-in ${path} returned HTTP ${response.status}`)
  const payload = await response.json()
  if (typeof payload.data?.token !== 'string') throw new Error('Local fixture sign-in returned no token')
  return { origin: bootstrapToken ? 'bootstrap' : 'dev-login', token: payload.data.token }
}
