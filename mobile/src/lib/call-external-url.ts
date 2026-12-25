type CallExternalUrlConfig = {
  jitsiDomain: string
}

const jitsiOrigin = (domain: string): string | null => {
  try {
    const parsed = new URL(`https://${domain.trim()}`)
    if (
      parsed.protocol !== 'https:'
      || !parsed.hostname
      || parsed.username
      || parsed.password
      || parsed.pathname !== '/'
      || parsed.search
      || parsed.hash
    ) return null
    return parsed.origin
  } catch {
    return null
  }
}

export const callProviderOrigins = ({ jitsiDomain }: CallExternalUrlConfig): ReadonlySet<string> => {
  const origins = new Set(['https://meet.google.com', 'https://teams.microsoft.com'])
  const configuredJitsiOrigin = jitsiOrigin(jitsiDomain)
  if (configuredJitsiOrigin) origins.add(configuredJitsiOrigin)
  return origins
}

/** The native shell trusts only its own configured provider origins. */
export const isAllowedCallExternalUrl = (
  value: string,
  config: CallExternalUrlConfig,
): boolean => {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' && callProviderOrigins(config).has(parsed.origin)
  } catch {
    return false
  }
}

type OpenUrl = (url: string) => Promise<unknown>

// The only email destination offered by Admin. Keep arbitrary recipients and
// prefilled messages out of the command.
export const openShellExternalUrl = (url: string, config: CallExternalUrlConfig, openUrl: OpenUrl): boolean =>
  url === 'mailto:support@nessie.works'
    ? launchExternalUrl(url, openUrl)
    : openAllowedCallExternalUrl(url, config, openUrl)

/** Open an allowlisted call URL without exposing arbitrary URL launching to the caller. */
export const openAllowedCallExternalUrl = (
  url: string,
  config: CallExternalUrlConfig,
  openUrl: OpenUrl,
): boolean => {
  if (!isAllowedCallExternalUrl(url, config)) {
    console.warn('[mobile] blocked non-allowlisted external call URL')
    return false
  }
  return launchExternalUrl(url, openUrl)
}

function launchExternalUrl(url: string, openUrl: OpenUrl): boolean {
  try {
    void openUrl(url).catch(() => {
      console.warn('[mobile] could not open allowlisted external URL')
    })
  } catch {
    console.warn('[mobile] could not open allowlisted external URL')
  }
  return true
}
