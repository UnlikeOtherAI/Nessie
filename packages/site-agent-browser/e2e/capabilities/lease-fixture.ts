type LeaseMutation = 'none' | 'assistant' | 'business' | 'interaction' | 'attribute-noop' | 'attribute-change'

export const LEASE_FIXTURE_MARKUP = '<tr id="lease-record-row" data-record-id="record-one">'
  + '<td id="lease-record-label">Lease context</td><td><button id="lease-record-action">Delete record</button></td></tr>'
  + '<tr id="nested-only-row" tabindex="0"><td colspan="2" style="position:relative;height:48px;padding:0;border:0">'
  + '<button id="nested-only-action" style="position:absolute;inset:0;margin:0;display:block;'
  + 'width:100%;height:100%">Nested only action</button></td></tr>'
  + '<tr id="lease-other-row" data-record-id="record-two"><td>Other record</td></tr></tbody></table>'
  + '<div id="lease-unmarked-row"><span id="unmarked-record-label">Unmarked record one</span>'
  + '<button id="unmarked-record-action">Delete unmarked record</button></div>'
  + '<p id="lease-clock">Tick 0</p><button id="lease-action">Lease action</button>'
  + '<label id="lease-field-label">Lease field<input id="lease-field"></label>'
  + '<label>Lease checkbox<input id="lease-checkbox" type="checkbox"></label>'
  + '<label>Lease input<input id="lease-input" value="before"></label>'
  + '<label>Lease textarea<textarea id="lease-textarea">before</textarea></label>'
  + '<label>Lease select<select id="lease-select"><option value="first">First</option>'
  + '<option value="second">Second</option></select></label>'
  + '<label>Input context <span id="focus-input-context">record one</span>'
  + '<input id="focus-input" value="before"></label>'
  + '<label>Select context <span id="focus-select-context">record one</span>'
  + '<select id="focus-select"><option value="first">First</option><option value="second">Second</option></select></label>'

export const createLeaseFixture = (main: HTMLElement) => {
  let beforeMutation: LeaseMutation = 'none'
  let focusReplacementClicks = 0
  let formStateEvents = 0
  const focusFieldEvents = {
    input: { input: 0, change: 0, blur: 0 },
    select: { input: 0, change: 0, blur: 0 },
  }
  return {
    install: () => {
      main.querySelector<HTMLButtonElement>('#unmarked-record-action')!.addEventListener('click', () => {
        focusReplacementClicks++
      })
      main.querySelector<HTMLButtonElement>('#lease-action')!.onclick = () => main.setAttribute('data-lease-action', 'used')
      main.querySelectorAll('#lease-checkbox, #lease-input, #lease-textarea, #lease-select, #focus-input, #focus-select').forEach((element) => {
        element.addEventListener('input', () => formStateEvents++)
        element.addEventListener('change', () => formStateEvents++)
      })
      for (const kind of ['input', 'select'] as const) {
        const target = main.querySelector<HTMLInputElement | HTMLSelectElement>(`#focus-${kind}`)!
        target.addEventListener('input', () => focusFieldEvents[kind].input++)
        target.addEventListener('change', () => focusFieldEvents[kind].change++)
        target.addEventListener('blur', () => focusFieldEvents[kind].blur++)
      }
    },
    beforeAction: async () => {
      const mutation = beforeMutation
      beforeMutation = 'none'
      if (mutation === 'assistant') {
        const assistant = document.createElement('div'); assistant.setAttribute('data-nessie-site-agent-ignore', '')
        assistant.textContent = 'Assistant presentation changed'; document.body.append(assistant)
        assistant.setAttribute('data-assistant-state', 'closed')
      }
      if (mutation === 'business') main.querySelector('h1')!.textContent = 'Changed business page'
      if (mutation === 'interaction') main.querySelector<HTMLInputElement>('[aria-label="Uncontrolled choice"]')!.click()
      if (mutation === 'attribute-noop') {
        const field = main.querySelector<HTMLInputElement>('#lease-field')!
        field.setAttribute('name', 'temporary')
        field.removeAttribute('name')
      }
      if (mutation === 'attribute-change') {
        main.querySelector<HTMLInputElement>('#lease-field')!.setAttribute('name', 'different-record')
      }
      if (mutation !== 'none') await new Promise((resolve) => setTimeout(resolve, 0))
    },
    setBeforeMutation: (mutation: LeaseMutation) => { beforeMutation = mutation },
    replaceUnmarkedLabelOnFocus: () => {
      const button = main.querySelector<HTMLButtonElement>('#unmarked-record-action')!
      button.addEventListener('focus', () => {
        main.querySelector('#unmarked-record-label')!.textContent = 'Unmarked record two'
      }, { once: true })
    },
    getFocusReplacementClicks: () => focusReplacementClicks,
    replaceFocusContextOnFocus: (kind: 'input' | 'select') => {
      const target = main.querySelector<HTMLInputElement | HTMLSelectElement>(`#focus-${kind}`)!
      const context = main.querySelector(`#focus-${kind}-context`)!
      target.addEventListener('focus', () => { context.textContent = 'record two' }, { once: true })
    },
    abortOnFocus: (kind: 'input' | 'select', abort: () => void) => {
      main.querySelector<HTMLInputElement | HTMLSelectElement>(`#focus-${kind}`)!
        .addEventListener('focus', abort, { once: true })
    },
    replaceFocusContextOnInput: (kind: 'input' | 'select') => {
      const target = main.querySelector<HTMLInputElement | HTMLSelectElement>(`#focus-${kind}`)!
      const context = main.querySelector(`#focus-${kind}-context`)!
      target.addEventListener('input', () => { context.textContent = 'record three' }, { once: true })
    },
    revertInputValueOnMicrotask: () => {
      const target = main.querySelector<HTMLInputElement>('#focus-input')!
      target.addEventListener('input', () => queueMicrotask(() => { target.value = 'reverted after input' }), { once: true })
    },
    getFocusFieldEvents: (kind: 'input' | 'select') => ({ ...focusFieldEvents[kind] }),
    getFormStateEvents: () => formStateEvents,
    tickClock: () => {
      const clock = main.querySelector<HTMLElement>('#lease-clock')!
      const tick = Number(clock.textContent?.replace('Tick ', '') ?? 0) + 1
      clock.textContent = `Tick ${tick}`
    },
    changeFormStateWithoutEvents: () => {
      main.querySelector<HTMLInputElement>('#lease-checkbox')!.checked = true
      main.querySelector<HTMLInputElement>('#lease-checkbox')!.indeterminate = true
      main.querySelector<HTMLInputElement>('#lease-input')!.value = 'changed without events'
      main.querySelector<HTMLTextAreaElement>('#lease-textarea')!.value = 'changed without events'
      main.querySelector<HTMLSelectElement>('#lease-select')!.selectedIndex = 1
    },
    changeLeaseTarget: () => main.querySelector<HTMLButtonElement>('#lease-action')!
      .setAttribute('aria-label', 'Changed lease action'),
    disableLeaseTarget: () => { main.querySelector<HTMLButtonElement>('#lease-action')!.disabled = true },
    privatizeLeaseAncestor: () => main.querySelector('#lease-field-label')!.setAttribute('data-nessie-private', ''),
  }
}
