import { mkdir } from 'node:fs/promises'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { runChecklistProofs } from './checklist-run.mjs'
import { runDetailsProofs } from './details-run.mjs'
import { runEpicProofs } from './epics-run.mjs'
import { runTypeProofs } from './types-run.mjs'
import { runEditingProofs } from './editing-run.mjs'
import { runAttachmentProofs } from './attachments-run.mjs'
import { runBoardWorkProofs } from './board-work-run.mjs'
import { runPhoneProofs } from './phone-run.mjs'
import { runWorkStateProofs } from './work-states-run.mjs'
import { SHOTS, calls, open, routeBytes, settled, shot, uploads } from './dialog-fixture.mjs'

// One entry point and order for all physical desktop/phone task-dialog proofs.
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(SHOTS, { recursive: true })
  await runDetailsProofs({ browser, calls, open, routeBytes, settled, shot,
    failNextDocument: () => { uploads.documentFail = true } })
  const desktop = await browser.newContext({ viewport: { height: 1100, width: 1440 } })
  await routeBytes(desktop)

  await runEditingProofs({ desktop, browser })
  await runAttachmentProofs({ desktop })
  await runBoardWorkProofs({ desktop })
  await desktop.close()
  await runPhoneProofs({ browser })
  await runWorkStateProofs({ browser })
  // 40–44 — ticket types: Board → Settings → Types and the dialog's Type field.
  await runTypeProofs({ browser, calls, open, routeBytes, settled, shot })

  // 45–49 — epics: an epic's tickets, and a ticket's Epic field.
  await runEpicProofs({ browser, routeBytes, settled, shot })

  const checklistContext = await browser.newContext({ viewport: { height: 1100, width: 1440 } })
  await routeBytes(checklistContext)
  const checklistPage = await checklistContext.newPage()
  await runChecklistProofs({ page: checklistPage, base: `${ADMIN_URL}/e2e/task-dialog/index.html`, shot })
  await checklistContext.close()

  console.log(`Task dialog proofs passed: ${SHOTS}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
