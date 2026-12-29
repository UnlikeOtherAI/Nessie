import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { assertAdvertisedCoverage } from '../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkFolderRecovery } from './folder-recovery.mjs'
import { checkDoneRecovery } from './done-recovery.mjs'

const repo = resolve(import.meta.dirname, '../../..')
const output = resolve(process.env.SITE_AGENT_KNOWLEDGE_EVIDENCE_DIR
  ?? process.env.PROJECT_DOCS_SCREENSHOT_DIRECTORY
  ?? resolve(repo, '..', 'Nessie-artifacts/site-agent-app-audit-20261021/knowledge'))
const relativeEvidence = relative(repo, output)
assert.ok(isAbsolute(relativeEvidence) || relativeEvidence.startsWith('..'),
  'Knowledge Site Agent screenshots must live outside the worktree')
const statusOnly = process.env.PROJECT_DOCS_CASES === 'status'
assert.ok(!process.env.PROJECT_DOCS_CASES || statusOnly, 'Select status or leave PROJECT_DOCS_CASES unset')

// Tree and List are desktop layouts. On a phone every view preference opens
// the active folder as a single screen with its own creation controls.
const checkEmptyFolder = async (page, width, canWrite) => {
  if (width === 390) {
    const welcome = page.getByTestId('finder-folder-welcome').filter({ visible: true })
    await welcome.getByRole('heading', { name: 'No files yet', exact: true }).waitFor()
    const instruction = canWrite
      ? 'Choose files from your device to add them to this folder.'
      : 'You can view this folder, but cannot add files.'
    await welcome.getByText(instruction, { exact: true }).waitFor()
    if (canWrite) {
      for (const name of ['Choose files', 'New folder', 'New document', 'New website', 'New wireframe', 'New spreadsheet']) {
        const action = welcome.getByRole('button', { name, exact: true })
        await action.waitFor()
        assert.equal(await action.isEnabled(), true, `${name} is available in the writable phone folder`)
      }
    } else {
      assert.equal(await welcome.getByRole('button').count(), 0)
    }
    assert.equal(await welcome.getByText(/drop files?/i).count(), 0, 'touch instructions need no drop target')
  } else {
    const instruction = canWrite ? 'Nothing here yet. Use New to add a document.' : 'Nothing here yet.'
    await page.getByText(instruction, { exact: true }).waitFor()
  }
  assert.equal(await page.getByText(/drop a file/i).count(), 0)
  if (!canWrite) assert.equal(await page.getByText(/use New/i).count(), 0,
    'read-only emptiness never names an unavailable action')
}

await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', (error) => { errors.push(String(error)); console.error(String(error)) })
    const inspect = () => page.evaluate(() => window.__projectDocsFixture.pageTools.inspect())
    const execute = (name, args) => page.evaluate(({ name, args }) =>
      window.__projectDocsFixture.pageTools.execute(name, args), { name, args })
    const inventory = () => page.evaluate(() => {
      const roots = window.__projectDocsFixture.inventoryRoots()
      const visible = (element) => {
        const style = getComputedStyle(element)
        return element.isConnected
          && !element.closest('[hidden], [inert], [aria-hidden="true"], [data-nessie-private], [data-nessie-site-agent-ignore]')
          && element.getClientRects().length > 0
          && style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse'
          && Number(style.opacity) !== 0
      }
      const visibleText = (element) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        const parts = []
        let node
        while ((node = walker.nextNode()) && parts.length < 100) {
          const parent = node.parentElement
          if (parent && !parent.closest('script, style, template, input, textarea, select, option')
            && visible(parent)) parts.push(node.textContent ?? '')
        }
        return parts.join(' ')
      }
      const selector = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, '
        + '[role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], '
        + '[role="menuitemradio"], [role="checkbox"], [role="radio"], [role="option"], [role="combobox"], '
        + '[role="textbox"], [role="searchbox"], [role="slider"], [role="spinbutton"], [role="switch"], '
        + '[role="treeitem"], [contenteditable="true"]'
      const candidates = roots.flatMap((root) => [
        ...(root.matches(selector) ? [root] : []), ...root.querySelectorAll(selector),
      ])
      const supported = []
      const excluded = { unnamed: 0, disabled: 0, private: 0, unsupported: 0 }
      for (const element of [...new Set(candidates)]) {
        if (element.closest('[hidden], [inert], [aria-hidden="true"], [data-nessie-private], [data-nessie-site-agent-ignore]')) {
          excluded.private++; continue
        }
        if (!visible(element)) continue
        if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') {
          excluded.disabled++; continue
        }
        const type = element instanceof HTMLInputElement ? element.type : ''
        if (type === 'file' || type === 'password') { excluded.unsupported++; continue }
        const role = element.getAttribute('role') || (element instanceof HTMLAnchorElement ? 'link'
          : element instanceof HTMLButtonElement || element.tagName === 'SUMMARY' ? 'button'
            : element instanceof HTMLInputElement && type === 'checkbox' ? 'checkbox'
              : element instanceof HTMLInputElement && type === 'radio' ? 'radio'
                : element instanceof HTMLInputElement && type === 'range' ? 'slider'
                  : element instanceof HTMLInputElement && type === 'number' ? 'spinbutton'
                    : element instanceof HTMLInputElement ? 'textbox'
                      : element instanceof HTMLTextAreaElement ? 'textbox'
                        : element instanceof HTMLSelectElement ? 'combobox' : 'control')
        const labelled = element.getAttribute('aria-label')
          || element.getAttribute('aria-labelledby')?.split(/\s+/)
            .map((id) => document.getElementById(id)).filter((label) => label && visible(label))
            .map((label) => visibleText(label)).join(' ')
        const label = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
          || element instanceof HTMLSelectElement ? [...(element.labels ?? [])]
            .filter((item) => visible(item)).map((item) => visibleText(item)).join(' ')
            : ''
        const name = (labelled || label || visibleText(element)).replace(/\s+/g, ' ').trim().slice(0, 160)
        if (!name) { excluded.unnamed++; continue }
        const operations = element instanceof HTMLSelectElement ? ['click', 'select']
          : element instanceof HTMLTextAreaElement || element.isContentEditable ? ['click', 'fill']
            : element instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(type)
              ? ['fill'] : ['click']
        supported.push({ role, name, operations })
      }
      return { supported, excluded }
    })
    const checked = async (snapshot, label) => {
      try {
        return { label, ...(await assertAdvertisedCoverage(page, snapshot, label, inventory)) }
      } catch (error) {
        const current = await inventory()
        console.error(JSON.stringify({
          label,
          observed: snapshot.value.controls.map(({ ref, role, name, operations, disabled }) =>
            ({ ref, role, name, operations, disabled })),
          supported: current.supported,
          excluded: current.excluded,
          error: String(error),
        }).slice(0, 6000))
        throw error
      }
    }
    let currentView = 'initial'
    const toolControl = async (name, role, operation, occurrence = -1) => {
      const snapshot = await inspect()
      assert.equal(snapshot.status, 'observed', `${name}: current page was inspected`)
      await checked(snapshot, `${currentView}/${width}/${name}`)
      const matching = snapshot.value.controls.filter((control) => control.name === name
        && (!role || control.role === role) && control.operations?.includes(operation) && !control.disabled)
      const control = matching.at(occurrence)
      assert.ok(control, `No live ${operation} ref for ${role ?? 'control'} "${name}"`)
      return { snapshot, control }
    }
    const click = async (name, role, occurrence = -1) => {
      const { control } = await toolControl(name, role, 'click', occurrence)
      const result = await execute('page_click', { ref: control.ref })
      assert.equal(result.status, 'dispatched', `${name}: ${JSON.stringify(result)}`)
      return result
    }
    const fill = async (fields) => {
      let result
      for (const { name, value } of fields) {
        // Each edit can mutate the page root and retire refs for later fields.
        const snapshot = await inspect()
        await checked(snapshot, `${currentView}/${width}/editor-before-fill/${name}`)
        const control = snapshot.value.controls.find((item) => item.name === name && item.operations?.includes('fill'))
        assert.ok(control, `No live fill ref for "${name}"`)
        result = await execute('page_fill', { fields: [{ ref: control.ref, value }] })
        assert.equal(result.status, 'dispatched', `page_fill ${name}: ${JSON.stringify(result)}`)
      }
      return result
    }
    for (const view of statusOnly ? [] : ['columns', 'tree', 'list']) {
      currentView = view
      console.log(`Project Docs journey: ${view}, ${width}px`)
      const seal = view === 'columns' ? 'retry' : view === 'list' ? 'held' : ''
      await page.goto(`${ADMIN_URL}/e2e/project-docs/index.html?view=${view}&seal=${seal}`)
      assert.equal(await page.evaluate(() => window.__projectDocsFixture.contentAdmitted), true)
      const create = page.getByRole('button', { name: 'New', exact: true }).last()
      if (view === 'columns' || width === 390) await checkEmptyFolder(page, width, true)
      await create.waitFor()
      const beforeMenu = await inspect()
      await checked(beforeMenu, `${view}/${width}/new-menu-before`)
      await page.screenshot({ path: resolve(output, `new-menu-before-${view}-${width}.png`) })
      await click('New', 'button')
      await page.getByRole('menuitem', { name: 'Document', exact: true }).waitFor()
      await page.waitForFunction(async () => {
        const snapshot = await window.__projectDocsFixture.pageTools.inspect()
        return snapshot.status === 'observed' && snapshot.value.controls.some(control =>
          control.role === 'menuitem' && control.name === 'Folder' && control.operations?.includes('click'))
      }, { timeout: 5000 })
      assert.equal(await page.getByRole('menuitem', { name: 'Space…', exact: true }).count(), 0)
      const newMenu = await inspect()
      await checked(newMenu, `${view}/${width}/new-menu-open`)
      await page.screenshot({ path: resolve(output, `new-menu-open-${view}-${width}.png`) })
      await click('Document', 'menuitem')
      const title = page.getByLabel('Document title', { exact: true })
      await title.waitFor()
      await page.evaluate(() => window.__projectDocsFixture.settled())
      assert.equal(await title.evaluate((element) => element.closest('[inert]') === null), true,
        'settlement releases the editor only after its incoming layer becomes interactive')
      const titleValue = `Email approval decisions ${view} ${width}`
      const codeBlockText = [
        'export const approved = true',
        'const checklistLiteral = "- [ ] remains code";',
        'const htmlLiteral = "<script>literal</script>";',
      ].join('\n')
      const markdown = [
        '- [ ] Check the approval path',
        '- [x] Keep the receipt',
        '',
        '```javascript',
        ...codeBlockText.split('\n'),
        '```',
        '',
        '    - [ ] remains indented code',
        '',
        '<script>literal</script>',
      ].join('\n')
      const editorBefore = await inspect()
      await checked(editorBefore, `${view}/${width}/new-document-editor`)
      await page.screenshot({ path: resolve(output, `new-document-before-fill-${view}-${width}.png`) })
      await fill([{ name: 'Document title', value: titleValue }, { name: 'Document body', value: markdown }])
      const editorFilled = await inspect()
      await checked(editorFilled, `${view}/${width}/new-document-filled`)
      const editorCodeText = await page.locator('.kb-editor pre > code').first().textContent()
      assert.equal(editorCodeText, codeBlockText, 'live Tiptap code node keeps exact Markdown token text')
      await page.screenshot({ path: resolve(output, `new-document-after-fill-${view}-${width}.png`) })
      await click('Save as draft', 'button')
      await page.getByRole('heading', { name: titleValue, exact: true }).last().waitFor()
        .catch(async (error) => {
          await page.screenshot({ path: resolve(output, `failed-saved-${view}-${width}.png`) })
          console.error(await page.locator('body').innerText())
          console.error(await page.evaluate(() => ({ state: window.__projectDocsFixture,
            layers: [...document.querySelectorAll('[data-phone-navigation-layer]')]
              .map((layer) => [layer.dataset.phoneNavigationLayer, layer.dataset.phoneNavigationPathname]) })))
          throw error
        })
      const state = await page.evaluate(() => window.__projectDocsFixture)
      const creates = state.writes.filter((write) => write.path.endsWith('/pages'))
      assert.equal(creates.length, 1)
      assert.equal(creates[0].path, `/api/v1/knowledge/spaces/${state.spaceId}/pages`)
      assert.equal(creates[0].body.title, titleValue)
      assert.match(creates[0].body.body, /<ul>/, 'Markdown task items become a structured list')
      assert.match(creates[0].body.body, /☐ Check the approval path/)
      assert.match(creates[0].body.body, /☑ Keep the receipt/)
      assert.match(creates[0].body.body, /<pre><code/, 'fenced Markdown becomes a structured code block')
      assert.match(creates[0].body.body, /export const approved = true/)
      const savedCodeText = await page.evaluate((html) => new DOMParser()
        .parseFromString(html, 'text/html').querySelector('pre > code')?.textContent ?? null,
      creates[0].body.body)
      assert.equal(savedCodeText, codeBlockText, 'saved fenced code keeps exact bytes and line breaks')
      assert.match(creates[0].body.body, /- \[ \] remains code/)
      assert.match(creates[0].body.body, /- \[ \] remains indented code/)
      assert.match(creates[0].body.body, /&lt;script&gt;literal&lt;\/script&gt;/)
      assert.doesNotMatch(creates[0].body.body, /<script(?:\s|>)|```javascript|\[ \] Check the approval path/)
      assert.equal(state.reads.filter(path => path.includes('/page-creations/')).length, 2)
      assert.equal(state.writes.some((write) => write.path === '/api/v1/knowledge/spaces'), false)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      let readBack = state.pages.find((item) => item.title === titleValue)
      assert.ok(readBack, 'normal facade readback contains the new document')
      assert.equal(readBack.latestVersion?.body, creates[0].body.body, 'rendered readback matches the saved document')
      const reader = page.getByRole('document', { name: 'Document body', exact: true })
      const checkReader = async () => {
        await reader.getByText('☐ Check the approval path', { exact: true }).waitFor()
        await reader.getByText('☑ Keep the receipt', { exact: true }).waitFor()
        const block = reader.locator('pre > code').filter({ hasText: 'export const approved = true' })
        assert.equal(await block.textContent(), codeBlockText, 'the reader preserves the exact fenced code')
        assert.equal(await reader.getAttribute('contenteditable'), 'false')
        assert.equal(await page.getByRole('textbox', { name: 'Document body', exact: true }).count(), 0)
      }
      await checkReader()
      const saved = await inspect()
      await checked(saved, `${view}/${width}/saved-document-detail`)
      await page.screenshot({ path: resolve(output, `saved-document-detail-${view}-${width}.png`) })
      const commentComposer = await toolControl('Add a comment…', 'textbox', 'fill')
      assert.ok(commentComposer.control.ref, 'saved document exposes an accessible comment composer ref')
      await click('Edit document', 'button')
      await page.getByRole('textbox', { name: 'Document body', exact: true }).waitFor()
      assert.equal(await reader.count(), 0)
      const editBefore = await inspect()
      await checked(editBefore, `${view}/${width}/existing-document-editor`)
      await page.screenshot({ path: resolve(output, `existing-document-before-edit-${view}-${width}.png`) })
      const revisedMarkdown = `${markdown}\n\nEdited through the shared page editor.`
      await fill([{ name: 'Document body', value: revisedMarkdown }])
      await page.waitForFunction((pageId) => window.__projectDocsFixture.writes.some(write =>
        write.path === `/api/v1/knowledge/pages/${pageId}` && write.body.body?.includes('Edited through the shared page editor.')),
      readBack.id, { timeout: 15_000 })
      await page.screenshot({ path: resolve(output, `existing-document-after-edit-${view}-${width}.png`) })
      await click('Done', 'button')
      const later = 'Added while the previous version was saving.'
      if (seal) {
        const editable = page.getByRole('textbox', { name: 'Document body', exact: true })
        const done = disabled => page.getByRole('button', { name: 'Done', exact: true, disabled })
        await page.waitForFunction(() => window.__projectDocsFixture.writes.some(write => write.body.version === true))
        await done(true).waitFor()
        assert.equal(await editable.isVisible(), true, 'Done waits for the version before leaving')
        if (seal === 'held') await fill([{ name: 'Document body', value: `${revisedMarkdown}\n\n${later}` }])
        await page.evaluate(() => window.__projectDocsFixture.releaseSeal())
        if (seal === 'retry') {
          const failure = page.getByRole('alert').filter({ hasText: 'Couldn’t save.' })
          await failure.getByRole('button', { name: 'Retry', exact: true }).waitFor()
          assert.ok((await editable.innerText()).includes('Edited through the shared page editor.'))
          assert.equal(await page.evaluate(() => window.__projectDocsFixture.writes
            .filter(write => write.body.version === true).length), 1)
          await click('Retry', 'button')
        } else {
          await done(false).waitFor()
          await editable.getByText(later, { exact: true }).waitFor()
          await click('Done', 'button')
        }
      }
      await page.getByRole('heading', { name: titleValue, exact: true }).last().waitFor()
      await page.waitForFunction((pageId) => window.__projectDocsFixture.writes.some(write =>
        write.path === `/api/v1/knowledge/pages/${pageId}` && write.body.version === true), readBack.id, { timeout: 15_000 })
      const editedState = await page.evaluate(() => window.__projectDocsFixture)
      const edits = editedState.writes.filter(write => write.path === `/api/v1/knowledge/pages/${readBack.id}`)
      const versions = edits.filter(write => write.body.version === true)
      assert.equal(versions.length, seal ? 2 : 1)
      assert.equal(versions[0].ifMatch, String(edits.indexOf(versions[0])), 'seal uses the last accepted revision')
      if (seal === 'retry') assert.deepEqual(versions[1], versions[0], 'Retry sends the refused version unchanged')
      if (seal === 'held') {
        assert.equal(versions[0].body.body.includes(later), false)
        assert.ok(versions[1].body.body.includes(later))
        assert.equal(versions[1].ifMatch, String(edits.indexOf(versions[1])))
      }
      assert.ok(edits.length >= 2, 'editing and leaving the editor use the normal autosave and version-seal callbacks')
      assert.ok(edits.some(write => write.body.body?.includes('<pre><code')
        && write.body.body.includes('Edited through the shared page editor.')))
      readBack = editedState.pages.find(item => item.id === readBack.id)
      assert.ok(readBack?.latestVersion?.body.includes('<pre><code'))
      assert.ok(readBack.latestVersion.body.includes('Edited through the shared page editor.'),
        'the updated document is present in the normal facade readback')
      await checkReader()
      await reader.getByText('Edited through the shared page editor.', { exact: true }).waitFor()
      if (seal === 'held') await reader.getByText(later, { exact: true }).waitFor()
      const savedEdit = await inspect()
      await checked(savedEdit, `${view}/${width}/edited-document-detail`)
      await page.screenshot({ path: resolve(output, `edited-document-detail-${view}-${width}.png`) })
    }
    if (!statusOnly) await checkDoneRecovery(page, `${ADMIN_URL}/e2e/project-docs/index.html`)
    const footer = page.locator('[data-finder-status-bar]:visible')
    // QueryState names its list skeleton for assistive technology. Only the
    // desktop Finder also prints the loading text in a persistent footer.
    const loading = page.getByRole('status', { name: 'Loading documents…', exact: true })
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    const checkUnresolved = async () => {
      assert.equal(await page.getByRole('button', { name: 'New', exact: true }).count(), 0)
      assert.equal(await page.getByText('0 items', { exact: true }).count(), 0)
      assert.equal(await page.getByText('Nothing here yet.', { exact: false }).count(), 0)
      assert.equal(await page.getByTestId('finder-folder-welcome').count(), 0)
      if (width === 390) assert.equal(await footer.count(), 0)
    }
    await page.goto(`${ADMIN_URL}/e2e/project-docs/index.html?state=pending`)
    await page.waitForFunction(() => window.__projectDocsFixture?.writes
      .some(write => write.path.endsWith('/documents')))
    await page.locator('[data-phone-navigation-layer="current"]').waitFor()
    await loading.waitFor()
    assert.equal(await loading.getAttribute('aria-busy'), 'true')
    assert.equal(await loading.getAttribute('data-skeleton'), 'list')
    assert.equal(await retry.count(), 0)
    await checkUnresolved()
    if (width === 1280) {
      await footer.getByText('Loading documents…', { exact: true }).waitFor()
      assert.equal(await footer.getAttribute('aria-busy'), 'true')
    }
    await page.screenshot({ path: resolve(output, `ensure-pending-${width}.png`) })
    await page.evaluate(() => window.__projectDocsFixture.releaseEnsure())
    await page.getByRole('button', { name: 'New', exact: true }).last().waitFor()
    await checkEmptyFolder(page, width, true)
    assert.equal(await loading.count(), 0)
    if (width === 1280) await footer.getByText('0 items', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `ensure-empty-${width}.png`) })
    await page.goto(`${ADMIN_URL}/e2e/project-docs/index.html?state=error&folder=held&rename=retry`)
    const failure = page.getByText('Couldn’t load these documents.', { exact: false })
    await failure.waitFor()
    await retry.waitFor()
    assert.equal(await retry.isEnabled(), true)
    assert.equal(await loading.count(), 0)
    await checkUnresolved()
    if (width === 1280) {
      await footer.getByText('Couldn’t load your documents.', { exact: true }).waitFor()
      assert.equal(await footer.getAttribute('aria-busy'), 'false')
    }
    await page.screenshot({ path: resolve(output, `retry-${width}.png`) })
    await retry.click()
    await page.getByRole('button', { name: 'New', exact: true }).last().waitFor()
    await page.waitForFunction(() => {
      const { reads, spaceId } = window.__projectDocsFixture
      return reads.includes(`/api/v1/knowledge/spaces/${spaceId}/page-summaries`)
    })
    assert.equal(await page.evaluate(() => {
      const { writes, projectId } = window.__projectDocsFixture
      return writes.filter(write => write.path === `/api/v1/knowledge/projects/${projectId}/documents`).length
    }), 2, 'Retry resolves the same project folder once after the failed request')
    await checkEmptyFolder(page, width, true)
    assert.equal(await retry.count(), 0)
    assert.equal(await failure.count(), 0)
    assert.equal(await loading.count(), 0)
    if (width === 1280) await footer.getByText('0 items', { exact: true }).waitFor()
    await checkFolderRecovery(page, width, `${ADMIN_URL}/e2e/project-docs/index.html`)
    await page.goto(`${ADMIN_URL}/e2e/project-docs/index.html?state=readonly`)
    await page.getByRole('heading', { name: 'Email decisions', exact: true }).first().waitFor()
    assert.equal(await page.getByRole('button', { name: 'New', exact: true }).count(), 0)
    await checkEmptyFolder(page, width, false)
    await page.screenshot({ path: resolve(output, `readonly-${width}.png`) })
    assert.deepEqual(errors, [])
    await context.close()
  }
  const verified = statusOnly ? 'initial pending, empty, error/retry and read-only'
    : 'creation, canonical destination, read-only and retry'
  console.log(`Project Docs ${verified} passed: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
