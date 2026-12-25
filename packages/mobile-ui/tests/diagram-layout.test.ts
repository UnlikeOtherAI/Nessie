import test from 'node:test'
import assert from 'node:assert/strict'
import { layoutDiagram, type DiagramRect, type NessieDiagram } from '../src/screens/diagramLayout'

const layout = (diagram: Omit<NessieDiagram, 'name'>) => layoutDiagram({ name: 'Test', ...diagram }, kind =>
  kind === 'node' ? { width: 100, height: 40 } : kind === 'label' ? { width: 60, height: 20 } : { width: 0, height: 0 })
const node = (id: string, group?: string) => ({ id, title: id, group })
const overlap = (a: DiagramRect, b: DiagramRect) => a.x < b.x + b.width && b.x < a.x + a.width
  && a.y < b.y + b.height && b.y < a.y + a.height

test('arrows run in each direction', () => {
  for (const direction of ['downward', 'upward', 'rightward', 'leftward'] as const) {
    const { boxes, routes } = layout({ direction, nodes: [node('a'), node('b')],
      links: [{ source: 'a', target: 'b' }] })
    const from = boxes.get('a')!
    const into = boxes.get('b')!
    const gap = { downward: into.y - from.y, upward: from.y - into.y, rightward: into.x - from.x,
      leftward: from.x - into.x }[direction]
    assert.ok(gap > 40, direction)
    assert.equal(routes.length, 1)
  }
})

test('a circle is drawn both ways, and an arrow back starts where it leaves', () => {
  const { boxes, routes } = layout({ nodes: [node('a'), node('b'), node('c')],
    links: [{ source: 'a', target: 'b' }, { source: 'b', target: 'a', label: 'back' }, { source: 'c', target: 'c' }] })
  assert.equal(routes.length, 3)
  const back = routes.find(route => route.link === 1)!
  assert.ok(back.label)
  assert.equal(back.points[0]!.y, boxes.get('b')!.y)
  assert.ok(!overlap(boxes.get('a')!, boxes.get('c')!) && !overlap(boxes.get('b')!, boxes.get('c')!))
})

test('a group holds its nodes and keeps others out', () => {
  const { boxes, groups } = layout({
    nodes: [node('a', 'team'), node('b', 'inner'), node('c')],
    links: [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }],
    groups: [{ id: 'team', title: 'Team' }, { id: 'inner', title: '', parent: 'team' }],
  })
  assert.deepEqual(groups, ['team', 'inner'])
  assert.ok(overlap(boxes.get('team')!, boxes.get('a')!))
  assert.ok(overlap(boxes.get('inner')!, boxes.get('b')!))
  assert.ok(!overlap(boxes.get('team')!, boxes.get('c')!))
})

test('groups that hold each other and links to nothing are survived', () => {
  const result = layout({
    nodes: [node('a', 'one')], links: [{ source: 'a', target: 'missing' }],
    groups: [{ id: 'one', title: 'One', parent: 'two' }, { id: 'two', title: 'Two', parent: 'one' }],
  })
  assert.ok(result.boxes.get('a'))
  assert.equal(result.routes.length, 0)
  assert.deepEqual(layout({ nodes: [], links: [] }).size, { width: 0, height: 0 })
})
