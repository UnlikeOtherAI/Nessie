// Admin (Vite) resolves the API base URL from build-time env. This is the
// single web-specific seam; @nessie/client-core stays env-agnostic and has the
// base URL injected by the host (here).
export const getBaseUrl = (): string => {
  const configuredBaseUrl = import.meta.env?.VITE_API_BASE_URL?.trim()
  return configuredBaseUrl ? configuredBaseUrl.replace(/\/$/, '') : ''
}
