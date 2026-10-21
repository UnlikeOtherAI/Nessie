import { createPageTools, registerPageWebMcp, registerSiteAgentCapabilities, registerSiteAgentControl,
  siteAgentHostRoots } from '../../src/index.js'
import { isSiteAgentVisible, siteAgentControlName } from '../../src/observer.js'
import { siteAgentEditableControl } from '../../src/editable-control.js'
import { siteAgentInputOperations } from '../../src/control-support.js'

// The fixture models the current document-first draft when this Chrome lacks its experimental native API.
// Production never installs or intercepts document.modelContext.
type FixtureWindow = Window & typeof globalThis & { capabilitiesFixture?: unknown }
const fixtureWindow = window as FixtureWindow
const existing = (document as Document & { modelContext?: { getTools?: unknown } }).modelContext
const nativeAvailable = Boolean(existing?.getTools)
const callbacks = new Map<string, { tool: Record<string, unknown>; signal: AbortSignal }>()
if (!nativeAvailable) {
  class ModelContextFixture extends EventTarget {
    async registerTool(tool: Record<string, unknown>, options: { signal: AbortSignal }) {
      if (callbacks.has(String(tool.name))) throw new Error('duplicate_tool')
      callbacks.set(String(tool.name), { tool, signal: options.signal })
      options.signal.addEventListener('abort', () => {
        callbacks.delete(String(tool.name)); this.dispatchEvent(new Event('toolchange'))
      }, { once: true })
      this.dispatchEvent(new Event('toolchange'))
    }
    async getTools() {
      return [...callbacks.values()].map(({ tool }) => ({ ...tool, window, origin: location.origin }))
    }
    async executeTool(tool: { name: string }, input: unknown, options: { signal: AbortSignal }) {
      const callback = callbacks.get(tool.name)?.tool.execute as
        ((input: unknown, options: { signal: AbortSignal }) => Promise<unknown>) | undefined
      if (!callback) throw new Error('tool_removed')
      return JSON.stringify(await callback(input, options))
    }
  }
  Object.defineProperty(document, 'modelContext', { value: new ModelContextFixture() })
}
const context = (document as Document & { modelContext: {
  registerTool: (tool: Record<string, unknown>, options: { signal: AbortSignal }) => Promise<void>
  getTools: () => Promise<{ name: string }[]>
  executeTool: (tool: { name: string }, input: unknown, options: { signal: AbortSignal }) => Promise<string>
} }).modelContext
let epoch = crypto.randomUUID()
let retired = 0
let beforeMutation: 'none' | 'assistant' | 'business' | 'interaction' | 'attribute-noop' | 'attribute-change' = 'none'
const tools = createPageTools({ document, epoch: () => epoch, roots: () => siteAgentHostRoots(document),
  showHelp: () => false, back: () => render('list'), onCapabilitiesChanged: () => { epoch = crypto.randomUUID(); retired++ },
  beforeAction: async () => {
    const mutation = beforeMutation; beforeMutation = 'none'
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
})
let draft = 'Original item'
let cleanupEditor = () => undefined
let recordController = new AbortController()
let nativeCalls = 0
let formStateEvents = 0
let focusReplacementClicks = 0
const registerRecord = async (version: number) => {
  recordController.abort(); recordController = new AbortController()
  await context.registerTool({ name: 'record_patch', description: 'Update a currently visible record.',
    inputSchema: { type: 'object', required: ['name'], additionalProperties: false,
      properties: { name: { type: 'string', maxLength: version === 1 ? 30 : 40 } } },
    execute: async ({ name }: { name: string }) => { nativeCalls++; draft = name; return { changed: true } },
  }, { signal: recordController.signal })
}
const main = document.querySelector('main')!
const render = (screen: 'list' | 'detail' | 'edit') => {
  cleanupEditor()
  history.pushState({}, '', `/${screen}`)
  if (screen === 'list') {
    main.innerHTML = '<h1>Items</h1><table style="width:100%;table-layout:fixed;border-spacing:12px 0"><tbody>'
      + '<tr tabindex="0"><td>Sample item</td><td></td></tr>'
      + '<tr id="lease-record-row" data-record-id="record-one"><td id="lease-record-label">Lease context</td>'
      + '<td><button id="lease-record-action">Delete record</button></td></tr>'
      + '<tr id="nested-only-row" tabindex="0"><td colspan="2" style="position:relative;height:48px;padding:0;border:0">'
      + '<button id="nested-only-action" style="position:absolute;inset:0;margin:0;display:block;'
      + 'width:100%;height:100%">Nested only action</button></td></tr>'
      + '<tr id="lease-other-row" data-record-id="record-two"><td>Other record</td></tr></tbody></table>'
      + '<div id="lease-unmarked-row"><span id="unmarked-record-label">Unmarked record one</span>'
      + '<button id="unmarked-record-action">Delete unmarked record</button></div>'
      + '<details><summary>Advanced options</summary><p>Additional page functionality</p></details>'
      + '<a href="#details">Item guide</a><button aria-label="Open item options"><svg aria-hidden="true"></svg></button>'
      + '<button id="hit-test-action" style="width:240px;height:48px">Hit test action</button>'
      + '<p id="lease-clock">Tick 0</p><button id="lease-action">Lease action</button>'
      + '<label id="lease-field-label">Lease field<input id="lease-field"></label>'
      + '<label>Lease checkbox<input id="lease-checkbox" type="checkbox"></label>'
      + '<label>Lease input<input id="lease-input" value="before"></label>'
      + '<label>Lease textarea<textarea id="lease-textarea">before</textarea></label>'
      + '<label>Lease select<select id="lease-select"><option value="first">First</option>'
      + '<option value="second">Second</option></select></label>'
      + '<button disabled>Unavailable action</button>'
      + '<label>Uncontrolled choice<input aria-label="Uncontrolled choice" type="checkbox"></label>'
      + '<button style="opacity:0">TRANSPARENT_CONTROL_SENTINEL</button>'
      + '<div style="opacity:0"><button>TRANSPARENT_ANCESTOR_SENTINEL</button><p>TRANSPARENT_TEXT_SENTINEL</p></div>'
    main.querySelector('tr')!.addEventListener('click', () => render('detail'))
    main.querySelector<HTMLButtonElement>('#unmarked-record-action')!.addEventListener('click', () => {
      focusReplacementClicks++
    })
    main.querySelector<HTMLButtonElement>('#hit-test-action')!.addEventListener('click', (event) => {
      const click = event as MouseEvent
      main.setAttribute('data-hit-test-click', `${click.clientX},${click.clientY}`)
    })
    main.querySelector<HTMLButtonElement>('#lease-action')!.onclick = () => main.setAttribute('data-lease-action', 'used')
    main.querySelectorAll('#lease-checkbox, #lease-input, #lease-textarea, #lease-select').forEach((element) => {
      element.addEventListener('input', () => formStateEvents++)
      element.addEventListener('change', () => formStateEvents++)
    })
  } else if (screen === 'detail') {
    main.innerHTML = '<h1>Item details</h1><p></p><button>Edit item</button><button>Back to list</button>'
    main.querySelector('p')!.textContent = draft
    main.querySelectorAll('button')[0]!.onclick = () => render('edit')
    main.querySelectorAll('button')[1]!.onclick = () => render('list')
  } else {
    main.innerHTML = '<h1>Edit item</h1><label>Name<input id="name"></label>'
      + '<label>Due date<input type="date"></label><label>Time<input type="time"></label>'
      + '<label>Month<input type="month"></label><label>Week<input type="week"></label>'
      + '<label>Moment<input type="datetime-local"></label><label>Count<input type="number"></label>'
      + '<label>Colour<input type="color"></label><label>Scale<input type="range" min="0" max="100"></label>'
      + '<label>Locked<input readonly value="private current value"></label>'
      + '<label>Queue<select><option value="inbox">Inbox</option><option value="later">Later</option></select></label>'
      + '<label>Long selector<select id="long-select">'
      + '<option hidden value="HIDDEN_OPTION_SENTINEL">HIDDEN_OPTION_SENTINEL</option>'
      + '<option data-nessie-private value="PRIVATE_OPTION_SENTINEL">PRIVATE_OPTION_SENTINEL</option>'
      + Array.from({ length: 45 }, (_, index) => `<option value="choice-${index}">Choice ${index}</option>`).join('')
      + '<optgroup disabled label="Disabled group"><option value="disabled-choice">Disabled choice</option></optgroup></select></label>'
      + '<button role="switch" aria-checked="false">Enabled</button><button role="tab">Details tab</button>'
      + '<button id="menu-open">Actions</button><div id="menu" role="menu" hidden><button role="menuitem">Archive draft</button></div>'
      + '<div contenteditable="true" role="textbox" aria-label="Description">PRIVATE_RICH_DRAFT_SENTINEL</div>'
      + '<div contenteditable="true">UNREGISTERED_DRAFT_SENTINEL</div><input type="password" value="SECRET_SENTINEL">'
      + '<label>Attachment<input type="file"></label><button id="save">Save item</button><p id="blur-state"></p>'
    const name = main.querySelector<HTMLInputElement>('#name')!
    name.value = draft; name.onblur = () => { draft = name.value; main.querySelector('#blur-state')!.textContent = 'Draft committed on blur' }
    main.querySelector<HTMLElement>('[role="switch"]')!.onclick = (event) => {
      (event.currentTarget as HTMLElement).setAttribute('aria-checked', 'true')
    }
    main.querySelector<HTMLElement>('[role="tab"]')!.onclick = () => main.setAttribute('data-tab', 'details')
    main.querySelector<HTMLElement>('#menu-open')!.onclick = () => {
      const menu = main.querySelector<HTMLElement>('#menu')!
      menu.hidden = false
      menu.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 140, easing: 'ease-out' })
    }
    main.querySelector<HTMLElement>('[role="menuitem"]')!.onclick = () => { main.querySelector<HTMLElement>('#menu')!.hidden = true }
    const editor = main.querySelector<HTMLElement>('[aria-label="Description"]')!
    cleanupEditor = registerSiteAgentControl(editor, { format: 'markdown', fill: async (value) => {
      editor.textContent = value; editor.dispatchEvent(new Event('input', { bubbles: true })); return true
    } })
    main.querySelector<HTMLElement>('#save')!.onclick = () => render('detail')
  }
}
const localRoot = document.querySelector<HTMLElement>('#semantic-owner')!
let localCalls = 0
let unregisterLocal = registerSiteAgentCapabilities(localRoot, [{ name: 'canvas_selection',
  description: 'Read the current visible canvas selection.', inputSchema: { type: 'object', additionalProperties: false },
  annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true },
  execute: async () => { localCalls++; return { selected: 'observed-selection' } },
}])
const duplicateCleanups: (() => void)[] = []
render('list')
await registerRecord(1)
const disposeNative = await registerPageWebMcp(document, tools, () => siteAgentHostRoots(document))
const coverageRole = (element: Element): string => {
  const explicit = element.getAttribute('role')
  if (explicit) return explicit
  if (element instanceof HTMLAnchorElement) return 'link'
  if (element instanceof HTMLButtonElement || element.tagName === 'SUMMARY') return 'button'
  if (element instanceof HTMLInputElement) {
    if (element.type === 'checkbox') return 'checkbox'
    if (element.type === 'radio') return 'radio'
    if (element.type === 'range') return 'slider'
    if (element.type === 'number') return 'spinbutton'
    if (['button', 'submit', 'reset'].includes(element.type)) return 'button'
    return 'textbox'
  }
  if (element instanceof HTMLTextAreaElement) return 'textbox'
  if (element instanceof HTMLSelectElement) return 'combobox'
  return 'control'
}
const coverageOperations = (element: Element): string[] => {
  if (siteAgentEditableControl(element)) return ['click', 'fill']
  if (element instanceof HTMLSelectElement) return ['click', 'select']
  if (element instanceof HTMLInputElement) {
    return siteAgentInputOperations(element.type).filter((operation) => operation !== 'fill' || !element.readOnly)
  }
  if (element instanceof HTMLTextAreaElement) return element.readOnly ? ['click'] : ['click', 'fill']
  return ['click']
}
const coverageInventory = () => {
  const root = siteAgentHostRoots(document)[0] ?? document.body
  const selector = 'button,a[href],input,select,textarea,summary,[role="button"],[role="link"],[role="tab"],'
    + '[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="checkbox"],[role="radio"],'
    + '[role="option"],[role="combobox"],[role="textbox"],[role="searchbox"],[role="slider"],'
    + '[role="spinbutton"],[role="switch"],[role="treeitem"],[tabindex],[data-nessie-site-agent-gestures],'
    + '[contenteditable]'
  const candidates = [...document.querySelectorAll<HTMLElement>(selector)]
  const supported: { role: string; name: string; operations: string[] }[] = []
  const excluded = { covered: 0, disabled: 0, fileInputs: 0, hidden: 0, private: 0,
    unsupportedEditable: 0, unnamed: 0 }
  for (const element of candidates) {
    const role = element.getAttribute('role') ?? ''
    const nativeCandidate = ['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY'].includes(element.tagName)
    const roleCandidate = ['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'checkbox',
      'radio', 'option', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'switch', 'treeitem'].includes(role)
    if (!nativeCandidate && !roleCandidate && !element.hasAttribute('data-nessie-site-agent-gestures')
      && !(element instanceof HTMLElement && element.tabIndex >= 0) && !siteAgentEditableControl(element)
      && !element.hasAttribute('contenteditable')) continue
    if (element instanceof HTMLInputElement && element.type === 'file') { excluded.fileInputs++; continue }
    if (element.hasAttribute('contenteditable') && !siteAgentEditableControl(element)) {
      if (element.getClientRects().length > 0) excluded.unsupportedEditable++
      else excluded.hidden++
      continue
    }
    if (element.matches('[data-nessie-private], [data-nessie-site-agent-ignore], [hidden], [inert], [aria-hidden="true"]')
      || element.closest('[data-nessie-private], [data-nessie-site-agent-ignore], [hidden], [inert], [aria-hidden="true"]')
      || (element instanceof HTMLInputElement && ['password', 'hidden'].includes(element.type))) {
      excluded.private++; continue
    }
    if (!isSiteAgentVisible(element)) { excluded.hidden++; continue }
    if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') {
      excluded.disabled++; continue
    }
    if (!root.contains(element)) { excluded.covered++; continue }
    const operations = coverageOperations(element)
    if (!operations.length) continue
    const name = siteAgentControlName(element).replace(/\s+/g, ' ').trim().slice(0, 160)
    if (!name) { excluded.unnamed++; continue }
    supported.push({ role: coverageRole(element), name, operations })
  }
  return { supported, excluded }
}
const closeForegroundRoot = () => {
  const root = document.getElementById('foreground-root')
  root?.querySelectorAll('dialog[open]').forEach((dialog) => (dialog as HTMLDialogElement).close())
  root?.querySelectorAll('[popover]:popover-open').forEach((popover) => (popover as HTMLElement).hidePopover())
  root?.remove()
}
fixtureWindow.capabilitiesFixture = {
  tools, nativeAvailable, rootTag: () => siteAgentHostRoots(document)[0]?.tagName,
  getEpoch: () => epoch, getRetired: () => retired,
  registerRecord, removeRecord: () => recordController.abort(), getNativeCalls: () => nativeCalls,
  getLocalCalls: () => localCalls, removeLocal: () => unregisterLocal(),
  coverageInventory,
  coverHitTarget: (targetId: string, mode: 'partial' | 'full') => {
    document.getElementById('site-agent-hit-cover')?.remove()
    const target = document.getElementById(targetId)
    if (!target) throw new Error('hit_test_target_missing')
    target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    const rect = target.getBoundingClientRect()
    const cover = document.createElement('div')
    cover.id = 'site-agent-hit-cover'
    const width = mode === 'partial' ? rect.width / 2 : rect.width
    const height = rect.height
    cover.style.cssText = `position:fixed;left:${rect.left + (rect.width - width) / 2}px;`
      + `top:${rect.top + (rect.height - height) / 2}px;width:${width}px;height:${height}px;`
      + 'z-index:50000;background:rgba(20,20,20,.35);pointer-events:auto'
    document.body.append(cover)
    return { target: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
      cover: { left: rect.left + (rect.width - width) / 2,
        right: rect.left + (rect.width + width) / 2,
        top: rect.top + (rect.height - height) / 2,
        bottom: rect.top + (rect.height + height) / 2 } }
  },
  clearHitTargetCover: () => document.getElementById('site-agent-hit-cover')?.remove(),
  getHitTargetClickPoint: () => main.getAttribute('data-hit-test-click'),
  replaceUnmarkedLabelOnFocus: () => {
    const button = main.querySelector<HTMLButtonElement>('#unmarked-record-action')!
    button.addEventListener('focus', () => {
      main.querySelector('#unmarked-record-label')!.textContent = 'Unmarked record two'
    }, { once: true })
  },
  getFocusReplacementClicks: () => focusReplacementClicks,
  openForegroundRoot: (role: 'dialog' | 'native-dialog' | 'menu' | 'listbox', zIndex = 10_000) => {
    document.getElementById('foreground-root')?.remove()
    const root = document.createElement(role === 'native-dialog' ? 'dialog' : 'div')
    root.id = 'foreground-root'
    if (role !== 'native-dialog') root.setAttribute('role', role)
    root.setAttribute('aria-label', `Foreground ${role}`)
    root.style.cssText = `position:fixed;inset:20px;z-index:${zIndex};background:white;padding:24px`
    root.innerHTML = role === 'listbox'
      ? '<div role="option">Foreground list option</div><button>Foreground action</button>'
      : '<h2>Foreground overlay</h2><label>Overlay name<input aria-label="Overlay name"></label>'
        + '<button>Foreground action</button>'
    document.body.append(root)
    if (role === 'native-dialog') (root as HTMLDialogElement).showModal()
  },
  openOverlayStack: (scenario: 'nested-stacking-context' | 'native-dialogs-open-forward'
    | 'native-dialogs-open-reverse' | 'popover-on-dialog' | 'popover-outside-modal'
    | 'dialog-on-popover' | 'ambiguous-overlays') => {
    closeForegroundRoot()
    const stack = document.createElement('div')
    stack.id = 'foreground-root'
    stack.style.cssText = 'position:relative;z-index:0'
    document.body.append(stack)
    const panel = (label: string, parent: HTMLElement, style: string, tag = 'div') => {
      const element = document.createElement(tag) as HTMLElement
      element.setAttribute('role', 'dialog')
      element.setAttribute('aria-label', label)
      element.style.cssText = style
      element.innerHTML = `<h2>${label}</h2><button>${label} action</button>`
      parent.append(element)
      return element
    }
    if (scenario === 'native-dialogs-open-forward' || scenario === 'native-dialogs-open-reverse') {
      const first = panel('Native dialog first', stack,
        'position:fixed;inset:30px;margin:0;max-width:none;max-height:none;z-index:999999;'
          + 'background:rgb(0,160,80);padding:24px', 'dialog') as HTMLDialogElement
      const second = panel('Native dialog second', stack,
        'position:fixed;inset:30px;margin:0;max-width:none;max-height:none;z-index:0;'
          + 'background:rgb(200,40,40);padding:24px', 'dialog') as HTMLDialogElement
      if (scenario === 'native-dialogs-open-forward') { first.showModal(); second.showModal() }
      else { second.showModal(); first.showModal() }
      return
    }
    if (scenario === 'nested-stacking-context') {
      const lowParent = document.createElement('div')
      lowParent.style.cssText = 'position:fixed;inset:0;z-index:1'
      const highParent = document.createElement('div')
      highParent.style.cssText = 'position:fixed;inset:0;z-index:2'
      stack.append(lowParent, highParent)
      panel('Nested child with large z', lowParent,
        'position:absolute;inset:60px;z-index:999999;background:white;padding:24px')
      panel('Nested context foreground', highParent,
        'position:absolute;inset:100px;z-index:1;background:white;padding:24px')
      return
    }
    if (scenario === 'ambiguous-overlays') {
      panel('Ambiguous left dialog', stack,
        'position:fixed;left:24px;top:24px;width:320px;height:300px;background:white;padding:24px')
      panel('Ambiguous right dialog', stack,
        'position:fixed;right:24px;bottom:24px;width:320px;height:300px;background:white;padding:24px')
      return
    }
    if (scenario === 'popover-on-dialog') {
      const dialog = panel('Top-layer dialog covered', stack,
        'position:fixed;inset:20px;margin:0;background:white;padding:24px', 'dialog') as HTMLDialogElement
      dialog.showModal()
      const popover = panel('Top-layer popover foreground', dialog,
        'position:fixed;inset:100px;background:white;padding:24px')
      popover.setAttribute('popover', 'manual')
      popover.showPopover()
      return
    }
    if (scenario === 'popover-outside-modal') {
      const dialog = panel('Modal dialog foreground', stack,
        'position:fixed;inset:20px;margin:0;background:white;padding:24px', 'dialog') as HTMLDialogElement
      dialog.showModal()
      const popover = panel('Sibling popover outside modal', stack,
        'position:fixed;inset:100px;background:white;padding:24px')
      popover.setAttribute('popover', 'manual')
      popover.showPopover()
      return
    }
    const popover = panel('Top-layer popover covered', stack,
      'position:fixed;inset:100px;background:white;padding:24px')
    popover.setAttribute('popover', 'manual')
    popover.showPopover()
    const dialog = panel('Top-layer dialog foreground', stack,
      'position:fixed;inset:20px;margin:0;background:white;padding:24px', 'dialog') as HTMLDialogElement
    dialog.showModal()
  },
  closeForegroundRoot,
  foregroundRoots: () => siteAgentHostRoots(document).map((root) => root.getAttribute('aria-label')),
  setAssistantPanel: (open: boolean) => {
    document.getElementById('assistant-panel-fixture')?.remove()
    if (!open) return
    const panel = document.createElement('div')
    panel.id = 'assistant-panel-fixture'
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-label', 'Help and chat')
    panel.setAttribute('data-nessie-assistant-panel', '')
    panel.setAttribute('data-nessie-site-agent-ignore', '')
    panel.style.cssText = 'position:fixed;inset:24px;z-index:20000;background:white;padding:24px'
    panel.innerHTML = '<button>Assistant private control</button>'
    document.body.append(panel)
  },
  beforeMutation: (mutation: typeof beforeMutation) => { beforeMutation = mutation },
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
  getFormStateEvents: () => formStateEvents,
  changeLeaseTarget: () => main.querySelector<HTMLButtonElement>('#lease-action')!
    .setAttribute('aria-label', 'Changed lease action'),
  disableLeaseTarget: () => { main.querySelector<HTMLButtonElement>('#lease-action')!.disabled = true },
  privatizeLeaseAncestor: () => main.querySelector('#lease-field-label')!.setAttribute('data-nessie-private', ''),
  coverPageWithDialog: () => {
    const root = document.createElement('div')
    root.id = 'foreground-root'
    root.setAttribute('role', 'dialog')
    root.setAttribute('aria-label', 'Lease test overlay')
    root.style.cssText = 'position:fixed;inset:20px;z-index:10000;background:white;padding:24px'
    root.innerHTML = '<h2>Lease test overlay</h2><button>Close lease test overlay</button>'
    document.body.append(root)
  },
  advanceContext: () => { epoch = crypto.randomUUID() },
  inspectDuringMutation: async () => {
    const clock = main.querySelector<HTMLElement>('#lease-clock')!
    const originalRects = Object.getOwnPropertyDescriptor(Element.prototype, 'getClientRects')!
    const originalNow = Object.getOwnPropertyDescriptor(performance, 'now')
    let tick = 0
    let mutated = false
    Object.defineProperty(performance, 'now', { configurable: true, value: () => tick += 1 })
    Object.defineProperty(Element.prototype, 'getClientRects', { ...originalRects, value: function (this: Element) {
      if (!mutated && this instanceof HTMLElement && this.id === 'lease-action') {
        mutated = true
        clock.textContent = 'Tick during inspection'
      }
      return originalRects.value!.call(this)
    } })
    try { return await tools.inspect() }
    finally {
      Object.defineProperty(Element.prototype, 'getClientRects', originalRects)
      if (originalNow) Object.defineProperty(performance, 'now', originalNow)
      else Reflect.deleteProperty(performance, 'now')
    }
  },
  inspectDuringIndexMutation: async () => {
    const subtle = crypto.subtle
    const previous = Object.getOwnPropertyDescriptor(subtle, 'digest')
    const digest = subtle.digest.bind(subtle)
    let startedResolve!: () => void
    let releaseResolve!: () => void
    const started = new Promise<void>((resolve) => { startedResolve = resolve })
    const released = new Promise<void>((resolve) => { releaseResolve = resolve })
    let paused = false
    tools.invalidate()
    Object.defineProperty(subtle, 'digest', { configurable: true,
      value: async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
        if (!paused) { paused = true; startedResolve(); await released }
        return digest(algorithm, data)
      },
    })
    try {
      const pending = tools.inspect()
      let startTimer: ReturnType<typeof setTimeout> | undefined
      const didStart = await Promise.race([
        started.then(() => true),
        new Promise<false>((resolve) => { startTimer = setTimeout(() => resolve(false), 1500) }),
      ])
      if (startTimer) clearTimeout(startTimer)
      if (!didStart) {
        releaseResolve()
        await pending
        throw new Error('Capability index did not start hashing after explicit invalidation')
      }
      const lateControl = document.createElement('button')
      lateControl.id = 'late-index-control'
      lateControl.textContent = 'Added during capability indexing'
      main.append(lateControl)
      await new Promise((resolve) => setTimeout(resolve, 0))
      releaseResolve()
      return await pending
    } finally {
      if (previous) Object.defineProperty(subtle, 'digest', previous)
      else Reflect.deleteProperty(subtle, 'digest')
    }
  },
  duplicateOwners: () => {
    for (const [index, hidden] of [false, false, true].entries()) {
      const root = document.createElement('div'); root.hidden = hidden
      root.setAttribute('aria-label', `Canvas owner ${index}`); root.textContent = `Canvas owner ${index}`
      document.body.append(root)
      duplicateCleanups.push(registerSiteAgentCapabilities(root, [{ name: 'dashboard_inspect',
        description: 'Inspect a visible dashboard.', inputSchema: { type: 'object', additionalProperties: false },
        execute: async () => ({ owner: index }),
      }]))
    }
  },
  longPage: () => {
    main.innerHTML = '<h1>Long list</h1>' + Array.from({ length: 240 }, (_, index) =>
      `<button style="display:block;height:30px">Row ${index}</button>`).join('')
      + '<button id="footer-action">Distinct footer action</button>'
    main.querySelector<HTMLElement>('#footer-action')!.onclick = () => main.setAttribute('data-footer-used', 'true')
    window.scrollTo(0, 0)
  },
  nativeNames: async () => (await context.getTools()).map(({ name }) => name),
  executePublished: async () => {
    const tool = (await context.getTools()).find(({ name }) => name.includes('canvas_selection'))!
    return JSON.parse(await context.executeTool(tool, {}, { signal: new AbortController().signal }))
  },
  dispose: () => {
    duplicateCleanups.forEach((cleanup) => cleanup())
    unregisterLocal(); cleanupEditor(); recordController.abort(); disposeNative(); tools.dispose()
  },
}
