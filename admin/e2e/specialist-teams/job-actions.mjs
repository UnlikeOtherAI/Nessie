import assert from 'node:assert/strict'

export const checkGoalActions = async (page, base) => {
  await page.goto(`${base}/e2e/specialist-teams/index.html?goal=revision`)
  const chat = page.getByTestId('outcome-chat')
  const team = page.getByTestId('sub-agents-tab')
  const button = (view, name) => view.getByRole('button', { name, exact: true })
  const goal = view => view.getByTestId('goal-controls')
  const posts = () => page.evaluate(() => window.__specialistFixture.jobTrace.posts)
  const selected = team.getByLabel('Show', { exact: true }).locator('option:checked')
  await chat.getByRole('link', { name: 'Open team and work' }).click()
  await goal(team).getByText('Paused', { exact: true }).waitFor()
  assert.match(await selected.innerText(), /Paused$/)
  await button(goal(chat), 'Resume').click()
  await page.waitForFunction(() => window.__specialistFixture.jobTrace.posts.length > 0)
  await button(goal(team), 'Stop').and(page.locator(':disabled')).waitFor()
  for (const view of [chat, team]) {
    for (const name of ['Resume', 'Stop']) {
      assert.ok(await button(goal(view), name).isDisabled(), name)
    }
    assert.ok(await button(view, 'Save this team').isDisabled())
  }
  await button(page, 'Refuse held request').click()
  await goal(chat).getByRole('alert').waitFor()
  for (const view of [chat, team]) {
    await view.getByText('Compare the two sources.', { exact: true }).waitFor()
    await goal(view).getByText('Active', { exact: true }).waitFor()
  }
  assert.match(await selected.innerText(), /Active$/, 'a refusal also refreshes the selected job')
  assert.equal(await goal(team).getByRole('alert').count(), 0)
  assert.equal(await page.locator('.notification-toast').count(), 0)
  assert.deepEqual(await posts(), ['goal/resume/1'])
  await button(goal(team), 'Pause').click()
  await goal(chat).getByText('Paused', { exact: true }).waitFor()
  await goal(chat).getByRole('alert').waitFor({ state: 'detached' })
  await button(goal(team), 'Resume').and(page.locator(':enabled')).waitFor()
  assert.match(await selected.innerText(), /Paused$/)
  assert.deepEqual(await posts(), ['goal/resume/1', 'goal/pause/2'])
}

/** Both views use the same job, whose access, finish and stop controls affect the same work. */
export const checkJobActions = async (page, base) => {
  await page.goto(`${base}/e2e/specialist-teams/index.html?actions=held`)
  const chat = page.getByTestId('outcome-chat')
  const team = page.getByTestId('sub-agents-tab')
  const button = (view, name) => view.getByRole('button', { name, exact: true })
  const trace = () => page.evaluate(() => window.__specialistFixture.jobTrace)
  const selected = team.getByLabel('Show', { exact: true }).locator('option:checked')
  await chat.getByRole('link', { name: 'Open team and work' }).click()
  await team.getByText('Prepare an evidence brief', { exact: true }).waitFor()
  assert.match(await selected.innerText(), /Needs access$/)
  await button(chat, 'Resume').first().click()
  await button(chat, 'Resuming…').waitFor()
  assert.equal(await button(chat, 'Resume').count(), 1, 'only one access request is resuming')
  for (const view of [team, chat]) {
    for (const name of ['Finish', 'Stop', 'Save this team', 'Resume']) {
      assert.equal(await button(view, name).first().isDisabled(), true, name)
    }
  }
  await button(page, 'Refuse held request').click()
  await chat.getByRole('alert').waitFor()
  assert.equal(await team.getByRole('alert').count(), 0)
  assert.equal(await page.locator('.notification-toast').count(), 0)
  assert.equal((await trace()).posts.length, 1)

  await button(team, 'Resume').first().click()
  await chat.getByText('Read evidence', { exact: false }).waitFor({ state: 'hidden' })
  assert.equal(await chat.getByRole('alert').count(), 0, 'retry from the team retires the chat failure')
  await button(chat, 'Resume').click()
  await chat.getByText('Working', { exact: true }).first().waitFor()
  await button(chat, 'Save this team').click()
  await button(team, 'Save this team').waitFor({ state: 'hidden' })
  assert.match(await selected.innerText(), /Working$/)
  const before = await trace()
  const [end, state] = page.viewportSize().width === 390 ? ['Finish', 'Completed'] : ['Stop', 'Stopped']
  await button(chat, end).click()
  await chat.getByText(state, { exact: true }).first().waitFor()
  await button(team, 'Finish').waitFor({ state: 'hidden' })
  assert.ok((await selected.innerText()).endsWith(state))
  const after = await trace()
  assert.equal(after.detailReads, before.detailReads + 1, `${end} refreshes the job exactly once`)
  assert.deepEqual(after.posts.map(path => path.split('/').at(-1)),
    ['resume', 'resume', 'resume', 'save-team', end.toLowerCase()])
}
