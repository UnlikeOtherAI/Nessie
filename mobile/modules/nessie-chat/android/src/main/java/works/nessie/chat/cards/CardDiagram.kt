package works.nessie.chat

import android.content.Context
import android.view.accessibility.AccessibilityManager
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

/** A node of a team or workflow picture, read as words. */
internal class DiagramNode(val id: String, val name: String, val detail: String, val path: String = "")

/** What leaves a node: the relationship in words, and what it is for. */
internal class DiagramEdge(val from: String, val text: String, val detail: String = "")

/** A picture as a readable list: each node with what it does, then whom it hands to. Ids are never shown. */
@Composable
private fun DiagramList(session: PageSession, nodes: List<DiagramNode>, edges: List<DiagramEdge>) {
    nodes.forEach { node ->
        key(node.id) {
            NessieInset {
                if (node.path.isEmpty()) CardText(node.name, NessieTextRole.BodyStrong)
                else CardLink(session, node.name, node.path)
                CardText(node.detail, NessieTextRole.Footnote, NessieColorRole.InkMuted)
                edges.filter { it.from == node.id }.forEach { edge ->
                    CardText(edge.text, NessieTextRole.Footnote)
                    CardText(edge.detail, NessieTextRole.Caption, NessieColorRole.InkMuted)
                }
            }
        }
    }
}

internal fun diagramLabels(t: PageCopy) = NessieWorkflowLabels(
    zoomOut = t("Zoom out"), zoomIn = t("Zoom in"), reset = t("Actual size"), fit = t("Fit to screen"), connect = "",
)

/**
 * A drawn picture, a larger copy of it, and the same content as a list. A person who hears the screen gets the
 * list first. A tapped node opens its [DiagramNode.path].
 */
@Composable
internal fun CardDiagram(
    session: PageSession, picture: NessieDiagram, nodes: List<DiagramNode>, edges: List<DiagramEdge>,
) {
    if (picture.nodes.isEmpty()) return
    val t = session.copy
    val context = LocalContext.current
    var listed by rememberSaveable {
        val service = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
        mutableStateOf(service?.isTouchExplorationEnabled == true)
    }
    var expanded by rememberSaveable { mutableStateOf(false) }
    val labels = remember(t) { diagramLabels(t) }
    val open: (String) -> Unit = { id ->
        nodes.firstOrNull { it.id == id }?.path?.takeIf { it.isNotEmpty() }?.let {
            expanded = false
            session.open(it)
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        if (listed) DiagramList(session, nodes, edges)
        else NessieWorkflowCanvas(picture, labels, onOpen = open, onExpand = { expanded = true })
        NessieButtonRow {
            if (!listed) NessieButton(t("Expand diagram"), { expanded = true }, size = NessieButtonSize.Compact)
            NessieButton(t(if (listed) "Show as diagram" else "Show as list"), { listed = !listed },
                variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact)
        }
    }
    NessieSheet(picture.name, expanded, { expanded = false }, size = NessieSheetSize.Large, scrolls = false) {
        NessieWorkflowCanvas(
            picture, labels, Modifier.weight(1f), NessieDiagramStyle.Explorable, onOpen = open)
    }
}

/** A specialist team (`AgentSpecialistGraph`), as admin/src/lib/specialist-team-diagram.ts draws it. */
@Composable
internal fun CardTeamDiagram(card: ConversationCard, graph: JSONObject, links: Boolean = true) {
    val t = card.t
    val root = graph.text("rootAgentId")
    val job = graph.text("rootRunId")
    val names = mutableMapOf<String, String>()
    val boxes = mutableListOf<NessieDiagramNode>()
    val nodes = graph.rows("nodes").map { node ->
        val id = node.text("agentId")
        val temporary = node.optBoolean("temporary")
        val label = if (temporary) "${t("Temporary")}: ${node.text("name")}" else node.text("name")
        names[id] = label
        val path = if (temporary && node.text("runId").isNotEmpty()) "/admin/agents/${segment(root)}?tab=activity"
            else "/admin/agents/${segment(id)}?tab=sub-agents" +
                if (id == root && job.isNotEmpty()) "&job=${segment(job)}" else ""
        val role = node.text("role")
        boxes.add(NessieDiagramNode(id, label, role, dashed = temporary, opens = links))
        DiagramNode(id, if (role.isEmpty()) label else "$label: $role", "", if (links) path else "")
    }
    val arrows = mutableListOf<NessieDiagramLink>()
    val edges = graph.rows("edges").mapNotNull { edge ->
        val target = names[edge.text("specialistAgentId")] ?: return@mapNotNull null
        val temporary = edge.optBoolean("temporary")
        val words = if (temporary) t("Starts temporary worker %@", target) else t("Assigns work to %@", target)
        val disabled = if (edge.opt("enabled") == false) t("Disabled") else ""
        arrows.add(NessieDiagramLink(edge.text("coordinatorAgentId"), edge.text("specialistAgentId"), disabled,
            if (temporary) NessieDiagramLine.Dotted else NessieDiagramLine.Solid))
        DiagramEdge(edge.text("coordinatorAgentId"), if (disabled.isEmpty()) words else "$words — $disabled")
    }
    CardDiagram(card.session, NessieDiagram(t("Sub-agents"), boxes, arrows), nodes, edges)
    TeamDiagramLegend(card.session, arrows.any { it.line == NessieDiagramLine.Dotted })
}

/** What the arrows of a team mean; a dashed one is explained only where one is drawn. */
@Composable
internal fun TeamDiagramLegend(session: PageSession, temporary: Boolean) {
    val t = session.copy
    val legend = t("An arrow points from an agent to a sub-agent it hands work to.")
    val more = if (temporary) " " + t("A dashed arrow is a temporary helper started for one job.") else ""
    NessieText(legend + more, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
}

/** The proposed operating plan on an agent card (`AgentCardDiagram`). Its boxes are tinted by readiness. */
@Composable
internal fun CardPlanDiagram(card: ConversationCard, diagram: JSONObject) {
    val t = card.t
    fun status(raw: String) = when (raw) {
        "ready" -> t("Ready")
        "needs_setup" -> t("Needs setup")
        else -> t("Unverified")
    }
    fun relation(raw: String) = when (raw) {
        "delegation" -> t("Delegates")
        "read" -> t("Reads")
        "write" -> t("Writes")
        "sync" -> t("Synchronises")
        else -> t("Activates")
    }
    val names = diagram.rows("nodes").associate { it.id to it.text("label") }
    val boxes = mutableListOf<NessieDiagramNode>()
    val nodes = diagram.rows("nodes").map { node ->
        val raw = if (node.text("kind") == "system") node.text("systemScope") else node.text("kind")
        val kind = when (raw) {
            "agent" -> t("Agent")
            "internal" -> t("Internal system")
            "external" -> t("External system")
            else -> t("Trigger")
        }
        val state = status(node.text("status"))
        boxes.add(NessieDiagramNode(
            node.id, node.text("label"), "$kind · $state",
            shape = when (raw) {
                "agent" -> NessieDiagramShape.Rounded
                "internal", "external" -> NessieDiagramShape.Rectangle
                else -> NessieDiagramShape.Stadium
            },
            tone = when (node.text("status")) {
                "ready" -> NessieTone.Success
                "needs_setup" -> NessieTone.Warning
                else -> null
            },
        ))
        DiagramNode(node.id, "${node.text("label")} · $kind · $state", node.text("detail"))
    }
    val arrows = mutableListOf<NessieDiagramLink>()
    val edges = diagram.rows("edges").map { edge ->
        val kind = relation(edge.text("kind"))
        val words = "$kind: ${edge.text("label")} · ${status(edge.text("status"))}"
        arrows.add(NessieDiagramLink(edge.text("from"), edge.text("to"), words))
        DiagramEdge(edge.text("from"), "$kind → ${names[edge.text("to")].orEmpty()} — $words", edge.text("detail"))
    }
    CardText(t("Proposed operating plan"), NessieTextRole.BodyStrong)
    CardText(t("A proposal, not a live connection. Arrows name delegation, data flow or activation; " +
        "readiness shows what still needs checking or setup."), NessieTextRole.Caption, NessieColorRole.InkMuted)
    CardDiagram(card.session, NessieDiagram(t("Proposed operating plan"), boxes, arrows), nodes, edges)
}
