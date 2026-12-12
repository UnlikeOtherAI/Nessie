import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { documentDetail, documentForm, documentsFinder } from './documents-run.mjs'
import { internalEventDetail, internalEventForm } from './internal-events-run.mjs'
import { socialCommentForm } from './social-comments-run.mjs'
import { machineAccess } from './machine-access-run.mjs'
import { triggerPage } from './trigger-page-run.mjs'
import {
  SHOTS,
  VIEWPORTS,
  assertNoSidewaysScroll,
  openDialog,
  openPage,
  posted,
  settled,
} from './helpers.mjs'

/**
 * The Triggers editor and the board's and the Finder's doorways, rendered
 * (docs/plans/2026-09-23-ticket-driven-agents/verification.md). A pure fixture
 * over a stubbed ApiClient: the real `TriggerEditorDialog`,
 * `TriggerTypePicker`, `KanbanBoard`, `TriggerDetail` and `ProjectDocsTab`, no
 * database.
 *
 * What it pins (docs/standards/ticket-work.md):
 * - the picker offers the five released types and, for an agent, "Ticket
 *   change" and "Document change"; a workflow target is offered neither;
 * - opened from an agent's own Triggers panel or a workflow's page, the editor
 *   is locked to that agent or workflow: no target kind, no agent or workflow
 *   to choose, the description naming it, and the create posting to it; a
 *   conversation's panel starts on that conversation's channel;
 * - the Personal Assistant's panel says its triggers are the reader's own,
 *   and its editor offers the five released types only and the reader's own
 *   PA conversation as the one channel (docs/standards/personal-assistant-tools.md);
 * - a ticket trigger's editor: public project channels only, and why; the
 *   board and its columns picked, not typed; a server refusal on the field it
 *   names (a second trigger on a column that already starts work); and the
 *   typed config a corrected create posts, with the quiet wake's minutes (T3);
 * - the board: each ticket's type mark on its card and its line,
 *   "Moving here starts work: <agent>" on the start-work column,
 *   the agent's avatar and state dot on the cards it works, and the column
 *   menu's "Start work with an agent…", which opens the editor prefilled;
 * - a ticket trigger's page: its board and columns by name, and each delivery
 *   saying what was decided and why — a reminder and a quiet wake included —
 *   and its quiet wake;
 * - the document half (`documents-run.mjs`): a document trigger's form, a
 *   refusal on the space field, the typed create payload, its page, and the
 *   project's Documents — review badges from one read per folder, and the row
 *   menu's "Tell an agent when this changes…", which opens the editor
 *   prefilled with its type fixed;
 * - the Machine access section (`machine-access-run.mjs`): every state, where
 *   a card still out is after a reload, the author's setup form and its
 *   refusals, the one card and its review, and End; and a run the binder bound
 *   no machine to, in words;
 * - the ticket trigger's real page (`trigger-page-run.mjs`): an owner's edit
 *   that would pause live machine access says so above Save and after it, and
 *   the trigger's author, not an owner, reads the page with no controls;
 * - an internal event (`internal-events-run.mjs`): "What happens" offering
 *   the finance example by label and "Another event (advanced)", its form, a
 *   refusal on its field, the arm it posts, and its trigger's page.
 *
 * Every state is shot at 1280 and 390 px under e2e/screenshots/agent-triggers/.
 */

const AGENT_ID = '60000000-0000-4000-8000-000000000001'
const CHANNEL_ID = '60000000-0000-4000-8000-000000000002'
const LEADS_ID = '60000000-0000-4000-8000-000000000005'
const INSTALLATION = '60000000-0000-4000-8000-000000000040'
const PA_ID = '60000000-0000-4000-8000-000000000050'
const PA_DM = '60000000-0000-4000-8000-000000000051'
const BOARD = '60000000-0000-4000-8000-000000000012'
const BACKLOG = '60000000-0000-4000-8000-000000000013'
const DOING = '60000000-0000-4000-8000-000000000014'
const REVIEW = '60000000-0000-4000-8000-000000000015'
const DONE = '60000000-0000-4000-8000-000000000016'
const WORKFLOW_TYPES = ['manual', 'scheduled', 'interval', 'webhook', 'event']
const AGENT_TYPES = [...WORKFLOW_TYPES, 'ticket_changed', 'document_changed']
const AGENT_LABELS = ['Manual', 'Schedule', 'Interval', 'Webhook', 'Event', 'Ticket change', 'Document change']
const AGENT_ONLY = /ticket_changed|document_changed|Ticket change|Document change/

const radioValues = (dialog) => dialog.getByRole('group', { name: 'Trigger type' })
  .locator('input[type="radio"]')
  .evaluateAll((nodes) => nodes.map((node) => node.value))

const assertOffersReleasedTypes = async (dialog, label) => {
  const picker = dialog.getByRole('group', { name: 'Trigger type' })
  await picker.waitFor()
  assert.deepEqual(
    await radioValues(dialog),
    AGENT_TYPES,
    `${label}: an agent's picker offers the five released types, Ticket change and Document change, in order`,
  )
  for (const text of AGENT_LABELS) {
    assert.ok(await picker.getByText(text, { exact: true }).isVisible(), `${label}: "${text}" is shown`)
  }
  assert.equal(await picker.locator('input[type="radio"]').nth(0).isChecked(), true, `${label}: a new trigger starts as manual`)
}

/** A workflow can hold neither agent-only type — named nowhere, not merely hidden — and an agent target offers both. */
const assertWorkflowPicker = async (dialog) => {
  assert.equal(await dialog.locator('#trigger-target-kind').inputValue(), 'workflow')
  assert.deepEqual(await radioValues(dialog), WORKFLOW_TYPES, 'a workflow is offered the five released types only')
  assert.doesNotMatch(await dialog.evaluate((node) => node.outerHTML), AGENT_ONLY,
    'no agent-only type is named anywhere in a workflow create')
  await dialog.locator('#trigger-target-kind').selectOption('agent')
  assert.deepEqual(await radioValues(dialog), AGENT_TYPES, 'switching to an agent offers both')
  await dialog.getByText('Document change', { exact: true }).click()
  await dialog.locator('#trigger-target-kind').selectOption('workflow')
  assert.equal(await dialog.locator('input[type="radio"][value="manual"]').isChecked(), true,
    'moving a document trigger to a workflow falls back to manual')
}

const optionValues = (select) => select.locator('option').evaluateAll((nodes) => nodes.map((node) => node.value))

/** Neither the kind of target nor the target itself is on offer, nor restated. */
const assertTargetLocked = async (dialog, label) => {
  for (const id of ['trigger-target-kind', 'trigger-agent', 'trigger-workflow-installation']) {
    assert.equal(await dialog.locator(`#${id}`).count(), 0, `${label}: no #${id}`)
  }
  assert.doesNotMatch(await dialog.innerText(), /Target kind|^Target$/im, `${label}: the target is not restated`)
}

/** Pick Ticket change and check what its form offers before anything is typed. */
const openTicketForm = async (dialog, label) => {
  await dialog.getByText('Ticket change', { exact: true }).click()
  const channel = dialog.locator('#trigger-channel')
  assert.deepEqual(
    await channel.locator('option').evaluateAll((nodes) => nodes.map((node) => node.textContent)),
    ['engineering'],
    `${label}: only the public project channel is offered`,
  )
  await dialog.getByText(/Only public project channels are listed/).waitFor()
  const board = dialog.locator('#ticket-trigger-board')
  await board.locator('option', { hasText: 'Engineering' }).waitFor({ state: 'attached' })
  assert.equal(await board.inputValue(), BOARD, `${label}: the project's one board is chosen`)
  const inProgress = dialog.getByRole('checkbox', { name: 'In progress' }).first()
  await inProgress.waitFor()
  assert.equal(await inProgress.isChecked(), true, `${label}: a new trigger starts work from In progress`)
  const done = dialog.getByRole('checkbox', { exact: true, name: 'Done' })
  assert.equal(await done.isDisabled(), true, `${label}: an end column cannot also start work`)
  await dialog.getByText('Also wake on a connected board’s own changes').waitFor()
}

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(SHOTS, { recursive: true })

  for (const { name, options } of VIEWPORTS) {
    const width = options.viewport.width

    // 1. The picker, as every create opens.
    {
      const { context, dialog, errors, page } = await openDialog(browser, options, 'create')
      await assertOffersReleasedTypes(dialog, name)
      await assertNoSidewaysScroll(page, name)
      await page.screenshot({ path: resolve(SHOTS, `create-${width}.png`) })
      if (name === 'desktop') {
        // The picker still posts what was picked, through the create the Triggers page uses.
        await dialog.getByLabel('Trigger name').fill('Check the board')
        await dialog.getByText('Webhook', { exact: true }).click()
        assert.equal(await dialog.locator('input[type="radio"][value="webhook"]').isChecked(), true)
        await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
        await dialog.waitFor({ state: 'detached' })
        const [webhook] = await posted(page)
        assert.equal(webhook.path, `/api/v1/workflows/agents/${AGENT_ID}/triggers`)
        assert.equal(webhook.body.type, 'webhook')
        assert.equal(webhook.body.name, 'Check the board')
        // A webhook may target the protected room; only ticket work is narrowed.
        assert.ok(webhook.body.targetChannelId, 'a channel is posted')
      }
      assert.deepEqual(errors, [], `${name}: no page errors`)
      await context.close()
    }

    // 1b. The same picker for a workflow target.
    if (name === 'desktop') {
      const { context, dialog, errors, page } = await openDialog(browser, options, 'workflow')
      await page.screenshot({ path: resolve(SHOTS, `create-workflow-${width}.png`) })
      await assertWorkflowPicker(dialog)
      assert.deepEqual(errors, [], `${name}: no page errors`)
      await context.close()
    }

    // 1c. From the agent's own Triggers panel (its page's Schedule tab, a
    // conversation's Triggers tab): the editor is the CTO's and nobody else's.
    {
      const { context, errors, page } = await openPage(browser, options, `agent&channel=${CHANNEL_ID}`)
      await page.getByTestId('agent-trigger-create').click()
      const dialog = page.getByRole('dialog', { name: 'Create a trigger' })
      await dialog.waitFor()
      await settled(page)
      await dialog.getByText('Choose what wakes up CTO and how it should run.').waitFor()
      await assertTargetLocked(dialog, `${name} agent panel`)
      await assertOffersReleasedTypes(dialog, `${name} agent panel`)
      const channel = dialog.locator('#trigger-channel')
      assert.deepEqual(await optionValues(channel), [LEADS_ID, CHANNEL_ID], `${name}: every room the CTO is in`)
      assert.equal(await channel.inputValue(), CHANNEL_ID, `${name}: the conversation it was opened in, not its first room`)
      await assertNoSidewaysScroll(page, `${name} agent panel`)
      await page.screenshot({ path: resolve(SHOTS, `agent-panel-create-${width}.png`) })
      if (name === 'desktop') {
        await dialog.getByLabel('Trigger name').fill('Morning check-in')
        await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
        await dialog.waitFor({ state: 'detached' })
        const [created] = await posted(page)
        assert.equal(created.path, `/api/v1/workflows/agents/${AGENT_ID}/triggers`)
        assert.equal(created.body.type, 'manual')
        assert.equal(created.body.targetChannelId, CHANNEL_ID)
      }
      assert.deepEqual(errors, [], `${name}: no page errors`)
      await context.close()
    }

    // 1d. From a workflow's page: the editor is that installation's, with the types a workflow holds.
    {
      const { context, errors, page } = await openPage(browser, options, 'workflow-page')
      await page.getByRole('button', { name: 'Add trigger', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Create a trigger' })
      await dialog.waitFor()
      await settled(page)
      await dialog.getByText('Choose what wakes up Nightly digest and how it should run.').waitFor()
      await assertTargetLocked(dialog, `${name} workflow page`)
      assert.deepEqual(await radioValues(dialog), WORKFLOW_TYPES, `${name}: a workflow's types only`)
      assert.equal(await dialog.locator('#trigger-channel').count(), 0, `${name}: a workflow posts to no agent channel`)
      await assertNoSidewaysScroll(page, `${name} workflow page`)
      await page.screenshot({ path: resolve(SHOTS, `workflow-page-create-${width}.png`) })
      if (name === 'desktop') {
        await dialog.getByLabel('Trigger name').fill('Nightly')
        await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
        await dialog.waitFor({ state: 'detached' })
        const [created] = await posted(page)
        assert.equal(created.path, `/api/v1/workflows/installations/${INSTALLATION}/triggers`)
        assert.equal(created.body.type, 'manual')
      }
      assert.deepEqual(errors, [], `${name}: no page errors`)
      await context.close()
    }

    // 1e. The Personal Assistant's own Triggers tab: each trigger its reader's
    // own, in their own PA conversation, and never a ticket or document one.
    {
      const { context, errors, page } = await openPage(browser, options, 'pa')
      const panel = page.getByTestId('agent-trigger-panel')
      await panel.getByText('Only you see these: each one runs as you and answers in this conversation.', { exact: false }).waitFor()
      await page.screenshot({ path: resolve(SHOTS, `pa-panel-${width}.png`) })
      await page.getByTestId('agent-trigger-create').click()
      const dialog = page.getByRole('dialog', { name: 'Create a trigger' })
      await dialog.waitFor()
      await settled(page)
      await dialog.getByText('Choose what wakes up Personal Assistant and how it should run.').waitFor()
      await assertTargetLocked(dialog, `${name} PA panel`)
      assert.deepEqual(await radioValues(dialog), WORKFLOW_TYPES, `${name}: the PA holds no ticket or document trigger`)
      assert.doesNotMatch(await dialog.evaluate((node) => node.outerHTML), AGENT_ONLY, `${name}: neither is named`)
      const channel = dialog.locator('#trigger-channel')
      assert.deepEqual(await optionValues(channel), [PA_DM], `${name}: only the reader's own PA conversation`)
      assert.equal(await channel.inputValue(), PA_DM)
      await assertNoSidewaysScroll(page, `${name} PA panel`)
      await page.screenshot({ path: resolve(SHOTS, `pa-panel-create-${width}.png`) })
      if (name === 'desktop') {
        await dialog.getByText('Webhook', { exact: true }).click()
        await dialog.getByLabel('Trigger name').fill('Inbound mail')
        await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
        await dialog.waitFor({ state: 'detached' })
        const [created] = await posted(page)
        assert.equal(created.path, `/api/v1/workflows/agents/${PA_ID}/triggers`)
        assert.equal(created.body.type, 'webhook')
        assert.equal(created.body.targetChannelId, PA_DM)
      }
      assert.deepEqual(errors, [], `${name}: no page errors`)
      await context.close()
    }

    // 2. A ticket trigger: its form, a refusal on the field it names, then the create.
    {
      const { context, dialog, errors, page } = await openDialog(browser, options, 'ticket')
      await openTicketForm(dialog, name)
      // The top of a ticket trigger's form: the channel rule said beside the
      // one channel it may use, then the board.
      await dialog.locator('#trigger-channel').scrollIntoViewIfNeeded()
      await settled(page)
      await page.screenshot({ path: resolve(SHOTS, `ticket-type-${width}.png`) })
      await dialog.getByLabel('Trigger name').fill('Start work from In progress')
      await dialog.getByRole('checkbox', { name: 'Review' }).first().check()
      await dialog.locator('#ticket-instructions-general').fill('Read the ticket and comment a plan on it.')
      await settled(page)
      await page.screenshot({ path: resolve(SHOTS, `ticket-form-${width}.png`) })

      // The quiet wake (T3): on at 30 minutes, off says what that costs, and
      // the minutes a person sets are what the create posts.
      const quiet = dialog.locator('fieldset', { has: page.locator('legend', { hasText: /^Quiet wake$/ }) })
      const minutes = quiet.locator('#ticket-trigger-quiet')
      assert.equal(await minutes.inputValue(), '30', `${name}: the quiet wake starts at its default`)
      await quiet.scrollIntoViewIfNeeded()
      await settled(page)
      await assertNoSidewaysScroll(page, `${name} quiet wake`)
      await quiet.screenshot({ path: resolve(SHOTS, `ticket-quiet-${width}.png`) })
      const toggle = quiet.getByRole('switch', { name: 'Wake the agent when its work has gone quiet' })
      await toggle.click()
      assert.equal(await minutes.count(), 0, `${name}: off hides the minutes`)
      await quiet.getByText('Off: work the agent forgets to check on waits until a person changes the ticket.').waitFor()
      await settled(page)
      await quiet.screenshot({ path: resolve(SHOTS, `ticket-quiet-off-${width}.png`) })
      await toggle.click()
      await minutes.fill('45')

      // Waiting for an offline machine (T5): beside the limits, 24 hours by
      // default, and the hours a person sets are what the create posts.
      const limits = dialog.locator('fieldset', { has: page.locator('legend', { hasText: /^Limits$/ }) })
      const waiting = limits.getByLabel('Hours to wait for an offline machine')
      assert.equal(await waiting.inputValue(), '24', `${name}: waiting starts at its default`)
      await limits.scrollIntoViewIfNeeded()
      await limits.getByText('Work whose machine goes offline pauses until it reconnects.', { exact: false }).waitFor()
      await settled(page)
      await assertNoSidewaysScroll(page, `${name} waiting hours`)
      await limits.screenshot({ path: resolve(SHOTS, `ticket-waiting-hours-${width}.png`) })
      await waiting.fill('12')

      await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
      const refusal = dialog.locator('[data-field-error="pickup"]')
      await refusal.waitFor()
      assert.match(
        await refusal.innerText(),
        /column "Review" is already a start-work column of the enabled trigger "Review pass"/,
      )
      await dialog.getByText('Fix the fields marked below.').waitFor()
      assert.equal(await dialog.isVisible(), true, `${name}: a refusal keeps the dialog open`)
      await refusal.scrollIntoViewIfNeeded()
      await settled(page)
      await assertNoSidewaysScroll(page, `${name} refused`)
      await page.screenshot({ path: resolve(SHOTS, `ticket-refused-${width}.png`) })

      // Fixed where it was refused, and created as the typed config.
      await dialog.getByRole('checkbox', { name: 'Review' }).first().uncheck()
      await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      const creates = await posted(page)
      assert.equal(creates.length, 2, 'one refused create, one accepted')
      const body = creates[1].body
      assert.equal(body.type, 'ticket_changed')
      assert.equal(body.targetChannelId, CHANNEL_ID, 'the public channel, never the protected one')
      assert.equal(body.nextRunAt, undefined, 'a ticket trigger has no schedule')
      assert.deepEqual(body.config, {
        boardId: BOARD,
        endOn: [{ category: 'todo' }, { category: 'done' }],
        follow: {
          includeSourceEvents: false,
          kinds: ['comment', 'description', 'moved', 'thread_message', 'document'],
        },
        instructions: { general: 'Read the ticket and comment a plan on it.' },
        limits: { startsPerDay: 20, wakesPerTicket: 30 },
        pickup: { assignOnPickup: true, columns: [{ id: DOING }] },
        quietWakeMinutes: 45,
        waitingMachineHours: 12,
      })
      assert.deepEqual(errors, [], `${name}: no page errors`)
      await context.close()
    }

    // 3. The board: the badge, the dots, and the doorway that opens the editor prefilled.
    {
      const { context, errors, page } = await openPage(browser, options, 'board')
      const review = page.locator(`[data-kanban-column="${REVIEW}"]`)
      const badge = review.getByTestId('column-starts-work')
      await badge.waitFor()
      assert.equal((await badge.innerText()).trim(), 'Moving here starts work: Reviewer')
      assert.equal(
        await page.getByTestId('column-starts-work').count(), 1,
        'only the column a trigger starts work from carries the badge',
      )
      const dots = page.getByTestId('ticket-work-card-dot')
      assert.deepEqual(
        await dots.evaluateAll((nodes) => nodes.map((node) => [node.dataset.workStatus, node.getAttribute('aria-label')])),
        [['active', 'CTO · working'], ['failed', 'CTO · stopped — its wakes are used up']],
      )
      // What each ticket is leads its card: the type's mark, named by the
      // type; the untyped card draws none. (An epic chip's own mark is the epic's.)
      const marks = (selector) => page.locator(selector).evaluateAll((nodes) =>
        nodes.filter((node) => !node.closest('[data-epic-chip]')).map((node) => node.getAttribute('aria-label')))
      assert.deepEqual(await marks('[data-kanban-card] .admin-type-mark'), ['Bug', 'Feature', 'Epic'])
      // An epic's ticket names its epic, and the epic counts its tickets:
      // display only, from the board read's epics.
      const chip = page.locator('[data-kanban-card]').filter({ hasText: 'Refactor billing' }).locator('[data-epic-chip]')
      assert.equal(await chip.getAttribute('aria-label'), 'In epic “Tidy the settings page”')
      assert.equal(await chip.locator('.admin-type-mark').getAttribute('aria-label'), 'Epic')
      const progress = page.locator('[data-kanban-card]:has([data-epic-progress]) [data-epic-progress]')
      assert.equal(await progress.count(), 1, 'only the epic counts tickets')
      assert.equal(await progress.getAttribute('aria-label'), '0 of 1 ticket done')
      assert.equal((await progress.innerText()).trim(), '0/1')
      // The badge sits at the head of its column's track, so every track still
      // starts on one line.
      if (name !== 'phone') {
        const trackTops = await page.locator('[data-kanban-dropzone]').evaluateAll((nodes) =>
          nodes.map((node) => Math.round(node.getBoundingClientRect().top)))
        assert.equal(new Set(trackTops).size, 1, `every track starts on one line (${trackTops.join(', ')})`)
      }
      // "Start work with an agent…" on every column but Done, whose menu archives.
      assert.equal(await page.locator(`[data-kanban-column="${BACKLOG}"]`).getByTestId('column-work-menu').count(), 1)
      assert.equal(await page.locator(`[data-kanban-column="${DONE}"]`).getByTestId('column-work-menu').count(), 0)
      await settled(page)
      await page.screenshot({ path: resolve(SHOTS, `board-${width}.png`) })
      if (name === 'phone') {
        // One column a page on a phone: page to the cards the agent works, then
        // to the column that starts the Reviewer's work.
        for (const [pageNumber, shotName] of [[3, 'board-badge-390.png'], [2, 'board-dots-390.png']]) {
          await page.getByRole('button', { name: `Show page ${pageNumber}` }).click()
          await page.waitForFunction((column) => {
            const box = document.querySelector(`[data-kanban-column="${column}"]`)?.getBoundingClientRect()
            return Boolean(box && box.left >= 0 && box.right <= window.innerWidth + 1)
          }, pageNumber === 3 ? REVIEW : DOING)
          await settled(page)
          await page.screenshot({ path: resolve(SHOTS, shotName) })
        }
      }

      const doing = page.locator(`[data-kanban-column="${DOING}"]`)
      await doing.getByTestId('column-work-menu').click()
      await page.getByRole('menuitem', { name: 'Start work with an agent…' }).click()
      const dialog = page.getByRole('dialog', { name: 'Create a trigger' })
      await dialog.waitFor()
      await settled(page)
      // Opened on a ticket trigger for this column: its type is fixed, and an
      // agent is the only kind of target, so only which agent is asked.
      assert.equal(await dialog.locator('input[type="radio"]').count(), 0, 'no type picker from the board')
      // (The field labels are set in capitals.)
      assert.match(await dialog.innerText(), /Trigger type\s+Ticket change/i)
      assert.doesNotMatch(await dialog.innerText(), /Target kind/i, 'no target kind from the board')
      assert.equal(await dialog.locator('#trigger-target-kind').count(), 0)
      assert.equal(await dialog.locator('#trigger-agent').count(), 1, 'the agent is still chosen from the board')
      assert.equal(await dialog.getByLabel('Trigger name').inputValue(), 'Start work from In progress')
      assert.equal(await dialog.locator('#ticket-trigger-board').inputValue(), BOARD)
      assert.equal(await dialog.getByRole('checkbox', { name: 'In progress' }).first().isChecked(), true)
      assert.equal(await dialog.getByRole('checkbox', { name: 'Review' }).first().isChecked(), false)
      await assertNoSidewaysScroll(page, `${name} doorway`)
      await page.screenshot({ path: resolve(SHOTS, `board-start-work-${width}.png`) })
      assert.deepEqual(errors, [], `${name}: no page errors`)
      await context.close()
    }

    // 3a. An epic moved into the Reviewer's start-work column started nothing:
    // its work chip says why, in words, and what to move instead.
    {
      const { context, errors, page } = await openPage(browser, options, 'board&chip=epic')
      const skip = page.locator('[data-epic-work-chip]').getByTestId('ticket-work-skip')
      await skip.waitFor()
      assert.equal(
        (await skip.innerText()).trim(),
        'Reviewer: This is an epic, so work did not start. Move one of its tickets into the column instead.',
      )
      await settled(page)
      await page.locator('[data-epic-work-chip]').screenshot({ path: resolve(SHOTS, `board-epic-skip-${width}.png`) })
      assert.deepEqual(errors, [], `${name}: no page errors`)
      await context.close()
    }

    // 3b. The Lines view: the same marks, one glyph before each title — the
    // line that chat ticket lists reuse.
    {
      const { context, errors, page } = await openPage(browser, options, 'board&view=lines')
      const line = page.locator('[data-kanban-card][data-kanban-view="lines"]').filter({ hasText: 'Fix login redirect' })
      await line.waitFor()
      if (name === 'phone') {
        // One column a page: page to the typed lines before measuring them.
        await page.getByRole('button', { name: 'Show page 2' }).click()
        await page.waitForFunction((column) => {
          const box = document.querySelector(`[data-kanban-column="${column}"]`)?.getBoundingClientRect()
          return Boolean(box && box.left >= 0 && box.right <= window.innerWidth + 1)
        }, DOING)
      }
      assert.deepEqual(
        await page.locator('[data-kanban-view="lines"] .admin-type-mark').evaluateAll((nodes) =>
          nodes.filter((node) => !node.closest('[data-epic-chip]')).map((node) => node.getAttribute('aria-label'))),
        ['Bug', 'Feature', 'Epic'],
      )
      const mark = await line.locator('.admin-type-mark').boundingBox()
      const title = await line.getByText('Fix login redirect').boundingBox()
      assert.ok(mark && title && mark.x + mark.width <= title.x, 'the mark comes before the title')
      assert.ok(mark && title && Math.abs((mark.y + mark.height / 2) - (title.y + title.height / 2)) < 4, 'on its line')
      await settled(page)
      await page.screenshot({ path: resolve(SHOTS, `board-lines-${width}.png`) })
      assert.deepEqual(errors, [], `${name}: no page errors`)
      await context.close()
    }

    // 4. A ticket trigger's own page: named facts, and deliveries that say why.
    {
      const { context, errors, page } = await openPage(browser, options, 'detail')
      await page.getByText('When a person moves a ticket into In progress', { exact: false }).waitFor()
      const lines = page.getByTestId('ticket-delivery-line')
      await lines.first().waitFor()
      await page.getByText('After 30 minutes with nothing scheduled', { exact: false }).waitFor()
      // T5: how long work waits for its own machine, from the trigger's stored config.
      await page.getByText('Work waits 24 hours for its machine to reconnect, then moves to another').waitFor()
      assert.deepEqual(await lines.allInnerTexts(), [
        'A coding session closed, but the agent had closed it itself, the work had moved to another machine, or the '
          + 'work was not active, so it was not woken for it.',
        'Woke the agent: the machine came back online.',
        'Woke the agent: a coding session’s turn ended.',
        'Ran without a machine: the machine was offline or no longer offers coding tools.',
        'Woke the agent: nothing else was scheduled.',
        'Woke the agent: a reminder.',
        'Woke the agent: a comment.',
        'Moved by an agent, so work did not start. A person who can edit the board can start it.',
        'Started work on the ticket.',
      ])
      await assertNoSidewaysScroll(page, `${name} detail`)
      await settled(page)
      await page.screenshot({ fullPage: true, path: resolve(SHOTS, `detail-${width}.png`) })
      assert.deepEqual(errors, [], `${name}: no page errors`)
      await context.close()
    }

    // 5–7. A document trigger's form and page, and the project's Documents.
    await documentForm(browser, { name, options })
    await documentDetail(browser, { name, options })
    await documentsFinder(browser, { name, options })

    // 8. A ticket trigger's Machine access section: every state, the setup form, the card and End.
    await machineAccess(browser, { name, options })

    // 9. The ticket trigger's real page: an owner's edit warned before it pauses access, and its author read-only.
    await triggerPage(browser, { name, options })

    // 10. An internal event: "What happens" with the finance example, its form and refusal, and its page.
    await internalEventForm(browser, { name, options })
    await internalEventDetail(browser, { name, options })

    // 11. The comment agent's form: its channels, the reconnect one needs, its mode, a refusal and the arm posted.
    await socialCommentForm(browser, { name, options })
  }

  console.log(`Agent triggers proofs passed; screenshots: ${SHOTS}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
