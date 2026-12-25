package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.geometry.Offset
import works.nessie.ui.*

/** What a person does on a canvas. A locked one only shows and selects. */
internal interface AutoCanvasActions {
    fun select(id: String?)
    fun selectLink(id: String)
    fun move(id: String, position: Offset)
    fun center(position: Offset)

    /** A step, one of its outcomes, and the step it was dragged to. */
    fun connect(id: String, port: String?, target: String?)
}

/** The canvas both workflow designers draw on (`WorkflowCanvas.ts`). It gets names and places, never settings. */
@Composable
internal fun AutoCanvas(
    session: AdminSession, steps: List<AutoStep>, edges: List<AutoEdge>, actions: AutoCanvasActions,
    selected: String?, link: String? = null, locked: Boolean = false,
    /** Watchers of the run: they stand beside the steps and connect to nothing. */
    monitors: Set<String> = emptySet(), describe: (AutoStep) -> String,
) {
    val byId = steps.associateBy { it.id }
    val open = steps.filter { it.type == "classifier" }.associate { step ->
        step.id to AutoClassifier.outcomes(session, step.config).filter { !it.stops }
    }
    val nodes = steps.map { step ->
        val ports = open[step.id].orEmpty()
        val watching = step.id in monitors
        val (icon, tone) = autoStepLook(step.type)
        NessieWorkflowNode(
            step.id, Offset(step.x.toFloat(), step.y.toFloat()), step.label, describe(step), icon = icon, tone = tone,
            ports = ports.map { it.name }, input = !watching && step.type != "trigger",
            output = !watching && (step.type != "classifier" || ports.isNotEmpty()), selected = step.id == selected)
    }
    val links = edges.mapNotNull { edge ->
        val from = byId[edge.from] ?: return@mapNotNull null
        val target = byId[edge.target] ?: return@mapNotNull null
        val ports = open[from.id].orEmpty()
        val port = ports.indexOfFirst { it.id == edge.port }.coerceAtLeast(0)
        NessieWorkflowLink(
            edge.id, from.id, target.id,
            Auto.joined(from.label, ports.getOrNull(port)?.name, target.label, separator = " → "), port,
            edge.id == link)
    }
    val connect = { id: String, port: Int, target: String? ->
        actions.connect(id, open[id]?.getOrNull(port)?.id, target)
    }
    NessiePageMargin {
        NessieWorkflowCanvas(
            nodes = nodes, links = links,
            labels = NessieWorkflowLabels(
                session.adminText("workflows.zoomOut"), session.adminText("workflows.zoomIn"),
                session.adminText("workflows.mobile.reset"), session.adminText("workflows.fitView"),
                session.adminText("workflows.mobile.connect")),
            onSelect = actions::select, onLink = actions::selectLink,
            onMove = if (locked) null else actions::move, onConnect = if (locked) null else connect,
            onCenter = actions::center,
        )
    }
}

private fun autoStepLook(type: String): Pair<NessieIconName, NessieTone> = when (type) {
    "trigger" -> NessieIconName.Play to NessieTone.Warning
    "tool" -> NessieIconName.Apps to NessieTone.Info
    "agent" -> NessieIconName.Bot to NessieTone.Accent
    "classifier" -> NessieIconName.Sparkles to NessieTone.Accent
    else -> NessieIconName.ArrowRightLeft to NessieTone.Success
}
