import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdir, writeFile, appendFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
const side = process.env.CRM_REVIEW_SIDE === 'before' ? 'before' : 'after'
const dir = process.env.CRM_FINAL_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'crm-final', side)
const fixed = side === 'after' ? '1' : '0'
Object.assign(process.env, { CRM_SETUP_EXPECT_FIXED: fixed, CRM_SETUP_CONTEXT: '0',
  CRM_SETUP_EXPECT_CONTEXT: fixed, CRM_SETUP_INCLUDE_CONTEXT: fixed, CRM_SETUP_FINAL: '1',
  CRM_MAPPING_EXPECT_FIXED: fixed, CRM_HOURS_EXPECT_READABLE: fixed, CRM_HOURS_COMPANY: '0',
  CRM_CREATE_EXPECT_FIXED: fixed, CRM_SETUP_SHOTS_DIR: dir, CRM_MAPPING_SHOTS_DIR: dir,
  CRM_HOURS_SHOTS_DIR: dir, CRM_CREATE_SHOTS_DIR: dir })
await mkdir(dir, { recursive: true })
const log = join(dir, 'run.log')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
await writeFile(log, `Revision ${revision}; side ${side}; actual router, headless HTTP fixtures\n`)
const admin = await startAdmin()
try {
  const html = await fetch(adminUrl).then(response => response.text())
  assert(html.includes('@vite/client'))
  const browser = withShellBoot(await chromium.launch(
    { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
  try { await warmAdmin(browser, '/comms/businesses') } finally { await browser.close() }
  for (const name of ['hours-readback', 'setup-review', 'mapping-errors', 'create-recovery']) {
    const code = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [`admin/e2e/crm-records/${name}.mjs`],
        { env: process.env, windowsHide: true })
      let output = ''
      for (const pipe of [child.stdout, child.stderr]) pipe.on('data', chunk => {
        output += chunk; process.stdout.write(chunk)
      })
      child.on('error', reject)
      child.on('close', async status => {
        await appendFile(log, `${name} exit ${status}\n${output}`)
        resolve(status)
      })
    })
    assert.equal(code, 0, name)
  }
} finally { await admin.stop() }
