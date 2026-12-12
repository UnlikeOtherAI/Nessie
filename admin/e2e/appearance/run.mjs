import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createAppearanceFixture } from './fixtures.mjs'
import { verifyShortcutNavigation } from './bridge.mjs'

const output = resolve(process.env.APPEARANCE_EVIDENCE_DIR || join(homedir(), '.nessie', 'testing', 'appearance-navigation'))
const baseline = process.env.APPEARANCE_BASELINE === '1'
await mkdir(output, { recursive: true })
const server = await startAdmin({ workspaceSources: true })
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/settings/appearance')
  for (const width of [1280, 390]) {
    const base = await createAppearanceFixture()
    const { context, page } = await createCommsPage(browser, base, width, 900, false, width === 390)
    await context.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204,
      headers: { 'access-control-allow-origin': '*' } }));
    const errors = []
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) }); page.on('pageerror', error => errors.push(String(error)))
    try {
      await page.goto(`${adminUrl}/settings/appearance`)
      await page.getByRole('heading', { name: 'Appearance', exact: true }).waitFor({ timeout: 120_000 })
      await page.screenshot({ path: resolve(output, `${baseline ? 'before' : 'after'}-colours-${width}.png`) })
      if (!baseline) {
        const screenshot = async name => { await page.waitForTimeout(250); await page.screenshot({ path: resolve(output, name + '-' + width + '.png') }); };
        await page.getByRole('tab', { name: 'Styles', exact: true }).click();
        await page.getByTestId('navigation-style-panel').waitFor();
        await screenshot('after-styles');
        await page.getByRole('tab', { name: 'Sections', exact: true }).click();
        const table = page.getByRole('table', { name: 'Navigation sections' });
        const names = async () => {
          await page.getByRole('button', { name: 'Reorder Channels', exact: true }).waitFor();
          return table.locator('tbody tr td:first-child').allTextContents();
        };
        assert.deepEqual(await names(), ['Channels', 'Clients', 'Finance', 'Projects', 'Dev', 'Docs', 'Admin', 'Search']);
        await screenshot('after-sections');
        await page.getByRole('button', { name: 'Move Clients up', exact: true }).click();
        await page.getByText('Saved', { exact: true }).waitFor();
        assert.equal((await names())[0], 'Clients');
        assert.equal(base.preferences[0].navigationSections[base.teamId][0], 'comms');
        await page.reload();
        await table.waitFor();
        assert.equal((await names())[0], 'Clients');
        base.state.failSave = true;
        await page.getByRole('button', { name: 'Move Clients down', exact: true }).click();
        await page.getByRole('alert').filter({ hasText: 'Your section order could not be saved.' }).waitFor();
        assert.equal((await names())[0], 'Clients');
        await screenshot('after-save-failed');
        base.state.failSave = false;
        await page.getByRole('alert').getByRole('button', { name: 'Retry', exact: true }).click();
        await page.getByText('Saved', { exact: true }).waitFor();
        assert.equal((await names())[0], 'Channels');
        await page.getByRole('button', { name: 'Add project', exact: true }).click();
        await page.getByRole('button', { name: 'Choose a project', exact: true }).click();
        await page.getByRole('combobox', { name: 'Search projects' }).fill('Website');
        await page.getByRole('option', { name: 'Website launch' }).waitFor();
        await screenshot('after-project-picker');
        await page.getByRole('combobox', { name: 'Search projects' }).press('Enter');
        await page.getByRole('button', { name: 'Add shortcut', exact: true }).click();
        await page.getByRole('button', { name: 'Reorder Website launch', exact: true }).waitFor();
        await page.getByText('Saved', { exact: true }).waitFor();
        const handle = page.getByRole('button', { name: 'Reorder Website launch', exact: true });
        const shortcutPosition = (await names()).indexOf('Website launch');
        assert.ok(shortcutPosition > 0);
        await handle.focus(); await page.keyboard.press('Space'); await page.waitForTimeout(200);
        for (let index = 0; index < shortcutPosition; index++) {
          await page.keyboard.press('ArrowUp'); await page.waitForTimeout(150);
        }
        await page.keyboard.press('Space'); await page.waitForTimeout(200);
        await page.getByText('Saved', { exact: true }).waitFor();
        assert.equal((await names())[0], 'Website launch');
        const navigation = page.locator(width === 1280 ? '.admin-sidebar-rail nav' : '.mobile-tabbar');
        await navigation.getByRole(width === 1280 ? 'link' : 'button', { name: 'Website launch', exact: true }).waitFor();
        await screenshot('after-shortcut');
        if (width === 390) {
          const longName = 'Website launch with the entire customer success and product delivery team';
          base.state.projects[0].name = longName;
          await page.reload(); await table.waitFor();
          const shortcut = page.locator('.mobile-tabbar').getByRole('button', { name: longName, exact: true });
          await shortcut.waitFor();
          await page.locator('.mobile-tabbar').getByRole('button', { name: 'More', exact: true }).waitFor();
          assert.equal(await shortcut.locator('.mobile-tabbar-label').evaluate(element =>
            getComputedStyle(element).textOverflow === 'ellipsis' && element.scrollWidth > element.clientWidth), true);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
          base.state.projects[0].name = 'Website launch';
          await page.reload(); await table.waitFor();
        }
        const from = await page.getByRole('button', { name: 'Reorder Channels', exact: true }).boundingBox();
        const to = await page.getByRole('button', { name: 'Reorder Clients', exact: true }).boundingBox();
        assert.ok(from && to);
        const x = from.x + from.width / 2, y = from.y + from.height / 2;
        if (width === 390) {
          const cdp = await context.newCDPSession(page);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
          for (let step = 1; step <= 12; step++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove',
              touchPoints: [{ x, y: y + (to.y + to.height / 2 - y) * step / 12 }] });
          }
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await cdp.detach();
        } else {
          await page.mouse.move(x, y); await page.mouse.down();
          await page.mouse.move(x, to.y + to.height / 2, { steps: 12 }); await page.mouse.up();
        }
        await page.waitForTimeout(200); await page.getByText('Saved', { exact: true }).waitFor();
        assert.ok((await names()).indexOf('Clients') < (await names()).indexOf('Channels'));

        await page.reload(); await table.waitFor();
        assert.equal((await names())[0], 'Website launch');
        base.state.teamId = '88888888-8888-4888-8888-888888888889';
        await page.reload(); await table.waitFor();
        assert.equal((await names())[0], 'Channels'); assert.equal((await names()).includes('Website launch'), false);
        base.state.teamId = base.teamId; base.state.user = 1;
        await page.reload(); await table.waitFor();
        assert.equal((await names())[0], 'Channels');
        base.state.user = 0;
        await page.reload(); await table.waitFor();
        assert.equal((await names())[0], 'Website launch');
        await page.getByRole('button', { name: 'Remove Website launch shortcut', exact: true }).click();
        await page.getByText('Saved', { exact: true }).waitFor();
        assert.equal((await names()).includes('Website launch'), false);
        base.state.superAdmin = true;
        await page.reload(); await table.waitFor();
        assert.ok((await names()).includes('Finance') && (await names()).includes('Dev'));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      }
      assert.deepEqual(errors.filter(error => !error.includes('503')), [])
    } catch (error) { console.error(errors); console.error(await page.locator('body').innerText()); await page.screenshot({ path: resolve(output, 'failure.png') }); throw error } finally { await context.close() }
  }
  if (!baseline) await verifyShortcutNavigation(browser)
} finally { await browser.close(); await server.stop() }
