package works.nessie.ui.gallery

import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import works.nessie.ui.NessieDiagram
import works.nessie.ui.NessieDiagramDirection
import works.nessie.ui.NessieDiagramGroup
import works.nessie.ui.NessieDiagramLine
import works.nessie.ui.NessieDiagramLink
import works.nessie.ui.NessieDiagramNode
import works.nessie.ui.NessieDiagramShape
import works.nessie.ui.NessieDiagramStyle
import works.nessie.ui.NessieDiagramTip
import works.nessie.ui.NessieSize
import works.nessie.ui.NessieTone
import works.nessie.ui.NessieWorkflowCanvas

internal val diagramSample = NessieDiagram(
    name = "How a request is handled",
    nodes = listOf(
        NessieDiagramNode("mail", "New email", shape = NessieDiagramShape.Stadium),
        NessieDiagramNode("sort", "Needs a person?", shape = NessieDiagramShape.Diamond),
        NessieDiagramNode("lead", "Support lead", "Plans the answer", tone = NessieTone.Success, opens = true,
            group = "team"),
        NessieDiagramNode("writer", "Writer", "Drafts it", dashed = true, group = "team"),
        NessieDiagramNode("crm", "Customer record", shape = NessieDiagramShape.Cylinder, tone = NessieTone.Warning),
    ),
    links = listOf(
        NessieDiagramLink("mail", "sort"),
        NessieDiagramLink("sort", "lead", "Yes"),
        NessieDiagramLink("sort", "crm", "No"),
        NessieDiagramLink("lead", "writer", line = NessieDiagramLine.Dotted),
        NessieDiagramLink("writer", "crm", "Saves", head = NessieDiagramTip.Circle),
    ),
    groups = listOf(NessieDiagramGroup("team", "Support team")),
)

/** The same picture in the ways it stands in a screen. */
@Composable
internal fun DiagramSpecimens() {
    Specimen("NessieWorkflowCanvas · diagram", "Fitted to the column: boxes place themselves.") {
        NessieWorkflowCanvas(diagramSample, workflowLabels, onOpen = {}, onExpand = noop)
    }
    Specimen("NessieWorkflowCanvas · explorable", "Opened larger: drag to move, pinch to zoom.") {
        NessieWorkflowCanvas(
            diagramSample.copy(direction = NessieDiagramDirection.Rightward), workflowLabels,
            Modifier.height(NessieSize.workflowHeight), NessieDiagramStyle.Explorable, onOpen = {},
        )
    }
}
