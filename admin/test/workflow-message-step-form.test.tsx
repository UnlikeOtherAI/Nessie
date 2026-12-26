import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { I18nextProvider } from 'react-i18next'
import { WorkflowNodeConfigFields } from '../src/components/features/workflow-designer/WorkflowNodeConfigFields'
import i18n from '../src/i18n/i18n'
import { buildValidatedWorkflowPayload } from '../src/lib/workflow-designer/validate-nodes'
import type { WorkflowCanvasNode } from '../src/lib/workflow-designer/types'
import { installTestGlobals } from './support/install-test-globals'
import { initializeTestLocalization } from './support/localization-assertions.js'

test('what the Message Send form collects is what the saved step carries', async (t) => {
  const dom = new JSDOM('<main></main>', { url: 'http://localhost/' })
  const { window } = dom
  const restore = installTestGlobals({
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: window.Node,
    document: window.document,
    navigator: window.navigator,
    window,
  })
  await initializeTestLocalization()
  await i18n.changeLanguage('en-GB')
  await i18n.loadNamespaces(['workflows'])
  const { createRoot } = await import('react-dom/client')
  const host = window.document.querySelector('main')!
  const root = createRoot(host)
  t.after(async () => {
    await act(async () => root.unmount())
    restore()
    window.close()
  })

  let config: Record<string, unknown> = { toolName: 'message_send' }
  const node = (): WorkflowCanvasNode => ({
    config, id: 'announce', label: 'Message Send', sourceId: 'message_send', type: 'tool', x: 0, y: 0,
  })
  const render = () => act(async () => root.render(
    <I18nextProvider i18n={i18n}>
      <WorkflowNodeConfigFields
        channels={[{ id: 'channel-1', label: 'Releases', viewerCanPost: true }] as never}
        config={config}
        node={node()}
        onConfigPatch={(patch) => { config = { ...config, ...patch } }}
      />
    </I18nextProvider>,
  ))
  const enter = async (element: Element, prototype: object, value: string, event: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
      element.dispatchEvent(new window.Event(event, { bubbles: true }))
    })
    await render()
  }

  await render()
  await enter(host.querySelector('select')!, window.HTMLSelectElement.prototype, 'channel-1', 'change')
  await enter(host.querySelector('textarea')!, window.HTMLTextAreaElement.prototype, 'Deploy finished', 'input')

  const { graph } = buildValidatedWorkflowPayload({
    connections: [], loadedStepOrder: [], nodes: [node()], preservedSteps: [], workflowName: 'Announce',
  })
  const saved = graph.steps[0] as { input: Record<string, unknown> }
  assert.equal(saved.input.channelId, 'channel-1')
  assert.equal(saved.input.body, 'Deploy finished')
})
