const exactScriptSource = (token, path, resolve) => {
  try {
    const url = new URL(token)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash
      && resolve(token) === path
  } catch { return false }
}

/** Inline only verified classic runtime assets already allowed by the frame's own policy. */
export const prepareReleaseFrame = (document, resources, resolve) => {
  const policies = [...document.querySelectorAll('meta[http-equiv]')]
    .filter(node => node.httpEquiv.toLowerCase() === 'content-security-policy')
  for (const script of document.querySelectorAll('script[src]')) {
    if (script.type && script.type !== 'text/javascript' && script.type !== 'application/javascript') continue
    const path = resolve(script.getAttribute('src'))
    if (!path || !/\.m?js$/.test(path)) continue
    const directives = policies.map(policy => policy.content.split(';').map(part => part.trim().split(/\s+/)))
    const allowed = directives.every(rules => {
      const rule = rules.find(parts => parts[0] === 'script-src') ?? rules.find(parts => parts[0] === 'default-src')
      if (!rule) return true
      const validNonce = /^[a-zA-Z0-9+/_-]+={0,2}$/.test(script.nonce)
      return validNonce && rule.includes("'nonce-" + script.nonce + "'") || !rule.includes("'strict-dynamic'")
        && rule.some(token => exactScriptSource(token, path, resolve))
    })
    if (!allowed) continue
    const nonce = globalThis.__nessieNativeAdminCachePolicy?.nonce ?? crypto.randomUUID()
    for (const [index, rules] of directives.entries()) {
      const rule = rules.find(parts => parts[0] === 'script-src')
      if (rule) rule.push("'nonce-" + nonce + "'")
      else {
        const fallback = rules.find(parts => parts[0] === 'default-src')
        if (fallback) rules.push(['script-src', ...fallback.slice(1), "'nonce-" + nonce + "'"])
      }
      policies[index].content = rules.map(parts => parts.join(' ')).join('; ')
    }
    script.removeAttribute('src')
    script.setAttribute('nonce', nonce)
    script.textContent = new TextDecoder().decode(resources.get(path).bytes).replace(/<\/script/gi, '<\\/script')
  }
}

/** Browser nonce hiding must not erase source nonces during document serialization. */
export const serializeReleaseDocument = document => {
  const nonces = []
  for (const node of document.querySelectorAll('[nonce]')) {
    const value = node.nonce || node.getAttribute('nonce')
    const marker = 'data-nessie-nonce-' + crypto.randomUUID()
    node.removeAttribute('nonce'); node.setAttribute(marker, '')
    nonces.push([marker, value])
  }
  let html = document.documentElement.outerHTML
  for (const [marker, value] of nonces) {
    const escaped = value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
    html = html.replace(marker + '=""', 'nonce="' + escaped + '"')
  }
  return html
}
