// Stand-in for web_search when the agent has no built-in search: DuckDuckGo's HTML page, ten results.
import { BROWSER_UA, decodeEntities, failureReason, htmlToText, parseArgs, usageExit } from './lib.mjs'

const usage = 'node web-search.mjs "<query>"'
const args = parseArgs(process.argv.slice(2), usage, { positionals: 1 })
const query = args._[0].trim()
if (!query) usageExit(usage, 'the query is empty')

const attribute = (tag, name) => {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'iu').exec(tag)
  return match ? decodeEntities(match[1] ?? match[2]) : null
}

const realAddress = (href) => {
  try {
    const parsed = new URL(href, 'https://duckduckgo.com')
    return parsed.searchParams.get('uddg') ?? parsed.href
  } catch {
    return href
  }
}

const parseResults = (html) => {
  const anchors = [...html.matchAll(/<a\b[^>]*class\s*=\s*["'][^"']*\bresult__a\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/giu)]
  return anchors.slice(0, 10).map((anchor, index) => {
    const end = anchors[index + 1]?.index ?? html.length
    const rest = html.slice(anchor.index + anchor[0].length, end)
    const snippet = /<(\w+)\b[^>]*class\s*=\s*["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/iu
      .exec(rest)
    const href = attribute(anchor[0].slice(0, anchor[0].indexOf('>') + 1), 'href') ?? ''
    return { title: htmlToText(anchor[1]), url: realAddress(href), snippet: snippet ? htmlToText(snippet[2]) : '' }
  })
}

try {
  const response = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    headers: { 'user-agent': BROWSER_UA, accept: 'text/html' }, signal: AbortSignal.timeout(30_000),
  })
  const results = response.ok ? parseResults(await response.text()) : []
  if (!results.length) console.log('no results (or the search service refused the request)')
  else console.log(results.map(({ title, url, snippet }, index) => `${index + 1}. ${title}\n   ${url}\n   ${snippet}`)
    .join('\n'))
} catch (error) {
  console.log(`search failed: ${failureReason(error)}`)
}
