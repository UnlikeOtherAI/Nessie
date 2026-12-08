// Run against the signed-in loopback fixture with an open agent-device session.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const session = process.argv[2]
assert.ok(session, 'Pass the agent-device session for the iPhone Duo')
const fixture = await fetch('http://127.0.0.1:6517/__clients-fixture')
assert.ok(fixture.ok, 'Start the local Clients fixture')
const { marker } = await fixture.json()
assert.equal(typeof marker, 'string')
const receipt = 'Fixture receipt ' + marker

function device(...args) {
  return execFileSync(process.env.AGENT_DEVICE || 'agent-device', ['--session', session, ...args], {
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 90_000,
  })
}

function snapshot() {
  const { data } = JSON.parse(device('snapshot', '--json'))
  assert.equal(data.appBundleId, 'com.unlikeotherai.nessie')
  return data.nodes
}

function label(node, nodes) {
  // The inspector can place a combined button's label on its parent cell.
  while (node && !node.label) node = nodes[node.parentIndex]
  return node?.label ?? ''
}

const button = (nodes, title) => nodes.find(node =>
  node.kind === 'button' && label(node, nodes).split(',')[0] === title)
const page = nodes => nodes.find(node => node.identifier === 'nessie.native.clients')
const menu = nodes => button(nodes, 'Dashboard')
const customer = nodes => button(nodes, 'Casey Morgan')
const thread = nodes => page(nodes) && nodes.some(node => node.label?.includes('casey@acme.example'))
const split = nodes => {
  const row = menu(nodes)?.rect
  const detail = page(nodes)?.rect
  return row && detail && row.x + row.width <= detail.x + 1
}

async function waitFor(description, predicate) {
  const deadline = Date.now() + 30_000
  do {
    const nodes = snapshot()
    if (predicate(nodes)) return nodes
    await delay(250)
  } while (Date.now() < deadline)
  assert.fail('Did not reach ' + description)
}

function press(node) {
  assert.ok(node?.ref, 'Expected an accessible control')
  device('press', '@' + node.ref, '--settle')
}

async function showReceipt() {
  const visible = nodes => nodes.some(node => node.label?.includes(receipt))
  for (let attempt = 0; attempt < 10; attempt++) {
    const nodes = snapshot()
    if (visible(nodes)) return nodes
    const detail = page(nodes)?.rect
    assert.ok(detail, 'Expected the native reader')
    const x = Math.round(detail.x + detail.width * 0.4)
    // Start above the fixed composer so the message list takes the gesture.
    const y = fraction => Math.round(detail.y + detail.height * fraction)
    device('swipe', String(x), String(y(0.48)), String(x), String(y(0.12)), '--count', '2', '--pause-ms', '200')
  }
  return waitFor('the current fixture receipt', visible)
}

device('fold', 'open')
device('orientation', 'portrait')
let nodes = await waitFor('the Clients menu', menu)
press(menu(nodes))
nodes = await waitFor('the Dashboard queue', nodes => page(nodes) && customer(nodes))
press(customer(nodes))
await waitFor('the native conversation', thread)
await showReceipt()
console.log('Read the fixture receipt from the native Dashboard conversation in portrait.')

try {
  device('orientation', 'landscape-left')
  nodes = await waitFor('the conversation beside the Clients menu', nodes => thread(nodes) && split(nodes))
  nodes = await showReceipt()
  assert.ok(split(nodes))
  press(menu(nodes))
  nodes = await waitFor('the Dashboard queue beside the menu', nodes => split(nodes) && customer(nodes))
  press(customer(nodes))
  await waitFor('the reopened conversation', thread)
  await showReceipt()
  console.log('Reopened the same receipt from the landscape Clients sidebar.')

  device('orientation', 'portrait')
  await waitFor('the conversation with Back in portrait', nodes =>
    thread(nodes) && button(nodes, 'Back') && !menu(nodes))
  await showReceipt()

  device('orientation', 'landscape-left')
  const channels = nodes => nodes.find(node => node.identifier === 'duo-tab-channels')
  nodes = await waitFor('the landscape tab rail', nodes => split(nodes) && channels(nodes))
  press(channels(nodes))
  await waitFor('Channels in its web presenter', nodes => !page(nodes) &&
    nodes.some(node => node.kind === 'webview') && nodes.some(node => node.label?.includes('Channels')))
} finally {
  device('orientation', 'portrait')
}
console.log('The conversation survived rotation and sidebar navigation. Channels opened from the landscape rail.')
