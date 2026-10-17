import assert from 'node:assert/strict'
import { shot, PROJECT, BOARD, open, settled, calls } from './dialog-fixture.mjs'

export const runBoardWorkProofs = async ({ desktop }) => {
  // 10 — Board → Settings → Labels: rename in progress, the colour popover open.
  {
    const page = await open(desktop, 'scenario=settings')
    const tabs = page.getByRole('tablist', { name: 'Board settings' })
    await tabs.waitFor()
    // Types is appended after Labels, so every older `?tab=` keeps its place.
    assert.deepEqual(await tabs.getByRole('tab').allInnerTexts(), ['General', 'Columns', 'Watchers', 'Labels', 'Types'])
    assert.equal(await tabs.getByRole('tab', { name: 'Labels' }).getAttribute('aria-selected'), 'true')
    await page.getByText('Labels belong to this board. A ticket moved to another board keeps its labels by name.').waitFor()
    await page.getByText('12 tickets').waitFor()
    // This board's labels only: the other board's are not in its settings.
    assert.equal(await page.getByText('Research', { exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Delete Bug' }).click()
    await page.getByRole('dialog', { name: 'Delete “Bug”?' }).getByText('It comes off 12 tickets.').waitFor()
    await page.getByRole('button', { name: 'Cancel' }).click()
    // A source-owned label: the name is locked, the colour is not.
    assert.equal(await page.getByRole('button', { name: 'Rename Bug' }).count(), 0)
    await page.getByText('Linear owns the name; colour is yours').first().waitFor()
    assert.ok(await page.getByRole('button', { name: /Colour of Bug/ }).isEnabled())
    await page.getByRole('button', { name: 'Rename Performance' }).click()
    const nameInput = page.getByRole('textbox', { name: 'Name of Performance' })
    await nameInput.fill('Perf')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.taskDialogCalls.some((call) => call.method === 'PATCH'))
    const renamed = (await calls(page)).find((call) => call.method === 'PATCH')
    assert.deepEqual(renamed.body, { name: 'Perf' })
    assert.equal(renamed.path, `/api/projects/${PROJECT}/boards/${BOARD}/labels/50000000-0000-4000-8000-000000000003`)
    await page.getByRole('button', { name: 'Rename Design' }).click()
    await page.getByRole('textbox', { name: 'Name of Design' }).fill('Design syst')
    await page.getByRole('button', { name: /Colour of Backend/ }).click()
    await page.getByRole('dialog', { name: /Colour of Backend/ }).waitFor()
    await settled(page)
    await page.screenshot({ path: shot('10-labels-settings.png') })
    await page.close()
  }

  // 11 — a card: three label pills, +1, the comment and paperclip counts.
  // Three stored files, one removed: the paperclip counts the two live ones.
  {
    const page = await open(desktop, 'scenario=card')
    const card = page.locator('[data-kanban-card]')
    await card.waitFor()
    assert.equal(await card.locator('.admin-label-pill').count(), 3)
    await card.getByText('+1', { exact: true }).waitFor()
    await card.locator('[title="4 comments"]').waitFor()
    await card.locator('[title="2 files"]').waitFor()
    assert.equal(await card.locator('[title="3 files"]').count(), 0, 'the removed file is not counted')
    await settled(page)
    await card.screenshot({ path: shot('11-card.png') })
    await page.close()
  }

  // 16, 17 — an agent's work on the ticket (docs/standards/ticket-work.md →
  // "What the project sees"): the chip in each state T1 reaches, with the work
  // thread linked only for a reader who may open it, a move that started
  // nothing said on the ticket, and the card's avatar with its state dot.
  {
    const CHIP_STATES = [
      ['active', 'active', /^Perf agent · working · started /, /Last woken .+: a comment · 3 of 30 wakes/, true],
      ['nolink', 'active', /^Perf agent · working · started /, /Last woken .+: a comment/, false],
      ['parked', 'parked', /^Perf agent · parked · /, /Parked while the ticket is in review\./, true],
      // The ticket sits in a start-work column; the chip must not say moving it back resumes it.
      ['reentry', 'parked', /^Perf agent · parked · /,
        /Moved back by an agent, so work did not resume\. A person who can edit the board can resume it\./, true],
      ['stopped', 'failed', /^Perf agent · stopped · /,
        /Stopped: 30 wakes used\. Move the ticket out of and back into a start-work column to continue\./, true],
      ['done', 'done', /^Perf agent · finished · /, /The ticket left the flow/, true],
    ]
    for (const [state, status, headline, line, linked] of CHIP_STATES) {
      const page = await open(desktop, `scenario=details&work=${state}`)
      const dialog = page.getByRole('dialog', { name: 'Task details' })
      const chip = dialog.getByTestId('ticket-work-chip')
      await chip.waitFor()
      assert.equal(await chip.getAttribute('data-work-status'), status, state)
      const text = await chip.innerText()
      assert.match(await chip.getByTestId('ticket-work-headline').innerText(), headline, `${state}: ${text}`)
      assert.match(text, line, `${state}: ${text}`)
      assert.match(text, /Started by Ondřej Rafaj/, state)
      assert.doesNotMatch(text, /machine|executor|PC|Mac/i, `${state}: the chip names no machine`)
      const link = chip.getByRole('link', { name: 'Open the work thread' })
      assert.equal(await link.count(), linked ? 1 : 0, `${state}: the thread link is only for its readers`)
      if (linked) {
        assert.equal(await link.getAttribute('href'),
          '/channels/70000000-0000-4000-8000-000000000011/threads/70000000-0000-4000-8000-000000000012')
      }
      // At the head of the meta column, above the ticket's own fields. Both
      // boxes come from one layout, once the dialog has come to rest: it
      // opens with a 4 px rise, so two separate reads on a slow machine can
      // straddle it and disagree by the whole rise with the chip in place.
      await settled(page)
      const offset = await dialog.evaluate((root) => {
        const meta = root.querySelector('.task-dialog-meta')?.getBoundingClientRect()
        const own = root.querySelector('[data-testid="ticket-work-chip"]')?.getBoundingClientRect()
        return meta && own ? { x: own.x - meta.x, y: own.y - meta.y } : null
      })
      assert.ok(offset, `${state}: the chip and the meta column are both laid out`)
      assert.ok(Math.abs(offset.y) < 4 && Math.abs(offset.x) < 4, `${state}: the chip leads the meta column`)
      if (state === 'reentry') {
        assert.doesNotMatch(text, /Moving it back into a start-work column resumes it/, 'a false remedy')
        assert.equal(await dialog.getByTestId('ticket-work-skip').count(), 0, 'said once, on the work\'s own row')
      }
      await settled(page)
      await chip.screenshot({ path: shot(`16-work-${state}.png`) })
      if (state === 'active') {
        await page.screenshot({ path: shot('16-work-dialog.png') })
        // The ticket's work history: each start, park and resume, and who caused it.
        const history = dialog.getByTestId('ticket-work-history')
        assert.match(await history.locator('summary').innerText(), /^Work history \(3\)$/)
        await history.locator('summary').click()
        const rows = await history.locator('li').allInnerTexts()
        assert.equal(rows.length, 3)
        assert.match(rows[0], /Perf agent resumed the work · by Ondřej Rafaj$/)
        assert.match(rows[1], /Perf agent parked the work while the ticket is in review · by Perf agent$/)
        assert.match(rows[2], /Perf agent started work · by Ondřej Rafaj$/)
        await settled(page)
        await dialog.locator('section[aria-label="Agent work on this ticket"]').screenshot({ path: shot('16-work-history.png') })
      }
      await page.close()
    }

    const page = await open(desktop, 'scenario=details&work=skipped')
    const skip = page.getByTestId('ticket-work-skip')
    await skip.waitFor()
    assert.equal(
      (await skip.innerText()).trim(),
      'Perf agent: Moved by an agent, so work did not start. A person who can edit the board can start it.',
    )
    assert.equal(await page.getByTestId('ticket-work-chip').count(), 0, 'no work, so no chip, only the reason')
    await settled(page)
    await skip.screenshot({ path: shot('16-work-skipped.png') })
    await page.close()

    for (const [state, status, label] of [
      ['active', 'active', 'Perf agent · working'],
      ['stopped', 'failed', 'Perf agent · stopped — its wakes are used up'],
    ]) {
      const cardPage = await open(desktop, `scenario=card&work=${state}`)
      const card = cardPage.locator('[data-kanban-card]')
      const dot = card.getByTestId('ticket-work-card-dot')
      await dot.waitFor()
      assert.equal(await dot.getAttribute('data-work-status'), status)
      assert.equal(await dot.getAttribute('aria-label'), label)
      await settled(cardPage)
      await card.screenshot({ path: shot(`17-card-work-${state}.png`) })
      await cardPage.close()
    }
  }
}
