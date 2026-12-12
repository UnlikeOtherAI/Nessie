// Stand-in for Nessie's web_fetch and http_fetch. A failure is printed, not thrown: the caller is an agent.
import { BROWSER_UA, cut, failureReason, htmlToText, parseArgs, usageExit } from './lib.mjs'

const usage = 'node web-fetch.mjs [--raw] [--post \'<json>\'] <url>'
const args = parseArgs(process.argv.slice(2), usage, { flags: ['raw'], options: ['post'], positionals: 1 })
const [url] = args._
if (!/^https?:\/\//iu.test(url)) usageExit(usage, 'the address must start with http:// or https://')
if (args.post !== undefined) {
  try {
    JSON.parse(args.post)
  } catch {
    usageExit(usage, '--post needs a JSON body')
  }
}

try {
  const response = await fetch(url, {
    method: args.post === undefined ? 'GET' : 'POST',
    headers: { 'user-agent': BROWSER_UA, accept: args.raw ? '*/*' : 'text/html,application/xhtml+xml,*/*;q=0.8',
      ...(args.post === undefined ? {} : { 'content-type': 'application/json' }) },
    body: args.post,
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
  })
  const body = await response.text()
  if (!response.ok) console.log(`fetch failed: HTTP ${response.status} ${response.statusText}`.trim())
  if (args.raw) console.log(cut(body, 12_000))
  else console.log(cut(htmlToText(body), 4_000))
} catch (error) {
  console.log(`fetch failed: ${failureReason(error)}`)
}
