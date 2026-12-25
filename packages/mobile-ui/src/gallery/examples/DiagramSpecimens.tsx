import { NessieWorkflowCanvas } from '../../screens/NessieWorkflowCanvas'
import type { NessieDiagram } from '../../screens/diagramLayout'
import { Specimen, noop } from '../furniture'

export const diagramSample: NessieDiagram = {
  name: 'How a request is handled',
  nodes: [
    { id: 'mail', title: 'New email', shape: 'stadium' },
    { id: 'sort', title: 'Needs a person?', shape: 'diamond' },
    { id: 'lead', title: 'Support lead', caption: 'Plans the answer', tone: 'success', opens: true, group: 'team' },
    { id: 'writer', title: 'Writer', caption: 'Drafts it', dashed: true, group: 'team' },
    { id: 'crm', title: 'Customer record', shape: 'cylinder', tone: 'warning' },
  ],
  links: [
    { source: 'mail', target: 'sort' },
    { source: 'sort', target: 'lead', label: 'Yes' },
    { source: 'sort', target: 'crm', label: 'No' },
    { source: 'lead', target: 'writer', line: 'dotted' },
    { source: 'writer', target: 'crm', label: 'Saves', head: 'circle' },
  ],
  groups: [{ id: 'team', title: 'Support team' }],
}

/** The same picture in the two ways it stands in a screen. */
export function DiagramSpecimens() {
  return (
    <>
      <Specimen name="NessieWorkflowCanvas · diagram" note="Fitted to the column: boxes place themselves.">
        <NessieWorkflowCanvas diagram={diagramSample} onOpen={noop} onExpand={noop} />
      </Specimen>
      <Specimen name="NessieWorkflowCanvas · sideways" note="The arrows run to the right.">
        <NessieWorkflowCanvas diagram={{ ...diagramSample, direction: 'rightward' }} onExpand={noop} />
      </Specimen>
    </>
  )
}
