import assert from 'node:assert/strict'

export async function checkProposalReview(page, origin, agent, copy) {
  const id = '44444444-4444-4444-8444-000000000101'
  for (const mode of ['pending', 'rejected']) {
    const query = `?persona=admin&tab=todos&proposal=${mode}`
    await page.goto(`${origin}/admin/agents/${agent}/todo-templates/${id}${query}`)
    const detail = page.getByTestId('agent-todo-template-detail')
    const label = detail.getByText(copy(mode === 'pending' ? 'awaitingApproval' : 'rejected'), { exact: true })
    await label.waitFor()
    assert.equal(await detail.getByRole('button', { name: /^(Approve|Reject)$/ }).count(), 0)
    const reads = () => page.evaluate(() => window.__todoFixture.requests.filter(request =>
      request.startsWith('GET /api/v1/workflows/approvals?')))
    assert.deepEqual(await reads(), [`GET /api/v1/workflows/approvals?agentId=${agent}&todoTemplateId=${id}&limit=1`])
    await page.evaluate(value => window.__todoFixture.reviseTemplate(value), id)
    await detail.getByText('Revised in another window', { exact: true }).first().waitFor()
    await label.waitFor({ state: 'detached' })
    assert.equal(await detail.getByText(copy('proposedByAgent'), { exact: true }).count(), 1)
    assert.equal(await page.evaluate(() => window.__todoFixture.requests.some(request =>
      request.includes('/resolve'))), false)
  }
}
