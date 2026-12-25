package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/** A team diagram written into a message, read as admin/src/lib/team-diagram.ts reads it. */
internal data class TeamDiagramNode(val id: String, val label: String)

internal data class TeamDiagramLink(val from: String, val to: String, val label: String, val temporary: Boolean)

internal data class TeamDiagramText(val nodes: List<TeamDiagramNode>, val links: List<TeamDiagramLink>)

private val diagramHeader = Regex("^(?:flowchart|graph)\\s+(?:TD|TB|LR|RL|BT)\\s*;?$")
private val diagramNode = Regex("^([A-Za-z][A-Za-z0-9_-]*)(?:\\[([^\\]\\r\\n]*)\\])?\\s*")
private val diagramArrow = Regex("^(-->|-\\.->)\\s*(?:\\|([^|]*)\\|\\s*)?")

/** Null for anything but the small vocabulary the web draws; the source is shown instead. */
internal fun parseTeamDiagram(source: String): TeamDiagramText? {
    if (source.length > 30_000) return null
    val lines = source.trim().split("\n")
    if (!diagramHeader.matches(lines.first().trim())) return null
    val labels = LinkedHashMap<String, String>()
    val links = mutableListOf<TeamDiagramLink>()
    fun readNode(text: String): Pair<String, String>? {
        val match = diagramNode.find(text) ?: return null
        val id = match.groupValues[1]
        var label = match.groups[2]?.value?.trim()
        if (label != null && label.startsWith('"') && label.endsWith('"')) {
            label = label.drop(1).dropLast(1)
        }
        if (label != null && label.any { it in "<>`" }) return null
        labels[id] = label ?: labels[id] ?: id
        return id to text.substring(match.value.length).trim()
    }
    for (raw in lines.drop(1)) {
        val line = raw.trim().removeSuffix(";").trim()
        if (line.isEmpty() || (line.startsWith("%%") && !line.startsWith("%%{"))) continue
        var current = readNode(line) ?: return null
        while (current.second.isNotEmpty()) {
            val arrow = diagramArrow.find(current.second) ?: return null
            val target = readNode(current.second.substring(arrow.value.length)) ?: return null
            val temporary = arrow.groupValues[1] == "-.->"
            links.add(TeamDiagramLink(current.first, target.first, arrow.groupValues[2], temporary))
            current = target
        }
        if (labels.size > 100 || links.size > 200) return null
    }
    if (labels.isEmpty()) return null
    return TeamDiagramText(labels.map { TeamDiagramNode(it.key, it.value) }, links)
}

/** The proposed team drawn as the web draws it, with the web's note that nothing is saved. */
@Composable
internal fun TeamDiagramPart(session: PageSession, diagram: TeamDiagramText) {
    val t = session.copy
    val names = diagram.nodes.associate { it.id to it.label }
    val edges = diagram.links.map { link ->
        val target = names[link.to].orEmpty()
        val words = if (link.temporary) t("Starts temporary worker %@", target) else t("Assigns work to %@", target)
        DiagramEdge(link.from, if (link.label.isEmpty()) words else "$words — ${link.label}")
    }
    // A label is a name and what the agent does, split at the first colon.
    val boxes = diagram.nodes.map {
        NessieDiagramNode(it.id, it.label.substringBefore(": "), it.label.substringAfter(": ", ""))
    }
    val arrows = diagram.links.map {
        NessieDiagramLink(it.from, it.to, it.label,
            if (it.temporary) NessieDiagramLine.Dotted else NessieDiagramLine.Solid)
    }
    NessieText(t("Proposed · not saved"), role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
    CardDiagram(session, NessieDiagram(t("Sub-agents"), boxes, arrows),
        diagram.nodes.map { DiagramNode(it.id, it.label, "") }, edges)
    TeamDiagramLegend(session, diagram.links.any { it.temporary })
}

/** Any other flowchart, with neutral words: its arrows need not mean handing work over. */
@Composable
internal fun FlowchartPart(session: PageSession, diagram: NessieDiagram) {
    val names = diagram.nodes.associate { it.id to it.title } + diagram.groups.associate { it.id to it.title }
    val seen = diagram.links.filter { it.line != NessieDiagramLine.Hidden }
    val edges = seen.map { link ->
        val target = names[link.target].orEmpty().ifEmpty { link.target }
        DiagramEdge(link.source, if (link.label.isEmpty()) "→ $target" else "${link.label} → $target")
    }
    // A group is listed only when an arrow leaves it; its own nodes name it otherwise.
    val groups = diagram.groups.filter { group -> seen.any { it.source == group.id } }
    CardDiagram(session, diagram.copy(name = session.copy("Diagram")),
        diagram.nodes.map { DiagramNode(it.id, it.title, it.group?.let(names::get).orEmpty()) } +
            groups.map { DiagramNode(it.id, it.title, "") }, edges)
}
