import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { assertAdvertisedCoverage } from './assert-advertised-coverage.mjs'
import { describeHitTestFailure, runHitTestRegressions } from './hit-test-regressions.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const evidence = process.env.SITE_AGENT_CAPABILITIES_EVIDENCE_DIR
const requireNative = process.env.SITE_AGENT_NATIVE_WEBMCP === '1'
if (!evidence || !process.env.CHROMIUM_PATH) throw new Error('Set SITE_AGENT_CAPABILITIES_EVIDENCE_DIR and CHROMIUM_PATH.')
const where = relative(resolve(root, '../..'), resolve(evidence))
if (!where || (!where.startsWith('..') && !isAbsolute(where))) throw new Error('Evidence must be outside the worktree.')
await mkdir(evidence, { recursive: true })
const server = await createServer({ configFile: false, root, appType: 'custom', logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, hmr: false } })
server.middlewares.use((request, response, next) => {
  if (!request.url.startsWith('/src/') && !request.url.startsWith('/e2e/') && !request.url.startsWith('/@')) {
    response.setHeader('content-type', 'text/html')
    response.end('<!doctype html><html lang="en"><title>SDK capability evaluation</title><style>'
      + 'body{font:16px system-ui;margin:24px}label{display:block;margin:8px 0}button{margin:6px;padding:8px}'
      + 'input,select,[contenteditable]{padding:6px;border:1px solid #aaa}tr{cursor:pointer}main{max-width:700px}'
      + '</style><main></main><div id="semantic-owner">Canvas selection owner</div>'
      + '<script type="module" src="/e2e/capabilities/fixture.ts"></script></html>'); return
  }
  next()
})
let browser
const receipts = []
try {
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true,
    args: requireNative ? ['--enable-features=WebMCP,WebMCPTesting'] : [] })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 1100 } })
    const errors = []
    const coverage = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(origin)
    await page.waitForFunction(() => window.capabilitiesFixture)
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.rootTag()), 'BODY',
      'Lease mutation coverage uses the default foreground host root')
    if (requireNative) assert.equal(await page.evaluate(() => window.capabilitiesFixture.nativeAvailable), true,
      'Native-only verification must never substitute the synthetic document API')
    const inspect = () => page.evaluate(() => window.capabilitiesFixture.tools.inspect())
    const inspectWithCoverage = () => page.evaluate(async () => {
      const snapshot = await window.capabilitiesFixture.tools.inspect()
      return { snapshot, inventory: window.capabilitiesFixture.coverageInventory() }
    })
    const execute = (name, args) => page.evaluate(({ name, args }) => window.capabilitiesFixture.tools.execute(name, args), { name, args })
    const click = async (name) => {
      const snapshot = await inspect()
      const control = snapshot.value.controls.find((item) => item.name === name)
      assert.ok(control, `Visible control missing: ${name}`)
      const result = await execute('page_click', { ref: control.ref })
      let hitTest = ''
      if (result.status !== 'dispatched' && ['Advanced options', 'Sample item'].includes(name)) {
        const details = await describeHitTestFailure(page, name)
        hitTest = ` hit-test=${JSON.stringify(details)}`
      }
      assert.equal(result.status, 'dispatched', `${JSON.stringify(result)}${hitTest}`)
    }
    const fill = async (name, value, expected = 'dispatched') => {
      const snapshot = await inspect()
      const control = snapshot.value.controls.find((item) => item.name === name)
      assert.ok(control, `Visible field missing: ${name}`)
      const result = await execute('page_fill', { fields: [{ ref: control.ref, value }] })
      assert.equal(result.status, expected, JSON.stringify(result))
    }
    const listEvidence = await inspectWithCoverage()
    const list = listEvidence.snapshot
    assert.equal(list.value.capabilityStatus, 'ready')
    assert.ok(list.value.capabilities.some(({ name }) => name === 'record_patch'))
    assert.ok(list.value.capabilities.some(({ name }) => name === 'canvas_selection'))
    const listCoverage = await assertAdvertisedCoverage(page, list, 'list', listEvidence.inventory)
    assert.ok(listCoverage.excluded.disabled > 0, 'disabled controls are reported outside actionable coverage')
    coverage.push({ surface: 'list', ...listCoverage })
    let contextSnapshot = await inspect()
    let unmarkedAction = contextSnapshot.value.controls.find(({ name }) => name === 'Delete unmarked record')
    assert.ok(unmarkedAction, 'An unmarked nested record action is indexed')
    await page.evaluate(() => {
      document.querySelector('#unmarked-record-label').textContent = 'Unmarked record two'
    })
    assert.deepEqual(await execute('page_click', { ref: unmarkedAction.ref }),
      { status: 'failed', error: 'stale_target' },
      'An unmarked nested record label change retires the same button node ref')
    await page.evaluate(() => {
      document.querySelector('#unmarked-record-label').textContent = 'Unmarked record one'
    })
    contextSnapshot = await inspect()
    unmarkedAction = contextSnapshot.value.controls.find(({ name }) => name === 'Delete unmarked record')
    assert.ok(unmarkedAction, 'The unmarked record action has a fresh ref before focusing')
    await page.evaluate(() => window.capabilitiesFixture.replaceUnmarkedLabelOnFocus())
    assert.deepEqual(await execute('page_click', { ref: unmarkedAction.ref }),
      { status: 'failed', error: 'stale_target' },
      'A synchronous focus handler that replaces unmarked record context retires its click before dispatch')
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.getFocusReplacementClicks()), 0,
      'The reused record action does not dispatch after its focus handler changes context')
    assert.equal(await page.locator('#unmarked-record-label').textContent(), 'Unmarked record two')
    await page.evaluate(() => { document.querySelector('#unmarked-record-label').textContent = 'Unmarked record one' })
    contextSnapshot = await inspect()
    let rowAction = contextSnapshot.value.controls.find(({ name }) => name === 'Delete record')
    assert.ok(rowAction, 'The record action is indexed inside its row context')
    await page.evaluate(() => {
      document.querySelector('#lease-record-label').textContent = 'Reused for another record'
    })
    assert.deepEqual(await execute('page_click', { ref: rowAction.ref }),
      { status: 'failed', error: 'stale_target' },
      'An unchanged button cannot retain its ref after the surrounding record label changes')
    await page.evaluate(() => { document.querySelector('#lease-record-label').textContent = 'Lease context' })
    contextSnapshot = await inspect()
    rowAction = contextSnapshot.value.controls.find(({ name }) => name === 'Delete record')
    assert.ok(rowAction)
    await page.evaluate(() => {
      const action = document.querySelector('#lease-record-action')
      const destination = document.querySelector('#lease-other-row')
      const cell = document.createElement('td')
      cell.append(action)
      destination.append(cell)
    })
    assert.deepEqual(await execute('page_click', { ref: rowAction.ref }),
      { status: 'failed', error: 'stale_target' },
      'An unchanged button cannot retain its ref after moving to another record row')
    await page.evaluate(() => {
      const action = document.querySelector('#lease-record-action')
      const destination = document.querySelector('#lease-record-row td:last-child')
      destination.append(action)
    })
    const indexedMutation = await page.evaluate(() => window.capabilitiesFixture.inspectDuringIndexMutation())
    assert.equal(indexedMutation.status, 'failed',
      `A page mutation during async capability indexing cannot return a complete old snapshot: ${JSON.stringify(indexedMutation)}`)
    assert.ok(['page_changed', 'stale_capabilities'].includes(indexedMutation.error),
      `The concurrent scan reports a structured stale result: ${JSON.stringify(indexedMutation)}`)
    const indexedEvidence = await inspectWithCoverage()
    const afterIndexedMutation = indexedEvidence.snapshot
    assert.equal(afterIndexedMutation.status, 'observed')
    assert.ok(afterIndexedMutation.value.controls.some(({ name }) => name === 'Added during capability indexing'),
      'A fresh inspection sees the control added while the earlier capability index was pending')
    coverage.push({ surface: 'index-mutation',
      ...(await assertAdvertisedCoverage(page, afterIndexedMutation, 'index-mutation', indexedEvidence.inventory)) })
    const assistantMutationSnapshot = await inspect()
    const assistantMutationRef = assistantMutationSnapshot.value.controls.find(({ name }) => name === 'Lease action').ref
    await page.evaluate(() => window.capabilitiesFixture.beforeMutation('assistant'))
    assert.equal((await execute('page_click', { ref: assistantMutationRef })).status, 'dispatched',
      'Ignored assistant-shell insertion and attribute changes preserve a normal page-control ref')
    let transientAttributeSnapshot = await inspect()
    let transientAttributeRef = transientAttributeSnapshot.value.controls.find(({ name }) => name === 'Lease action').ref
    await page.evaluate(() => window.capabilitiesFixture.beforeMutation('attribute-noop'))
    assert.equal((await execute('page_click', { ref: transientAttributeRef })).status, 'dispatched',
      'A batched attribute set/remove with the same initial and final value does not stale the page ref')
    transientAttributeSnapshot = await inspect()
    transientAttributeRef = transientAttributeSnapshot.value.controls.find(({ name }) => name === 'Lease action').ref
    await page.evaluate(() => window.capabilitiesFixture.beforeMutation('attribute-change'))
    assert.deepEqual(await execute('page_click', { ref: transientAttributeRef }),
      { status: 'failed', error: 'stale_target' },
      'A real input name change remains a business mutation that retires the page ref')
    await page.evaluate(() => document.querySelector('#lease-field').removeAttribute('name'))
    let leaseSnapshot = await inspect()
    let leaseAction = leaseSnapshot.value.controls.find(({ name }) => name === 'Lease action')
    await page.evaluate(() => window.capabilitiesFixture.tickClock())
    assert.deepEqual(await execute('page_click', { ref: leaseAction.ref }),
      { status: 'failed', error: 'stale_target' },
      'A same-root clock update conservatively retires the unchanged button ref')
    leaseSnapshot = await inspect()
    leaseAction = leaseSnapshot.value.controls.find(({ name }) => name === 'Lease action')
    const clockAction = await execute('page_click', { ref: leaseAction.ref })
    assert.equal(clockAction.status, 'dispatched', 'A fresh button ref dispatches normally after the clock update')
    assert.equal(await page.locator('main').getAttribute('data-lease-action'), 'used')
    leaseSnapshot = await inspect()
    const leaseField = leaseSnapshot.value.controls.find(({ name }) => name === 'Lease field')
    await page.evaluate(() => window.capabilitiesFixture.tickClock())
    assert.deepEqual(await execute('page_fill', { fields: [{ ref: leaseField.ref, value: 'must stay stale' }] }),
      { status: 'failed', error: 'stale_target' },
      'A same-root clock update also retires an unchanged field ref')
    leaseSnapshot = await inspect()
    const freshLeaseField = leaseSnapshot.value.controls.find(({ name }) => name === 'Lease field')
    const clockFill = await execute('page_fill', { fields: [{ ref: freshLeaseField.ref, value: 'still current' }] })
    assert.equal(clockFill.status, 'dispatched', 'A fresh field ref dispatches normally after the clock update')
    assert.equal(await page.locator('#lease-field').inputValue(), 'still current')

    leaseSnapshot = await inspect()
    const checkboxRef = leaseSnapshot.value.controls.find(({ name }) => name === 'Lease checkbox').ref
    const inputRef = leaseSnapshot.value.controls.find(({ name }) => name === 'Lease input').ref
    const textareaRef = leaseSnapshot.value.controls.find(({ name }) => name === 'Lease textarea').ref
    const selectRef = leaseSnapshot.value.controls.find(({ name }) => name === 'Lease select').ref
    await page.evaluate(() => window.capabilitiesFixture.changeFormStateWithoutEvents())
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.getFormStateEvents()), 0,
      'The fixture changes live form properties without dispatching input/change events')
    assert.deepEqual(await execute('page_click', { ref: checkboxRef }),
      { status: 'failed', error: 'stale_target' }, 'Property-only checked/indeterminate changes retire the checkbox lease')
    assert.deepEqual(await execute('page_fill', { fields: [{ ref: inputRef, value: 'must remain stale' }] }),
      { status: 'failed', error: 'stale_target' }, 'A property-only input value change retires its lease')
    assert.deepEqual(await execute('page_fill', { fields: [{ ref: textareaRef, value: 'must remain stale' }] }),
      { status: 'failed', error: 'stale_target' }, 'A property-only textarea value change retires its lease')
    assert.deepEqual(await execute('page_select', { ref: selectRef, value: 'first' }),
      { status: 'failed', error: 'stale_target' }, 'A property-only select change retires its lease')

    leaseSnapshot = await inspect()
    leaseAction = leaseSnapshot.value.controls.find(({ name }) => name === 'Lease action')
    await page.evaluate(() => window.capabilitiesFixture.changeLeaseTarget())
    assert.deepEqual(await execute('page_click', { ref: leaseAction.ref }),
      { status: 'failed', error: 'stale_target' }, 'Changed target metadata retires its own lease')
    leaseSnapshot = await inspect()
    leaseAction = leaseSnapshot.value.controls.find(({ name }) => name === 'Changed lease action')
    await page.evaluate(() => window.capabilitiesFixture.disableLeaseTarget())
    assert.deepEqual(await execute('page_click', { ref: leaseAction.ref }),
      { status: 'failed', error: 'stale_target' }, 'A newly disabled target cannot use its observed lease')

    leaseSnapshot = await inspect()
    const privateField = leaseSnapshot.value.controls.find(({ name }) => name === 'Lease field')
    await page.evaluate(() => window.capabilitiesFixture.privatizeLeaseAncestor())
    assert.deepEqual(await execute('page_fill', { fields: [{ ref: privateField.ref, value: 'must stay private' }] }),
      { status: 'failed', error: 'stale_target' }, 'An ancestor becoming private retires its descendant lease')

    leaseSnapshot = await inspect()
    const interactionRef = leaseSnapshot.value.controls.find(({ name }) => name === 'Uncontrolled choice').ref
    await page.locator('[aria-label="Uncontrolled choice"]').click()
    assert.deepEqual(await execute('page_click', { ref: interactionRef }),
      { status: 'failed', error: 'stale_target' }, 'Human input explicitly retires previously observed refs')

    leaseSnapshot = await inspect()
    const rootRef = leaseSnapshot.value.controls.find(({ name }) => name === 'Open item options').ref
    await page.evaluate(() => window.capabilitiesFixture.coverPageWithDialog())
    assert.deepEqual(await execute('page_click', { ref: rootRef }),
      { status: 'failed', error: 'stale_target' }, 'A foreground-root change retires references to the covered page')
    await page.evaluate(() => window.capabilitiesFixture.closeForegroundRoot())

    leaseSnapshot = await inspect()
    const contextRef = leaseSnapshot.value.controls.find(({ name }) => name === 'Open item options').ref
    await page.evaluate(() => window.capabilitiesFixture.advanceContext())
    assert.deepEqual(await execute('page_click', { ref: contextRef }),
      { status: 'failed', error: 'stale_target' }, 'A page or auth context change retires prior control leases')

    leaseSnapshot = await inspect()
    const priorInspectRef = leaseSnapshot.value.controls.find(({ name }) => name === 'Open item options').ref
    assert.equal((await inspect()).status, 'observed')
    assert.deepEqual(await execute('page_click', { ref: priorInspectRef }),
      { status: 'failed', error: 'stale_target' }, 'A new inspection retires references from the previous snapshot')
    assert.deepEqual(await page.evaluate(() => window.capabilitiesFixture.inspectDuringMutation()),
      { status: 'failed', error: 'page_changed' }, 'A mutation during inspection is a structured concurrency failure')
    const assistantEpoch = await page.evaluate(() => window.capabilitiesFixture.getEpoch())
    await page.evaluate(() => window.capabilitiesFixture.setAssistantPanel(true))
    const assistantEvidence = await inspectWithCoverage()
    const withAssistant = assistantEvidence.snapshot
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.getEpoch()), assistantEpoch,
      'opening Help does not change the business-page lease')
    assert.ok(withAssistant.value.text.includes('Items'), 'Help does not replace the current-page root')
    assert.ok(!withAssistant.value.controls.some(({ name }) => name === 'Assistant private control'),
      'Help controls stay outside page inspection')
    coverage.push({ surface: 'assistant-open', ...(await assertAdvertisedCoverage(page, withAssistant, 'assistant-open', assistantEvidence.inventory)) })
    await page.evaluate(() => window.capabilitiesFixture.setAssistantPanel(false))
    for (const marker of ['TRANSPARENT_CONTROL_SENTINEL', 'TRANSPARENT_ANCESTOR_SENTINEL', 'TRANSPARENT_TEXT_SENTINEL']) {
      assert.ok(!JSON.stringify(list).includes(marker), marker)
    }
    for (const role of ['dialog', 'native-dialog', 'menu', 'listbox']) {
      const background = await inspect()
      const backgroundCapability = background.value.capabilities.find(({ name }) => name === 'record_patch')
      const beforeOpen = await page.evaluate(() => window.capabilitiesFixture.getEpoch())
      await page.evaluate((nextRole) => window.capabilitiesFixture.openForegroundRoot(nextRole), role)
      await page.waitForFunction((previous) => window.capabilitiesFixture.getEpoch() !== previous, beforeOpen)
      assert.equal((await execute('page_tool_execute', { ref: backgroundCapability.ref,
        capabilityFingerprint: background.value.capabilityFingerprint, arguments: { name: 'Background write' } })).status,
      'failed', `${role} opening retires page refs`)
      const foregroundEvidence = await inspectWithCoverage()
      const foreground = foregroundEvidence.snapshot
      const foregroundCoverage = await assertAdvertisedCoverage(page, foreground, role, foregroundEvidence.inventory)
      assert.ok(foregroundCoverage.excluded.covered > 0, `${role} reports covered controls separately`)
      coverage.push({ surface: role, ...foregroundCoverage })
      assert.ok(foreground.value.text.includes('Foreground'), `${role} is the inspected root`)
      assert.ok(!foreground.value.text.includes('Items'), `${role} hides the covered list`)
      assert.ok(!foreground.value.capabilities.some(({ name }) => name === 'canvas_selection'),
        `${role} excludes a WebMCP owner outside its root`)
      assert.ok(foreground.value.controls.some(({ name }) => name === 'Foreground action'))
      const foregroundCapability = foreground.value.capabilities.find(({ name }) => name === 'record_patch')
      const beforeClose = await page.evaluate(() => window.capabilitiesFixture.getEpoch())
      await page.evaluate(() => window.capabilitiesFixture.closeForegroundRoot())
      await page.waitForFunction((previous) => window.capabilitiesFixture.getEpoch() !== previous, beforeClose)
      assert.equal((await execute('page_tool_execute', { ref: foregroundCapability.ref,
        capabilityFingerprint: foreground.value.capabilityFingerprint, arguments: { name: 'Closed overlay write' } })).status,
      'failed', `${role} closing retires overlay refs`)
      const restoredEvidence = await inspectWithCoverage()
      const restored = restoredEvidence.snapshot
      coverage.push({ surface: `${role}-closed`, ...(await assertAdvertisedCoverage(page, restored, `${role}-closed`, restoredEvidence.inventory)) })
      assert.ok(restored.value.text.includes('Items'), `${role} close restores the page root`)
      assert.ok(restored.value.capabilities.some(({ name }) => name === 'canvas_selection'),
        `${role} close restores current-page capabilities`)
    }
    const overlayScenarios = [
      ['native-dialogs-open-forward', 'Native dialog second', 'Native dialog first'],
      ['native-dialogs-open-reverse', 'Native dialog first', 'Native dialog second'],
      ['nested-stacking-context', 'Nested context foreground', 'Nested child with large z'],
      ['popover-on-dialog', 'Top-layer popover foreground', 'Top-layer dialog covered'],
      ['popover-outside-modal', 'Modal dialog foreground', 'Sibling popover outside modal'],
      ['dialog-on-popover', 'Top-layer dialog foreground', 'Top-layer popover covered'],
    ]
    for (const [scenario, foregroundName, coveredName] of overlayScenarios) {
      const beforeOpen = await page.evaluate(() => window.capabilitiesFixture.getEpoch())
      await page.evaluate((name) => window.capabilitiesFixture.openOverlayStack(name), scenario)
      await page.waitForFunction((previous) => window.capabilitiesFixture.getEpoch() !== previous, beforeOpen)
      const foreground = await inspect()
      assert.equal(foreground.status, 'observed', `${scenario} has a single reliable foreground root`)
      assert.ok(foreground.value.text.includes(foregroundName), `${scenario} chooses the browser-painted foreground`)
      assert.ok(!foreground.value.text.includes(coveredName), `${scenario} never reads the covered overlay`)
      assert.ok(!foreground.value.text.includes('Items'), `${scenario} never falls back to the covered route`)
      assert.ok(foreground.value.controls.some(({ name }) => name === `${foregroundName} action`),
        `${scenario} exposes only its foreground action`)
      if (scenario.startsWith('native-dialogs-open-')) {
        assert.equal(await page.evaluate(() => document.elementFromPoint(35, 35)
          ?.closest('dialog[open]')?.getAttribute('aria-label')), foregroundName,
        `${scenario} agrees with Chrome's actual top-layer hit test`)
        const screenshot = await execute('page_screenshot', {})
        assert.equal(screenshot.status, 'observed', `${scenario} screenshot captures its foreground owner`)
        const foregroundPixel = await page.evaluate(async (dataUrl) => {
          const image = new Image()
          image.src = dataUrl
          await image.decode()
          const canvas = document.createElement('canvas')
          canvas.width = image.naturalWidth
          canvas.height = image.naturalHeight
          const context = canvas.getContext('2d')
          context.drawImage(image, 0, 0)
          return [...context.getImageData(35, 35, 1, 1).data]
        }, screenshot.value.dataUrl)
        if (foregroundName === 'Native dialog first') {
          assert.ok(foregroundPixel[1] > foregroundPixel[0] * 2,
            `${scenario} screenshot pixels come from the green first dialog`)
        } else {
          assert.ok(foregroundPixel[0] > foregroundPixel[1] * 2,
            `${scenario} screenshot pixels come from the red second dialog`)
        }
      }
      if (scenario === 'popover-outside-modal') {
        assert.equal(await page.evaluate(() => {
          const dialog = document.querySelector('dialog[open]')
          const modalPopover = document.querySelector('[aria-label="Sibling popover outside modal"]')
          return Boolean(dialog?.matches(':modal') && modalPopover && !dialog.contains(modalPopover))
        }), true, 'Chrome identifies an actual modal dialog and a sibling popover outside its subtree')
      }
      const beforeClose = await page.evaluate(() => window.capabilitiesFixture.getEpoch())
      await page.evaluate(() => window.capabilitiesFixture.closeForegroundRoot())
      await page.waitForFunction((previous) => window.capabilitiesFixture.getEpoch() !== previous, beforeClose)
      const restored = await inspect()
      assert.equal(restored.status, 'observed', `${scenario} closes to a reliable route root`)
      assert.ok(restored.value.text.includes('Items'), `${scenario} restores the current route`)
    }
    const beforeAmbiguous = await page.evaluate(() => window.capabilitiesFixture.getEpoch())
    await page.evaluate(() => window.capabilitiesFixture.openOverlayStack('ambiguous-overlays'))
    await page.waitForFunction((previous) => window.capabilitiesFixture.getEpoch() !== previous, beforeAmbiguous)
    assert.deepEqual(await page.evaluate(() => window.capabilitiesFixture.foregroundRoots()), [],
      'Disjoint foreground overlays have no evidence-backed winner, so root selection fails closed')
    const ambiguous = await inspect()
    assert.deepEqual(ambiguous, { status: 'failed', error: 'page_transition_pending' },
      'An ambiguous root never produces a page scan')
    assert.deepEqual(await execute('page_screenshot', {}),
      { status: 'unsupported', error: 'page_unavailable' },
      'An ambiguous overlay set never produces a screenshot')
    const beforeAmbiguousClose = await page.evaluate(() => window.capabilitiesFixture.getEpoch())
    await page.evaluate(() => window.capabilitiesFixture.closeForegroundRoot())
    await page.waitForFunction((previous) => window.capabilitiesFixture.getEpoch() !== previous, beforeAmbiguousClose)
    assert.ok((await inspect()).value.text.includes('Items'), 'Closing ambiguity restores the route observation')
    await runHitTestRegressions({ page, inspect, execute })
    await click('Advanced options')
    assert.equal(await page.locator('details').getAttribute('open'), '')
    await click('Sample item')
    const detailEvidence = await inspectWithCoverage()
    const detail = detailEvidence.snapshot
    coverage.push({ surface: 'detail', ...(await assertAdvertisedCoverage(page, detail, 'detail', detailEvidence.inventory)) })
    await click('Edit item')
    const editEvidence = await inspectWithCoverage()
    const edit = editEvidence.snapshot
    const editCoverage = await assertAdvertisedCoverage(page, edit, 'edit', editEvidence.inventory)
    assert.equal(editCoverage.excluded.fileInputs, 1, 'file input limitation is reported outside actionable coverage')
    assert.equal(editCoverage.excluded.unsupportedEditable, 1, 'unregistered contenteditable is reported separately')
    assert.ok(!edit.value.controls.find(({ name }) => name === 'Locked').operations.includes('fill'),
      'readonly fields do not advertise an operation the dispatcher must reject')
    coverage.push({ surface: 'edit', ...editCoverage })
    assert.ok(edit.value.gaps.includes('file_input'))
    for (const sentinel of ['PRIVATE_RICH_DRAFT_SENTINEL', 'UNREGISTERED_DRAFT_SENTINEL', 'SECRET_SENTINEL', 'private current value']) {
      assert.ok(!JSON.stringify(edit).includes(sentinel), sentinel)
    }
    await fill('Name', 'Edited item')
    assert.equal(await page.locator('#blur-state').innerText(), 'Draft committed on blur')
    for (const [label, value] of [['Due date', '2026-10-21'], ['Time', '12:45'], ['Month', '2026-10'], ['Week', '2026-W43'],
      ['Moment', '2026-10-21T12:45'], ['Count', '7'], ['Colour', '#123456'], ['Scale', '23']]) await fill(label, value)
    await fill('Locked', 'Cannot replace', 'failed')
    await fill('Description', '**Edited draft**')
    assert.equal(await page.locator('[aria-label="Description"]').innerText(), '**Edited draft**')
    const selected = await inspect()
    assert.equal((await execute('page_select', { ref: selected.value.controls.find(({ name }) => name === 'Queue').ref, value: 'later' })).status, 'dispatched')
    assert.equal(await page.locator('select').first().inputValue(), 'later')
    let optionSnapshot = await inspect()
    let longSelect = optionSnapshot.value.controls.find(({ name }) => name === 'Long selector')
    assert.deepEqual(longSelect.optionsPage, { offset: 0, total: 46, nextOffset: 20, truncated: true })
    const selectFingerprint = optionSnapshot.value.capabilityFingerprint
    for (const offset of [20, 40]) {
      const previousRef = longSelect.ref
      optionSnapshot = await execute('page_inspect', { selectRef: previousRef, optionOffset: offset })
      assert.equal(optionSnapshot.status, 'observed')
      assert.equal(optionSnapshot.value.capabilityFingerprint, selectFingerprint)
      longSelect = optionSnapshot.value.controls.find(({ name }) => name === 'Long selector')
      assert.notEqual(longSelect.ref, previousRef)
      assert.equal(longSelect.optionsPage.offset, offset)
      assert.ok(!JSON.stringify(optionSnapshot).includes('HIDDEN_OPTION_SENTINEL'))
      assert.ok(!JSON.stringify(optionSnapshot).includes('PRIVATE_OPTION_SENTINEL'))
    }
    assert.ok(longSelect.options.some(({ name }) => name === 'Choice 44'))
    assert.equal(longSelect.options.find(({ value }) => value === 'disabled-choice').disabled, true)
    assert.equal((await execute('page_select', { ref: longSelect.ref, value: 'disabled-choice' })).status, 'failed')
    assert.equal((await execute('page_select', { ref: longSelect.ref, value: 'choice-44' })).status, 'dispatched')
    assert.equal(await page.locator('#long-select').inputValue(), 'choice-44')
    await click('Enabled'); assert.equal(await page.locator('[role="switch"]').getAttribute('aria-checked'), 'true')
    await click('Details tab'); assert.equal(await page.locator('main').getAttribute('data-tab'), 'details')
    await click('Actions')
    const menuEvidence = await inspectWithCoverage()
    const menu = menuEvidence.snapshot
    assert.equal(menu.status, 'observed', `Foreground menu inspection completes after root transition: ${JSON.stringify(menu)}`)
    assert.ok(menu.value.controls.some(({ name, role }) => name === 'Archive draft' && role === 'menuitem'),
      'inspection waits for the foreground menu entrance animation before declaring the index complete')
    coverage.push({ surface: 'menu', ...(await assertAdvertisedCoverage(page, menu, 'menu', menuEvidence.inventory)) })
    await click('Archive draft')
    await page.screenshot({ path: resolve(evidence, `edit-controls-${width}.png`) })
    await click('Save item'); assert.equal(await page.locator('main p').innerText(), 'Edited item')
    await click('Back to list')
    const first = await inspect()
    const native = first.value.capabilities.find(({ name }) => name === 'record_patch')
    const oldEpoch = await page.evaluate(() => window.capabilitiesFixture.getEpoch())
    await page.evaluate(() => window.capabilitiesFixture.registerRecord(2))
    assert.notEqual(await page.evaluate(() => window.capabilitiesFixture.getEpoch()), oldEpoch)
    assert.equal((await execute('page_tool_execute', {
      ref: native.ref, capabilityFingerprint: first.value.capabilityFingerprint, arguments: { name: 'Stale write' },
    })).status, 'failed')
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.getNativeCalls()), 0)
    const changed = await inspect()
    assert.notEqual(changed.value.capabilityFingerprint, first.value.capabilityFingerprint)
    const current = changed.value.capabilities.find(({ name }) => name === 'record_patch')
    assert.equal((await execute('page_tool_execute', {
      ref: current.ref, capabilityFingerprint: changed.value.capabilityFingerprint, arguments: { name: 7 },
    })).status, 'failed')
    const fresh = await inspect()
    assert.equal((await execute('page_tool_execute', { ref: fresh.value.capabilities.find(({ name }) => name === 'record_patch').ref,
      capabilityFingerprint: fresh.value.capabilityFingerprint, arguments: { name: 'Native edited item' } })).status, 'dispatched')
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.getNativeCalls()), 1)
    const assistantLease = await inspect()
    await page.evaluate(() => window.capabilitiesFixture.beforeMutation('assistant'))
    assert.equal((await execute('page_tool_execute', {
      ref: assistantLease.value.capabilities.find(({ name }) => name === 'record_patch').ref,
      capabilityFingerprint: assistantLease.value.capabilityFingerprint, arguments: { name: 'Assistant did not stale action' },
    })).status, 'dispatched')
    const businessLease = await inspect()
    await page.evaluate(() => window.capabilitiesFixture.beforeMutation('business'))
    assert.equal((await execute('page_tool_execute', {
      ref: businessLease.value.capabilities.find(({ name }) => name === 'record_patch').ref,
      capabilityFingerprint: businessLease.value.capabilityFingerprint, arguments: { name: 'Must not change' },
    })).status, 'failed')
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.getNativeCalls()), 2)
    const interactionLease = await inspect()
    await page.evaluate(() => window.capabilitiesFixture.beforeMutation('interaction'))
    assert.equal((await execute('page_tool_execute', {
      ref: interactionLease.value.capabilities.find(({ name }) => name === 'record_patch').ref,
      capabilityFingerprint: interactionLease.value.capabilityFingerprint, arguments: { name: 'Must not change after input' },
    })).status, 'failed')
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.getNativeCalls()), 2)
    assert.ok((await page.evaluate(() => window.capabilitiesFixture.nativeNames())).some((name) => name.includes('canvas_selection')))
    assert.equal((await page.evaluate(() => window.capabilitiesFixture.executePublished())).status, 'dispatched')
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.getLocalCalls()), 1)
    await page.evaluate(() => window.capabilitiesFixture.duplicateOwners())
    await page.waitForFunction(async () => {
      const fixture = window.capabilitiesFixture
      if ((await fixture.nativeNames()).filter((name) => name.includes('dashboard_inspect')).length !== 2) return false
      const epoch = fixture.getEpoch()
      await new Promise((resolve) => setTimeout(resolve, 50))
      return epoch === fixture.getEpoch()
    })
    const repeated = await inspect()
    const dashboards = repeated.value.capabilities.filter(({ name }) => name === 'dashboard_inspect')
    assert.equal(repeated.value.capabilityStatus, 'ready')
    assert.equal(dashboards.length, 2, 'The hidden third owner is excluded')
    assert.notEqual(dashboards[0].scope.ref, dashboards[1].scope.ref)
    for (const owner of [0, 1]) {
      const snapshot = await inspect()
      const tool = snapshot.value.capabilities.find((item) => item.name === 'dashboard_inspect' && item.scope.name === `Canvas owner ${owner}`)
      const result = await execute('page_tool_execute', { ref: tool.ref,
        capabilityFingerprint: snapshot.value.capabilityFingerprint, arguments: {} })
      assert.equal(result.status, 'dispatched'); assert.equal(result.value.owner, owner)
    }
    const oldLocal = await inspect()
    await page.evaluate(() => window.capabilitiesFixture.removeLocal())
    assert.equal((await execute('page_tool_execute', { ref: oldLocal.value.capabilities.find(({ name }) => name === 'canvas_selection').ref,
      capabilityFingerprint: oldLocal.value.capabilityFingerprint, arguments: {} })).status, 'failed')
    await page.screenshot({ path: resolve(evidence, `list-after-roundtrip-${width}.png`) })
    await page.evaluate(() => window.capabilitiesFixture.longPage())
    const longTop = await inspect()
    assert.equal(longTop.value.capabilityStatus, 'truncated')
    assert.ok(!longTop.value.controls.some(({ name }) => name === 'Distinct footer action'))
    for (let index = 0; index < 6; index++) {
      assert.equal((await execute('page_scroll', { direction: 'down', amount: 2000 })).status, 'dispatched')
      await page.waitForTimeout(20)
    }
    await click('Distinct footer action')
    assert.equal(await page.locator('main').getAttribute('data-footer-used'), 'true')
    await page.screenshot({ path: resolve(evidence, `long-list-footer-${width}.png`) })
    receipts.push({ width, nativeAvailable: await page.evaluate(() => window.capabilitiesFixture.nativeAvailable),
      coverage,
      listDetailEditList: true, inputTypes: 8, richDraftPrivate: true, nativeSchemaChange: true, staleExecutionRefused: true,
      semanticNativePublication: true, repeatedScopes: true, assistantLeaseRetained: true, businessMutationRefused: true,
      unrelatedMutationLeasePreserved: true, changedTargetRootInteractionRetired: true,
      longListFooterReachedByPageScroll: true, nativeSelectOptionPaging: true, errors })
    await page.evaluate(() => window.capabilitiesFixture.dispose())
    assert.deepEqual(errors, [])
    await page.close()
  }
  await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ sourceSha, browser: browser.version(), requireNative,
    note: requireNative ? 'Installed Chrome native WebMCP with testing flags; native getTools/executeTool/toolchange required, no substitute API.'
      : 'Synthetic current-draft WebMCP producer only if native API is absent; contract fallback fixture.',
    data: 'Synthetic page data; no model, login, billing, or customer data.', receipts }, null, 2))
  console.log('SDK capabilities: list/detail/edit/list, field owners, WebMCP refresh and native publication passed at 1280/390.')
} finally { await browser?.close(); await server.close() }
