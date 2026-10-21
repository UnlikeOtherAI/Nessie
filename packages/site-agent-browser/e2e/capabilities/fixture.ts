import { createPageTools, registerPageWebMcp, registerSiteAgentCapabilities, registerSiteAgentControl,
  siteAgentHostRoots } from '../../src/index.js'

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
const tools = createPageTools({ document, epoch: () => epoch, roots: () => siteAgentHostRoots(document),
  showHelp: () => false, back: () => render('list'), onCapabilitiesChanged: () => { epoch = crypto.randomUUID(); retired++ } })
let draft = 'Original item'
let cleanupEditor = () => undefined
let recordController = new AbortController()
let nativeCalls = 0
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
    main.innerHTML = '<h1>Items</h1><table><tbody><tr tabindex="0"><td>Sample item</td></tr></tbody></table>'
      + '<details><summary>Advanced options</summary><p>Additional page functionality</p></details>'
    main.querySelector('tr')!.addEventListener('click', () => render('detail'))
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
    main.querySelector<HTMLElement>('#menu-open')!.onclick = () => { main.querySelector<HTMLElement>('#menu')!.hidden = false }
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
render('list')
await registerRecord(1)
const disposeNative = await registerPageWebMcp(document, tools, () => siteAgentHostRoots(document))
fixtureWindow.capabilitiesFixture = {
  tools, nativeAvailable, getEpoch: () => epoch, getRetired: () => retired,
  registerRecord, removeRecord: () => recordController.abort(), getNativeCalls: () => nativeCalls,
  getLocalCalls: () => localCalls, removeLocal: () => unregisterLocal(),
  nativeNames: async () => (await context.getTools()).map(({ name }) => name),
  executePublished: async () => {
    const tool = (await context.getTools()).find(({ name }) => name.includes('canvas_selection'))!
    return JSON.parse(await context.executeTool(tool, {}, { signal: new AbortController().signal }))
  },
  dispose: () => { unregisterLocal(); cleanupEditor(); recordController.abort(); disposeNative(); tools.dispose() },
}
