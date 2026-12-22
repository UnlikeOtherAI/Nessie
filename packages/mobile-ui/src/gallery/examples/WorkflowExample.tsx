import { useState } from 'react'
import { NessieListRow } from '../../lists/NessieListRow'
import { NessieSection } from '../../lists/NessieSection'
import { NessieTopBar } from '../../screens/NessieBars'
import { NessiePageHeader, NessiePageMargin, NessieScreen } from '../../screens/NessieScreen'
import { NessieWorkflowCanvas, type NessieWorkflowNode } from '../../screens/NessieWorkflowCanvas'
import type { ExampleProps } from '../furniture'

export const workflowLabels = {
  zoomOut: 'Zoom out', zoomIn: 'Zoom in', reset: 'Reset zoom', fit: 'Fit workflow', connect: 'Connect',
}

/** The canvas and the list share selection so a connection can also be made without dragging. */
export function WorkflowExample({ onBack }: ExampleProps) {
  const [selected, select] = useState<string | null>('sort')
  const [pending, begin] = useState<number | null>(null)
  const [targets, setTargets] = useState(['reply', 'check'])
  const ports = ['Delivery', 'Other']
  const [nodes, update] = useState<NessieWorkflowNode[]>([
    { id: 'sort', title: 'Sort the request', position: { x: 0, y: 0 }, detail: 'Classify',
      icon: 'sparkles', ports, input: false },
    { id: 'reply', title: 'Send an update', position: { x: 304, y: -60 }, icon: 'send', tone: 'success',
      output: false },
    { id: 'check', title: 'Ask the team', position: { x: 304, y: 112 }, icon: 'checklist', tone: 'warning',
      output: false },
  ])
  const connect = (index: number, id: string) => setTargets(old => old.map((value, i) => i === index ? id : value))
  const choose = (id: string | null) => {
    if (pending !== null && id && id !== 'sort') connect(pending, id)
    begin(null)
    select(id)
  }
  return (
    <NessieScreen surface="grouped"
      topBar={<NessieTopBar title="Workflow" leading={{ kind: 'back', onPress: onBack }} />}>
      <NessiePageHeader title="Customer requests" subtitle="Drag a step or connect an outcome to a step." />
      <NessiePageMargin>
        <NessieWorkflowCanvas
          nodes={nodes.map(node => ({ ...node, selected: selected === node.id }))}
          links={targets.map((target, port) => ({ id: 'path-' + port, source: 'sort', target, port,
            label: ports[port]!, selected: selected === 'path-' + port }))}
          labels={workflowLabels}
          onSelect={choose}
          onLink={id => { begin(null); select(id) }}
          onMove={(id, position) => {
            update(old => old.map(node => node.id === id ? { ...node, position } : node))
            select(id)
          }}
          onConnect={(_, index, target) => {
            if (target) connect(index, target)
            begin(target ? null : index)
          }}
        />
      </NessiePageMargin>
      <NessieSection title={pending === null ? 'Steps' : 'Choose the next step'}>
        {nodes.map(node => <NessieListRow key={node.id} title={node.title} onPress={() => choose(node.id)}
          subtitle={selected === node.id ? 'Selected' : undefined} />)}
      </NessieSection>
    </NessieScreen>
  )
}
