import assert from 'node:assert/strict'

const includesStaleTarget = (result) => {
  if (!result || typeof result !== 'object') return false
  if (result.status === 'failed' && result.error === 'stale_target') return true
  return Object.values(result).some(includesStaleTarget)
}
const includesOutcomeUnknown = (result) => {
  if (!result || typeof result !== 'object') return false
  if (result.status === 'outcome_unknown') return true
  return Object.values(result).some(includesOutcomeUnknown)
}

export const verifyRecordContextLeases = async ({ page, inspect, execute }) => {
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
}

export const verifyFormFocusContextLeases = async ({ page, inspect, execute }) => {
  let abortSnapshot = await inspect()
  let abortInput = abortSnapshot.value.controls.find(({ name }) => name === 'Input context record one')
  assert.ok(abortInput)
  const inputEventsBeforeAbort = await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('input'))
  const originalInput = await page.locator('#focus-input').inputValue()
  const abortedInput = await page.evaluate(({ ref }) => window.capabilitiesFixture.executeAbortOnFocus(
    'input', 'page_fill', { fields: [{ ref, value: 'must not write after abort' }] }), { ref: abortInput.ref })
  assert.ok(includesStaleTarget(abortedInput),
    `A focus-handler abort blocks input dispatch: ${JSON.stringify(abortedInput)}`)
  assert.equal(await page.locator('#focus-input').inputValue(), originalInput)
  assert.deepEqual(await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('input')),
    inputEventsBeforeAbort, 'An aborted fill dispatches no input, change or blur event')

  abortSnapshot = await inspect()
  const abortSelect = abortSnapshot.value.controls.find(({ name }) => name === 'Select context record one')
  assert.ok(abortSelect)
  const selectEventsBeforeAbort = await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('select'))
  const originalSelection = await page.locator('#focus-select').inputValue()
  const abortedSelect = await page.evaluate(({ ref }) => window.capabilitiesFixture.executeAbortOnFocus(
    'select', 'page_select', { ref, value: 'second' }), { ref: abortSelect.ref })
  assert.ok(includesStaleTarget(abortedSelect),
    `A focus-handler abort blocks selection dispatch: ${JSON.stringify(abortedSelect)}`)
  assert.equal(await page.locator('#focus-select').inputValue(), originalSelection)
  assert.deepEqual(await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('select')),
    selectEventsBeforeAbort, 'An aborted select dispatches no input, change or blur event')

  let snapshot = await inspect()
  const input = snapshot.value.controls.find(({ name }) => name === 'Input context record one')
  assert.ok(input, 'The input with record context is indexed')
  const inputValue = await page.locator('#focus-input').inputValue()
  const inputEventsBeforeFocusDrift = await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('input'))
  const inputEvents = await page.evaluate(() => window.capabilitiesFixture.getFormStateEvents())
  await page.evaluate(() => window.capabilitiesFixture.replaceFocusContextOnFocus('input'))
  const inputResult = await execute('page_fill', { fields: [{ ref: input.ref, value: 'must not write' }] })
  assert.ok(includesStaleTarget(inputResult), `The reused input is refused before dispatch: ${JSON.stringify(inputResult)}`)
  assert.equal(await page.locator('#focus-input').inputValue(), inputValue, 'The reused input value stays unchanged')
  assert.equal(await page.evaluate(() => window.capabilitiesFixture.getFormStateEvents()), inputEvents,
    'The stale input dispatches neither input nor change')
  assert.deepEqual(await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('input')),
    inputEventsBeforeFocusDrift, 'Focus-context refusal emits no input, change or blur event')

  snapshot = await inspect()
  const select = snapshot.value.controls.find(({ name }) => name === 'Select context record one')
  assert.ok(select, 'The select with record context is indexed')
  const selectedValue = await page.locator('#focus-select').inputValue()
  const selectEventsBeforeFocusDrift = await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('select'))
  const selectEvents = await page.evaluate(() => window.capabilitiesFixture.getFormStateEvents())
  await page.evaluate(() => window.capabilitiesFixture.replaceFocusContextOnFocus('select'))
  const selectResult = await execute('page_select', { ref: select.ref, value: 'second' })
  assert.deepEqual(selectResult, { status: 'failed', error: 'stale_target' },
    'A focus handler that changes an unmarked sibling record label blocks select before its setter')
  assert.equal(await page.locator('#focus-select').inputValue(), selectedValue, 'The reused select value stays unchanged')
  assert.equal(await page.evaluate(() => window.capabilitiesFixture.getFormStateEvents()), selectEvents,
    'The stale select dispatches neither input nor change')
  assert.deepEqual(await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('select')),
    selectEventsBeforeFocusDrift, 'Focus-context refusal emits no input, change or blur event')

  snapshot = await inspect()
  const inputAfterFocus = snapshot.value.controls.find(({ name }) => name.startsWith('Input context'))
  assert.ok(inputAfterFocus)
  const inputEventsBeforeDispatch = await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('input'))
  await page.evaluate(() => window.capabilitiesFixture.replaceFocusContextOnInput('input'))
  const filledInput = await execute('page_fill', {
    fields: [{ ref: inputAfterFocus.ref, value: 'first input dispatched' }],
  })
  assert.equal(filledInput.status, 'dispatched',
    `A completed input-only fill remains dispatched after its input handler changes context: ${JSON.stringify(filledInput)}`)
  const inputEventsAfterDispatch = await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('input'))
  assert.deepEqual(inputEventsAfterDispatch, {
    input: inputEventsBeforeDispatch.input + 1,
    change: inputEventsBeforeDispatch.change,
    blur: inputEventsBeforeDispatch.blur,
  }, 'Input-only fill dispatches no later change or blur event')
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'focus-input',
    'Input-only fill leaves focus in the edited field')
  assert.equal(await page.locator('#focus-input').inputValue(), 'first input dispatched')

  snapshot = await inspect()
  const inputAfterContextChange = snapshot.value.controls.find(({ name }) => name.startsWith('Input context'))
  assert.ok(inputAfterContextChange)
  const inputEventsBeforeRevert = await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('input'))
  await page.evaluate(() => window.capabilitiesFixture.revertInputValueOnMicrotask())
  const revertedFill = await execute('page_fill', {
    fields: [{ ref: inputAfterContextChange.ref, value: 'will revert' }],
  })
  assert.ok(includesOutcomeUnknown(revertedFill),
    `A microtask-reverted input value reports uncertainty: ${JSON.stringify(revertedFill)}`)
  assert.match(JSON.stringify(revertedFill), /value_reverted/)
  assert.equal(await page.locator('#focus-input').inputValue(), 'reverted after input')
  const inputEventsAfterRevert = await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('input'))
  assert.deepEqual(inputEventsAfterRevert, {
    input: inputEventsBeforeRevert.input + 1,
    change: inputEventsBeforeRevert.change,
    blur: inputEventsBeforeRevert.blur,
  }, 'A reverted input fill still dispatches no later change or blur event')

  snapshot = await inspect()
  const selectAfterFocus = snapshot.value.controls.find(({ name }) => name.startsWith('Select context'))
  assert.ok(selectAfterFocus)
  const selectEventsBeforeDispatch = await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('select'))
  await page.evaluate(() => window.capabilitiesFixture.replaceFocusContextOnInput('select'))
  const interruptedSelect = await execute('page_select', { ref: selectAfterFocus.ref, value: 'second' })
  assert.ok(interruptedSelect.status === 'outcome_unknown',
    `A same-root selection event reports an uncertain partial select: ${JSON.stringify(interruptedSelect)}`)
  const selectEventsAfterDispatch = await page.evaluate(() => window.capabilitiesFixture.getFocusFieldEvents('select'))
  assert.deepEqual(selectEventsAfterDispatch, {
    input: selectEventsBeforeDispatch.input + 1,
    change: selectEventsBeforeDispatch.change,
    blur: selectEventsBeforeDispatch.blur,
  }, 'Context change after selection input stops later change and blur events')
  assert.equal(await page.locator('#focus-select').inputValue(), 'second')
}

export const verifyControlLeaseRegressions = async ({ page, inspect, execute }) => {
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
  const formEventsBeforePropertyChange = await page.evaluate(() => window.capabilitiesFixture.getFormStateEvents())
  await page.evaluate(() => window.capabilitiesFixture.changeFormStateWithoutEvents())
  assert.equal(await page.evaluate(() => window.capabilitiesFixture.getFormStateEvents()), formEventsBeforePropertyChange,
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
}
