# Clients–Finance verification environment

Read-only preparation completed on 8 November 2026. Maxis is reachable through the existing Git SSH client and documented IPv4 fallback. No build, install, compiler, database suite, development server or browser was started. No acceptance case was exercised, no screenshot was captured, and all 117 central cases remain unchecked.

## Ownership and source

| Item | Verified value |
| --- | --- |
| Worker host | Minis |
| Owned worktree | C:\Users\ondre\.t3\worktrees\Nessie\t3-b1342a5a |
| Worker branch | t3/finance-verification-environment |
| Clean initial revision | 802a91497cda6111eaefcaee78974f288d3742fe |
| Initialised local executor pin | 7939fa6b156cd010541181f07a9f81eea91a9660 |
| Coordinator | T3 thread d8c3be83-f7ba-4336-ad26-a89c2cff7ecf |
| Integration branch | t3/client-finance-discovery |
| Owned change | This report only; no runtime/export/interface change |

Git ls-remote confirmed that the integration branch was published at the exact base. The Maxis primary checkout, C:\Users\ondre\Projects\Nessie, was at fb8e7bf570c6b24706d88ebfc86517765ef3ba50 on main, with modified executor and untracked .codex/. Its existing remote-tracking integration ref was older, and the exact base object was absent. It was inspected only: no fetch, pull, switch, submodule update, install or other mutation was performed there.

The coordinator explicitly owns provisioning a separate Maxis verification worktree. This worker created none. Its eventual clean path/revision/dependency readiness must be recorded before capture; this report does not claim a ready remote checkout.

Sources read: this checkout's AGENTS.md; all seven requested Clients–Finance plan documents; testing, dev-ports, local-state, pull-request-screenshots and clients-crm-records standards; focused-gates and its photo-and-crm guide; Finance/CRM testing guides; and the actual fixture, launcher and Vite source. Copy follows the [Unslop skill](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md), blob 354fe6c1020d41673b3615a80cd2da2f74339f18.

## Supported Maxis access

The local shell tool fails before execution: Access is denied, OS error 5. The supported Node REPL fallback can use node:fs/promises and promisified node:child_process.execFile with an explicit owned cwd.

| Probe | Observed outcome |
| --- | --- |
| PATH ssh -V | Exit 255, empty stdout/stderr |
| C:\Windows\System32\OpenSSH\ssh.exe -V | Exit 255, empty stdout/stderr |
| C:\Program Files\Git\usr\bin\ssh.exe -V | OpenSSH_10.3p1, OpenSSL 3.5.6 |
| Git SSH to ondre@Maxis.local | Bounded 12-second process deadline expired without output |
| Node DNS lookup of Maxis.local | IPv6 fe80::26fa:cb1:714b:42ff |
| Git SSH to ondre@192.168.1.90 | Success; hostname Maxis, existing strict host-key trust retained |

This is an executable/DNS-route workaround. The Windows OpenSSH failure was not repaired or diagnosed beyond these probes. It is not evidence that Maxis is offline.

Reproduce the supported transport from the Node REPL:

~~~javascript
var { execFile } = await import('node:child_process')
var { promisify } = await import('node:util')
var exec = promisify(execFile)
var result = await exec('C:\\Program Files\\Git\\usr\\bin\\ssh.exe', [
  '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
  '-o', 'ConnectTimeout=5', 'ondre@192.168.1.90', 'hostname',
], { cwd: 'C:\\Users\\ondre\\.t3\\worktrees\\Nessie\\t3-b1342a5a',
  windowsHide: true, timeout: 15000 })
console.log(result.stdout.trim())
~~~

Remote commands use PowerShell syntax. Do not wrap them in POSIX shell syntax or relax host-key checking. Pass script text as one execFile argument; never interpolate credentials into it.

T3 environment links were available here: Maxis environment 1de35965-79cc-425f-af08-0e7b70d7b0b7 reported reachable with approval-required access. No remote shell tool appeared in the T3 tool catalogue; linked metadata alone does not establish command execution. No new thread or delegate was created.

## Capacity, listeners and tools

The first successful Maxis probe reported 32 logical CPUs, 125.6 GiB physical RAM, 15.4 GiB free and 50% CPU. At 00:39:30 UTC it reported 11.6 GiB free and 22% CPU. At 00:34:34 UTC there were 74 Node processes, no chrome/msedge processes and one Hyper-V vmwp process. A running VM is not proof that its Linux-specific tests are idle.

At 00:35:24 UTC, Get-NetTCPConnection found zero listeners across 4318, 5432, 5454, 5455, 55432, 56454, 56455, 57454 and 57455 on Maxis. This is a timestamped observation, not a reservation. Recheck immediately before use. Do not use another session's announced ports 5894/5895 or database 55772.

| Prerequisite | Observed on Maxis |
| --- | --- |
| Node | v24.19.0, C:\Program Files\nodejs\node.exe |
| Global pnpm.cmd | 10.12.4; repository requires 10.22.0 |
| pnpm.ps1 | Blocked by PowerShell execution policy; use the existing .cmd launcher without changing policy |
| Corepack | 0.35.0; not used to download or install anything |
| Git | 2.55.0.windows.5 |
| GitHub CLI | 2.102.0, C:\Users\ondre\.local\bin\gh.exe |
| ripgrep | 15.2.0 |
| Google Chrome | 156.0.8078.80, C:\Program Files\Google\Chrome\Application\chrome.exe |
| Cached Chromium | C:\Users\ondre\AppData\Local\ms-playwright\chromium-1248\chrome-win64\chrome.exe exists; not launched |
| Dependency installation | Primary checkout has neither root nor admin node_modules; this worker's Minis checkout also has neither |
| Durable artifact parents | D:\BuildArtifacts\nessie and C:\Users\ondre\.nessie\testing exist |
| Durable ordinary file store | C:\Users\ondre\.nessie\storage exists; not read or modified |
| Database tools | No psql, pg_isready or docker on the SSH command path; native PostgreSQL processes exist at other tasks' paths |

Existing PostgreSQL processes include a durable tool installation at D:\BuildArtifacts\nessie\fullsend-postgres-20261028\tools\pgsql\bin and other task-specific installations. No cluster, credentials, owner or suitability was established. Do not adopt them or infer a shared database from process existence.

Minis fallback inventory at 00:39:30 UTC: Node v24.17.0, 16 logical CPUs, 93.8 GiB RAM, 21.4 GiB free, installed Chrome and a Playwright cache. This is potential local fallback capacity only. Dependencies are absent in the owned checkout; no workload was authorised there. Maxis remains reachable and is the default host.

## ChatterBox and resources

No ChatterBox tools were exposed directly. Existing official installation:

- CLI: C:\Users\ondre\.chaterbox\runtime\4318754\dist\cli.js.
- Codex MCP wrapper: C:\Users\ondre\.chaterbox\codex-mcp.cmd.
- Config: C:\Users\ondre\.chaterbox\connection.json, used in place; no credential contents copied or printed.
- Hub: http://127.0.0.1:4318 on Minis.
- Resources board: brd_9550c64b-6494-4fea-a315-9e3000d62a4d, Resources — Minis.

CLI help and worker/coordinator guidance ran successfully. The MCP wrapper could not initialise because this process has no provider-supplied CODEX_THREAD_ID. Direct installed MCP startup reported: “Provide --native-session or a provider-supplied session environment variable”. A T3 thread ID is not substituted for the native identity. Thus board_register, board_help over MCP, directed pending-inbox reads and resource posting remain unperformed. No peer/session/general-feed read was used to find a substitute identity.

The installed Client API supports viewer-authenticated read operations independently of session registration. Using the existing viewer credential in memory, this worker called only boards with query Resources and messages with the exact board_id, pending:false, limit:10. No general board history, sibling transcript, mutation or registration was accessed. The latest ten entries included:

| Resource evidence | Implication |
| --- | --- |
| msg_cc9f9fee-a341-4ed4-b18f-bfda52261e83, 00:21:18.924 UTC | Maxis Computers work announced one Turbo job followed by a browser journey on 5894/5895; isolated DB 55772 retained |
| msg_742a5da1-2a98-48b5-bdfc-550bd259e49a | Signed executor producer announced Maxis MSI and a bounded Fedora build; no completion for that producer appeared in this ten-entry window |

The Resources board records announcements, not live locks. Capacity and task completion must be rechecked. The intended reservation is one headless Chromium process plus one Vite fixture server, sequential pages, no standalone compiler, package install, DB or full sweep. The coordinator must post/release it under its actual registered identity. No reservation is held by this worker.

Repeat the read-only resource check from Node without exposing credentials:

~~~javascript
var { readFile } = await import('node:fs/promises')
var { Client } = await import('file:///C:/Users/ondre/.chaterbox/runtime/4318754/dist/client.js')
var config = JSON.parse(await readFile('C:/Users/ondre/.chaterbox/connection.json', 'utf8'))
var board = new Client(config.board_url, config.viewer_token)
console.log(await board.call('messages', {
  board_id: 'brd_9550c64b-6494-4fea-a315-9e3000d62a4d', pending: false, limit: 10,
}))
~~~

## Baseline capture prerequisites

No baseline image exists from this worker. The six planned image paths below are outputs to create later, not evidence already produced.

1. Coordinator provisions and verifies its own clean Maxis worktree at exact base 802a91497cda6111eaefcaee78974f288d3742fe through committed Git. Never pull/switch the dirty primary checkout.
2. Verify the executor pin and initialise only that owned worktree's submodule when needed. Confirm the pinned pnpm 10.22.0 and installed frozen dependencies before the browser reservation. An install needs its own reservation; it is not part of the capture command.
3. Use the existing NESSIE_UI_CATALOG_E2E_FIXTURE source-alias mode. Vite aliases client-core, schemas, executor-protocol, billing-statement-protocol and screen-bar to this checkout's source. This avoids requesting a production admin build. It does not guarantee all lazy workspace exports exist: fail on missing artifacts; do not silently compile or link another checkout's dependencies.
4. Recheck host RAM/CPU, concurrent Fedora work, Resources messages and ports. Reserve only one browser and one server. Candidate API/admin ports are 56454/56455; the capture does not start an API.
5. Store evidence under D:\BuildArtifacts\nessie\clients-finance-build\<revision>\before (or after), outside all worktrees. Use a fresh run directory if that directory already contains evidence.
6. Keep all fixture HTTP responses controlled. No real CRM/SSO/provider credentials or customer data are needed. Finance captures must have zero backend reads; CRM captures use intercepted responses, not live authority.

From the coordinator's clean worktree, after those prerequisites and reservation:

~~~powershell
$env:NESSIE_API_PORT = '56454'
$env:NESSIE_ADMIN_PORT = '56455'
$env:NAV_E2E_API_PORT = '56454'
$env:NAV_E2E_ADMIN_PORT = '56455'
$env:NAV_E2E_ADMIN_MODE = 'dev'
$env:NAV_E2E_HEADED = '0'
$env:NESSIE_UI_CATALOG_E2E_FIXTURE = '1'
$env:CHROMIUM_PATH = 'C:\Users\ondre\AppData\Local\ms-playwright\chromium-1248\chrome-win64\chrome.exe'
$env:FINANCE_SOURCE_REVISION = '802a91497cda6111eaefcaee78974f288d3742fe'
$env:CF_CAPTURE_PHASE = 'before'
$env:FINANCE_EVIDENCE_DIR = "D:\BuildArtifacts\nessie\clients-finance-build\$env:FINANCE_SOURCE_REVISION\before"
~~~

The following is a capture-only handoff snippet, syntax-checked but not browser-executed. Pipe it to node --input-type=module using a PowerShell single-quoted here-string. It imports existing fixture modules, starts one strict-port Vite server and one headless browser, and closes both in finally. Vite's ordinary on-demand transforms remain part of serving the fixture; no standalone compiler is launched. It captures only Finance home and business/person Details at 1280×900 and 390×900. Finance phone home is its contextual menu; desktop home is Overview. CRM business entry is the existing Businesses list link; person Details uses the existing person route and section control.

~~~powershell
@'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
assert.equal(revision, process.env.FINANCE_SOURCE_REVISION)
assert.equal(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim(), '')
const output = process.env.FINANCE_EVIDENCE_DIR
assert.ok(output && isAbsolute(output))
const distance = relative(process.cwd(), output)
assert.ok(isAbsolute(distance) || distance === '..' || distance.startsWith('..' + sep))
const phase = process.env.CF_CAPTURE_PHASE ?? 'before'
assert.ok(['before', 'after'].includes(phase))
await mkdir(dirname(output), { recursive: true })
await mkdir(output)
const { startFinanceMockServer } = await import('./admin/e2e/finance-mock/server.mjs')
const { launchBrowser } = await import('./admin/e2e/navigation/lib/browser.mjs')
const { ADMIN_URL } = await import('./admin/e2e/navigation/lib/config.mjs')
const { createPersonFixture } = await import('./admin/e2e/crm-person/fixtures.mjs')
const server = await startFinanceMockServer()
let browser
const captures = []
try {
  const health = await fetch(ADMIN_URL)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    for (const kind of ['finance', 'crm']) {
      const fixture = kind === 'crm' ? createPersonFixture() : null
      const context = await browser.newContext({ viewport: { width, height: 900 },
        locale: 'en-GB', colorScheme: 'light', reducedMotion: 'reduce' })
      try {
        const errors = [], blocked = [], mutations = [], apiReads = [], heartbeats = []
        await context.addInitScript(() => {
          localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
          class QuietWebSocket extends EventTarget {
            static OPEN = 1; readyState = 1; close() {} send() {}
          }
          window.WebSocket = QuietWebSocket
        })
        await context.route('**/*', async (route, request) => {
          const url = new URL(request.url())
          if (url.origin !== ADMIN_URL) {
            blocked.push(url.origin); return route.abort()
          }
          if (!url.pathname.startsWith('/api/')) return route.continue()
          if (fixture && request.method() === 'POST'
            && ['/api/presence/heartbeat', '/api/push-surfaces/heartbeat'].includes(url.pathname)) {
            heartbeats.push(url.pathname)
            return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: {} }) })
          }
          if (!['GET', 'HEAD'].includes(request.method())) {
            mutations.push({ method: request.method(), path: url.pathname }); return route.abort()
          }
          apiReads.push(url.pathname)
          if (fixture && (url.pathname.endsWith('/watch') || url.pathname.endsWith('/watch/targets'))) {
            return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data:
              url.pathname.endsWith('/targets') ? { agentIds: [] } : { watch: null } }) })
          }
          if (fixture && url.pathname === '/api/comms/outreach/batches') {
            return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data:
              { rows: [], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 } } }) })
          }
          if (fixture) return fixture.respond(route, request)
          return route.abort()
        })
        const page = await context.newPage()
        page.setDefaultTimeout(60_000)
        page.on('pageerror', error => errors.push(String(error)))
        const take = async state => {
          await page.evaluate(() => document.fonts.ready)
          const broken = await page.locator('img').evaluateAll(async images => {
            await Promise.all(images.map(image => image.decode().catch(() => undefined)))
            return images.filter(image => !image.naturalWidth).map(image => image.alt)
          })
          assert.deepEqual(broken, [])
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false)
          const theme = await page.evaluate(() => document.documentElement.dataset.theme)
          assert.equal(theme, 'nessie')
          const file = phase + '-' + state + '-' + width + '.png'
          await page.screenshot({ path: resolve(output, file), fullPage: true, animations: 'disabled' })
          captures.push({ file, width, height: 900, theme, locale: 'en-GB', url: page.url(), state })
        }
        if (kind === 'finance') {
          await page.goto(ADMIN_URL + '/e2e/finance-mock/index.html?entry=menu&screen=overview&theme=nessie',
            { waitUntil: 'domcontentloaded', timeout: 180_000 })
          if (width === 390) await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor()
          else {
            await page.locator('[data-finance-screen="overview"]').waitFor()
            await page.getByRole('button', { name: 'Add receipt', exact: true }).waitFor()
            await page.locator('[data-finance-node]').first().waitFor()
          }
          await take('finance-home')
          assert.deepEqual(apiReads, [])
        } else {
          await page.goto(ADMIN_URL + '/comms/businesses', { waitUntil: 'domcontentloaded', timeout: 180_000 })
          await page.getByRole('heading', { name: 'Businesses', exact: true }).waitFor()
          await page.getByRole('link', { name: /^Harbour Workshop/ }).click()
          await page.getByRole('heading', { name: 'Harbour Workshop', exact: true }).waitFor()
          await page.getByLabel('Turnover', { exact: true }).waitFor()
          await take('crm-business-details')
          await page.goto(ADMIN_URL + '/comms/customers/deepcrm/' + fixture.ids.team + '/record-1',
            { waitUntil: 'domcontentloaded', timeout: 180_000 })
          await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
          const tab = page.getByRole('tab', { name: 'Details', exact: true })
          const menu = page.getByRole('button', { name: 'Record sections', exact: true })
          await tab.or(menu).waitFor()
          if (await tab.isVisible()) await tab.click()
          else { await menu.click(); await page.getByRole('option', { name: 'Details', exact: true }).click() }
          await page.getByLabel('Job title', { exact: true }).waitFor()
          await take('crm-person-details')
          assert.equal(fixture.calls.length, 0)
        }
        assert.deepEqual(errors, [])
        assert.deepEqual(blocked, [])
        assert.deepEqual(mutations, [])
      } finally { await context.close() }
    }
  }
  await writeFile(resolve(output, 'capture.json'), JSON.stringify({ revision,
    host: 'Maxis', phase, fixtureOnly: true, captures }, null, 2))
} finally {
  if (browser) await browser.close()
  await server.close()
}
'@ | node --input-type=module
if ($LASTEXITCODE -ne 0) { throw 'Baseline capture failed; inspect the failure before retrying.' }
~~~

Expected files: before-finance-home-{1280,390}.png, before-crm-business-details-{1280,390}.png, before-crm-person-details-{1280,390}.png, and capture.json. The manifest records revision, host, fixture boundary, route, state, theme, locale and viewport. The script asserts theme nessie, decoded images, no page errors/overflow/external requests/API mutations, zero Finance API reads and zero CRM writes. These are planned assertions, not passed results.

After implementation is committed, rerun against its clean exact revision with phase after and a separate directory, preserving matching fixture state, theme and viewport. New live pages with no base equivalent get an explicit “No prior equivalent” Before cell. The coordinator embeds only visibly changed states side by side in its single final PR using gh --attach; this worker creates no PR. See the [screenshot standard](../../standards/pull-request-screenshots.md).

## Existing checks for later reservations

All commands below exist at the pinned base. They are inventory, not executed coverage. Run from the coordinator-owned worktree using the pinned pnpm.cmd. Keep each server on the fixed port pair for its lifecycle.

| Command | Scope and caveat |
| --- | --- |
| node admin/scripts/finance-mock-source.mjs --check | Fictional inventory/source parity only |
| pnpm.cmd lint:translations | All supported locale keys/copy completeness |
| pnpm.cmd lint:navigation-surfaces | Navigation declarations, prerequisites and action gates |
| pnpm.cmd --filter @nessie/admin test:e2e:finance-mock | Full 547-screen desktop/phone inventory plus journeys; outside the first reservation |
| node admin/e2e/finance-mock/entry-run.mjs | Real desktop/phone/native-bridge doorways with intercepted shell reads; also captures navigation, so not the requested capture-only baseline |
| pnpm.cmd --filter @nessie/admin test:e2e:crm-records | Real router/components, controlled HubSpot/DeepCRM HTTP; writes only to fixtures |
| pnpm.cmd --filter @nessie/admin test:e2e:crm-profiles | Profile controls, relations, schema recovery; wider fixture coverage |
| pnpm.cmd --filter @nessie/admin test:e2e:crm-person | Person Overview/Details, timeline/follow-ups/doorways; fixture-only |

FINANCE_EVIDENCE_DIR and FINANCE_SOURCE_REVISION control Finance artifacts and revision. CRM_SHOTS_DIR, CRM_PROFILE_SHOTS_DIR and CRM_PERSON_SHOTS_DIR must point outside worktrees; CRM_PERSON_SOURCE_REVISION records the person-suite revision. CRM_PROFILE_WIDTHS=1280,390 and CRM_PERSON_WIDTHS=1280,390 select matching widths.

FINANCE_SCREENS=overview restricts only the screenshot loop: run.mjs still calls verifyFinanceJourneys. It is not a six-image capture mode or a bounded replacement for the full journey suite. No test:e2e:clients-finance exists at this base; the implementation verifier must add its owned gate before citing it.

When later source changes need package tests, use [focused gates](../../testing/focused-gates.md), the actual package scripts and Turbo. For existing CRM provider/profile scope:

~~~powershell
# Only after a separate dependency/build/DB reservation and a migrated disposable DB:
# DATABASE_URL is supplied securely by the coordinator; never echo it.
if (-not $env:DATABASE_URL) { throw 'A dedicated migrated DATABASE_URL is required.' }
$env:TZ = 'UTC'
$env:TURBO_FORCE = 'true'
pnpm.cmd exec turbo run test:crm-profiles test:customer-imports test:hubspot-sync --filter=@nessie/api --concurrency=1
~~~

Worker/global-poller suites need a separate exclusive database and the documented worker-before-API/isolated-runner ordering. Hosted tests additionally use the existing deterministic encryption fixture from CI, never copied credentials. Verify zero unexpected DB skips. Do not run bare package tests against stale dist output.

For future native-Finance persistence tests, reserve a dedicated loopback Postgres instance/database with durable cluster and logs under D:\BuildArtifacts\nessie\clients-finance-build\postgres\<reservation-id> and file bytes under the same external reservation root. Reserve its port separately after a listener check; no DB port is allocated here. Do not reset the ordinary local database or reuse another task's database. The ordinary local install keeps its named Docker volume/shared ~/.nessie/storage contract; isolated test data must never migrate into that install.

## Evidence and remaining limits

Actually exercised: owned checkout/branch/base/status; Git SSH version and strict-trust Maxis hostname; bounded failed Windows/DNS probes; remote load/tool/file/listener metadata; official ChatterBox help and scoped viewer Resources reads; capture-snippet JavaScript syntax. Documentation verification results are recorded below after execution.

Not exercised: browser launch, baseline captures, dependency install or workspace builds, API health, DB migration/tests, CRM/Finance user flows, real selected-team/UOA/DeepCRM permissions, physical native wrappers, financial/provider writes, tax jurisdiction behavior or learned-model admission. Fixture images would not prove live CRM/SSO even after capture.

No product capability, source standard, build pipeline or public interface changed. The central acceptance register and build-progress.md are untouched. The jurisdiction/default-currency question remains outside this environment task.

## Scoped documentation checks

- Passed on Minis: git diff --cached --check.
- Passed: node scripts/lint-local-state-paths.mjs (4 anchored definitions, 1 regenerated fixture exemption).
- Passed: node scripts/lint-no-screenshots.mjs (80 existing product images in allowed folders).
- Passed: node --input-type=module --check for the capture snippet through stdin; this checks syntax only.
- Blocked: node scripts/lint-markdown-structure.mjs reports docs/testing/focused-gates.md at 1001 lines, limit 1000. Git show at the exact initial base confirms the same 1001 lines; this worker did not edit it. The coordinator must route/split that central guide in its owned integration work before a green root lint can be claimed. This report stays below the cap.

## Coordinator capture composition correction

The coordinator installed the frozen admin dependency subset and exercised the proposed capture composition on Maxis. The narrower record fixture did not cover watch and task reads made by the current person surface. The composition above now uses the existing complete person fixture and its nested task responses, with the established read-only watch/target responses. Failed attempts remain external and are not complete capture evidence. Record final manifest/revision in build-progress.md after a successful run.

## Executed coordinator baseline

On Maxis, exact base 802a91497cda6111eaefcaee78974f288d3742fe produced the four visually inspected CRM Details captures and Finance phone menu in external before-run5. Its desktop Finance image still showed loading and is excluded. A corrected Add receipt/rendered-node readiness check produced the visually inspected desktop Finance image in before-desktop-finance-verified. All six valid images use theme nessie, en-GB, height 900 and widths 1280/390. The script handles existing operational heartbeat fixture responses separately and admits no customer/financial mutation. These controlled component/router captures establish the base appearance only; they are not live SSO/CRM or product acceptance. Both browser reservations ended and listeners closed.
