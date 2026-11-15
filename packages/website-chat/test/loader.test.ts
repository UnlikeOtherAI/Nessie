import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { WebsiteChatPublicConfig } from '@nessie/schemas'
import type { WebsiteChatHandle, WebsiteChatI18n, WebsiteChatTransport } from '../src/index.js'
import { bootLoader, refusalLine, type LoaderDeps, type LoaderScope } from '../src/loader/boot.js'
import { DEMO_CONFIG } from '../src/transport/demo.js'

const SCRIPT = { src: 'https://api.nessie.works/widget/v1/chat.js?v=3', key: 'wc_k' }

const transportAnswering = (config: Promise<WebsiteChatPublicConfig>): WebsiteChatTransport => ({
  config: () => config,
  start: () => Promise.reject(new Error('unused')),
  resume: () => Promise.resolve(null),
  send: () => Promise.reject(new Error('unused')),
  events: () => Promise.resolve({ events: [], cursor: null }),
})

const fakeDeps = (scope: LoaderScope, config = Promise.resolve(DEMO_CONFIG)) => {
  const adapters: WebsiteChatI18n[] = []
  const lines: string[] = []
  const origins: string[] = []
  const handles: { opened: number; closed: number; destroyed: number }[] = []
  const deps: LoaderDeps = {
    scope,
    script: SCRIPT,
    createTransport: (apiOrigin, key) => {
      origins.push(`${apiOrigin} ${key}`)
      return transportAnswering(config)
    },
    mount: (): WebsiteChatHandle => {
      const counts = { opened: 0, closed: 0, destroyed: 0 }
      handles.push(counts)
      return {
        open: () => { counts.opened += 1 },
        close: () => { counts.closed += 1 },
        update: () => {},
        setI18n: (adapter) => { adapters.push(adapter) },
        show: () => {},
        destroy: () => { counts.destroyed += 1 },
      }
    },
    info: (line) => lines.push(line),
  }
  return { deps, lines, origins, handles, adapters }
}

describe('the loader', () => {
  it('mounts once from the script tag and exposes window.NessieChat', async () => {
    const scope: LoaderScope = {}
    const { deps, lines, origins, handles } = fakeDeps(scope)
    const api = await bootLoader(deps)
    assert.ok(api)
    assert.equal(scope.NessieChat, api)
    assert.deepEqual(origins, ['https://api.nessie.works wc_k'])
    assert.equal(handles.length, 1)
    assert.deepEqual(lines, [])
    api.open()
    api.close()
    assert.deepEqual(handles[0], { opened: 1, closed: 1, destroyed: 0 })
    api.destroy()
    assert.equal(handles[0]?.destroyed, 1)
    assert.equal(scope.NessieChat, undefined)
  })

  it('refuses a second mount on the same page', async () => {
    const scope: LoaderScope = {}
    const first = fakeDeps(scope)
    const api = await bootLoader(first.deps)
    const second = fakeDeps(scope)
    assert.equal(await bootLoader(second.deps), null)
    assert.equal(second.handles.length, 0)
    assert.equal(second.lines.length, 1)
    assert.match(second.lines[0] ?? '', /already on this page/)
    assert.equal(scope.NessieChat, api, 'the first mount stays')
  })

  it('claims the page before the config arrives, so a tag loaded meanwhile is refused too', async () => {
    const scope: LoaderScope = {}
    let answer: (config: WebsiteChatPublicConfig) => void = () => {}
    const pending = new Promise<WebsiteChatPublicConfig>((resolve) => { answer = resolve })
    const first = fakeDeps(scope, pending)
    const booting = bootLoader(first.deps)
    const second = fakeDeps(scope)
    assert.equal(await bootLoader(second.deps), null)
    answer(DEMO_CONFIG)
    assert.ok(await booting)
    assert.equal(first.handles.length, 1)
    assert.equal(second.handles.length, 0)
  })

  it('mounts nothing and says why when the API refuses the key', async () => {
    const scope: LoaderScope = {}
    const { deps, lines, handles } = fakeDeps(scope, Promise.reject(new Error('ORIGIN_NOT_ALLOWED')))
    assert.equal(await bootLoader(deps), null)
    assert.equal(handles.length, 0)
    assert.equal(scope.NessieChat, undefined)
    assert.deepEqual(lines, ["Nessie chat did not load: this page's domain is not in the widget's allowed domains"])
    assert.equal(refusalLine(new Error('HTTP_404')), 'Nessie chat did not load: no widget has this key')
    assert.equal(refusalLine(new Error('WIDGET_TURNED_OFF')), 'Nessie chat did not load: the chat is turned off in Nessie')
    assert.equal(refusalLine(new TypeError('Failed to fetch')), 'Nessie chat did not load: Failed to fetch')
  })

  it('needs a data-key on the tag', async () => {
    const scope: LoaderScope = {}
    const { deps, lines, handles } = fakeDeps(scope)
    deps.script = { src: SCRIPT.src, key: undefined }
    assert.equal(await bootLoader(deps), null)
    assert.equal(handles.length, 0)
    assert.match(lines[0] ?? '', /data-key/)
    assert.equal(scope.NessieChat, undefined)
  })
})

it('retains a website adapter arriving before mount and refreshes it after catalogue loading', async () => {
  const scope: LoaderScope = {}
  let answer!: (config: WebsiteChatPublicConfig) => void
  const pending = new Promise<WebsiteChatPublicConfig>((resolve) => { answer = resolve })
  const fixture = fakeDeps(scope, pending)
  const booting = bootLoader(fixture.deps)
  const early = { locale: 'cs', translate: () => 'První překlad' }
  scope.NessieChat!.setI18n(early)
  answer(DEMO_CONFIG)
  const api = await booting
  assert.deepEqual(fixture.adapters, [early])
  const loaded = { locale: 'de', translate: () => 'Geladene Übersetzung' }
  api!.setI18n(loaded)
  assert.deepEqual(fixture.adapters, [early, loaded])
  assert.equal(scope.NessieChatI18n, loaded)
  api!.destroy()
})
