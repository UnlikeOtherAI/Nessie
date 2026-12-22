package works.nessie.ui.gallery

import androidx.compose.runtime.*
import androidx.compose.ui.geometry.Offset
import works.nessie.ui.*

internal val workflowLabels = NessieWorkflowLabels("Zoom out", "Zoom in", "Reset zoom", "Fit workflow", "Connect")

/** The canvas and the list below it share selection and connection handling. */
@Composable
internal fun WorkflowExample(onBack: () -> Unit) {
    var selected by remember { mutableStateOf<String?>("sort") }
    var pending by remember { mutableStateOf<Int?>(null) }
    val positions = remember { mutableStateMapOf("sort" to Offset.Zero, "reply" to Offset(304f, -60f),
        "check" to Offset(304f, 112f)) }
    val targets = remember { mutableStateListOf("reply", "check") }
    val ports = listOf("Delivery", "Other")
    val nodes = listOf(
        NessieWorkflowNode("sort", positions.getValue("sort"), "Sort the request", "Classify", NessieIconName.Sparkles,
            ports = ports, input = false, selected = selected == "sort"),
        NessieWorkflowNode("reply", positions.getValue("reply"), "Send an update", icon = NessieIconName.Send,
            tone = NessieTone.Success, output = false, selected = selected == "reply"),
        NessieWorkflowNode("check", positions.getValue("check"), "Ask the team", icon = NessieIconName.Checklist,
            tone = NessieTone.Warning, output = false, selected = selected == "check"),
    )
    val links = targets.mapIndexed { index, id ->
        NessieWorkflowLink("path-$index", "sort", id, ports[index], index, selected == "path-$index")
    }
    fun select(id: String?) {
        if (id != null && id != "sort") pending?.let { targets[it] = id }
        pending = null
        selected = id
    }
    NessieScreen(surface = NessieScreenSurface.Grouped, topBar = {
        NessieTopBar("Workflow", leading = NessieBarLeading.Back(onBack))
    }) {
        NessiePageHeader("Customer requests", subtitle = "Drag a step or connect an outcome to a step.")
        NessiePageMargin {
            NessieWorkflowCanvas(nodes, links, workflowLabels, ::select, { pending = null; selected = it },
                onMove = { id, point -> positions[id] = point; selected = id },
                onConnect = { _, index, target ->
                    if (target != null) targets[index] = target
                    pending = if (target == null) index else null
                })
        }
        NessieSection(title = if (pending == null) "Steps" else "Choose the next step") {
            for (node in nodes) NessieListRow(node.title, subtitle = if (selected == node.id) "Selected" else null,
                onClick = { select(node.id) })
        }
    }
}
