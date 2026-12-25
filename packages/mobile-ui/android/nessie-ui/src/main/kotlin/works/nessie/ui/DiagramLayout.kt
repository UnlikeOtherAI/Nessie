package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size

/** An arrow: where it starts, then curves of two control points and an end. */
internal data class DiagramRoute(val link: Int, val points: List<Offset>, val label: Rect?) {
    fun moved(by: Offset) = DiagramRoute(link, points.map { it + by }, label?.translate(by))
}

/** The words' own sizes. The host measures; the layout only places. */
internal class DiagramSizes(
    val nodes: Map<String, Size>,
    val labels: Map<Int, Size> = emptyMap(),
    val groups: Map<String, Size> = emptyMap(),
)

/** Where everything in a diagram stands, in dp before any zoom. Outer groups come first, inner ones on top. */
internal class DiagramLayout(
    val size: Size,
    val nodes: Map<String, Rect>,
    val groups: List<Pair<String, Rect>>,
    val routes: List<DiagramRoute>,
) {
    fun rect(id: String): Rect? = nodes[id] ?: groups.firstOrNull { it.first == id }?.second

    /** The node a tap opens. With a zoom, only one large enough on screen to be a target. */
    fun opening(diagram: NessieDiagram, point: Offset, zoom: Float?): String? = diagram.nodes.lastOrNull { node ->
        val rect = nodes[node.id]
        node.opens && rect != null && rect.contains(point) &&
            (zoom == null || rect.height * zoom >= NessieSize.touchTarget.value * 0.8f)
    }?.id

    companion object {
        fun of(diagram: NessieDiagram, sizes: DiagramSizes): DiagramLayout =
            DiagramPlacer(diagram, sizes).level("", diagram.direction)
    }
}

/** Lays out one level at a time: a group is laid out by itself, then stands as one box in the level around it. */
private class DiagramPlacer(private val diagram: NessieDiagram, private val sizes: DiagramSizes) {
    private val parents = parentsOf(diagram)

    /** Links by the level that holds both of their ends; the outermost level is "". */
    private val links = mutableMapOf<String, MutableList<DiagramEdge>>()

    init {
        diagram.links.forEachIndexed { index, link ->
            if (link.source !in parents || link.target !in parents) return@forEachIndexed
            val from = chain(link.source)
            val into = chain(link.target)
            val levels = into.map { parents[it].orEmpty() }.toSet()
            val start = from.firstOrNull { parents[it].orEmpty() in levels } ?: return@forEachIndexed
            val end = into.firstOrNull { parents[it] == parents[start] } ?: return@forEachIndexed
            if (start == end && link.source != link.target) return@forEachIndexed
            links.getOrPut(parents[start].orEmpty()) { mutableListOf() }
                .add(DiagramEdge(index, start, end, sizes.labels[index] ?: Size.Zero))
        }
    }

    /** The thing itself, then every group around it. */
    private fun chain(id: String): List<String> =
        generateSequence(id) { parents[it]?.ifEmpty { null } }.toList()

    fun level(scope: String, direction: NessieDiagramDirection): DiagramLayout {
        val inner = mutableMapOf<String, DiagramLayout>()
        val items = mutableListOf<DiagramItem>()
        val edges = links[scope].orEmpty()
        val loops = edges.filter { it.source == it.target }.groupBy { it.source }
        fun add(id: String, size: Size) {
            val room = loops[id]?.let { all -> 2 * (loop + all.maxOf { it.label.width }) } ?: 0f
            items.add(DiagramItem(id, size, room))
        }
        for (node in diagram.nodes) if (parents[node.id] == scope) add(node.id, sizes.nodes[node.id] ?: Size.Zero)
        for (group in diagram.groups) if (parents[group.id] == scope && group.id !in inner) {
            val content = level(group.id, group.direction ?: direction)
            inner[group.id] = content
            val title = sizes.groups[group.id] ?: Size.Zero
            add(group.id, Size(maxOf(content.size.width, title.width) + 2 * padding,
                content.size.height + title.height + 2 * padding))
        }
        val graph = DiagramGraph(items, edges, direction)
        val placed = graph.place()
        val nodes = mutableMapOf<String, Rect>()
        val groups = mutableListOf<Pair<String, Rect>>()
        val routes = mutableListOf<DiagramRoute>()
        for (item in items) {
            val rect = placed.rects[item.id] ?: continue
            val content = inner[item.id]
            if (content == null) {
                nodes[item.id] = rect
                continue
            }
            val origin = Offset(rect.center.x - content.size.width / 2, rect.bottom - padding - content.size.height)
            groups.add(item.id to rect)
            content.nodes.forEach { nodes[it.key] = it.value.translate(origin) }
            content.groups.forEach { groups.add(it.first to it.second.translate(origin)) }
            content.routes.forEach { routes.add(it.moved(origin)) }
        }
        val boxes = DiagramLayout(placed.size, nodes, groups, emptyList())
        for (edge in edges) {
            val link = diagram.links[edge.link]
            val from = boxes.rect(link.source) ?: continue
            val into = boxes.rect(link.target) ?: continue
            routes.add(
                if (edge.source == edge.target) loopAround(edge, from) else graph.route(edge, from, into, placed))
        }
        return DiagramLayout(placed.size, nodes, groups, routes)
    }

    /** An arrow from a box back to itself, on its right side. */
    private fun loopAround(edge: DiagramEdge, rect: Rect): DiagramRoute {
        val top = Offset(rect.right, rect.center.y - rect.height / 4)
        val bottom = Offset(rect.right, rect.center.y + rect.height / 4)
        val out = Offset(loop, 0f)
        val label = if (edge.label.width > 0) {
            Rect(Offset(rect.right + loop * 0.8f, rect.center.y - edge.label.height / 2), edge.label)
        } else null
        return DiagramRoute(edge.link, listOf(top, top + out, bottom + out, bottom), label)
    }

    private companion object {
        val padding = NessieSpace.s16.value
        val loop = NessieSpace.s32.value

        fun parentsOf(diagram: NessieDiagram): Map<String, String> {
            val known = diagram.groups.map { it.id }.toSet()
            val parents = diagram.groups.associate { it.id to (it.parent?.takeIf { id -> id in known }.orEmpty()) }
                .toMutableMap()
            for (group in diagram.groups) {
                // A group that would hold itself stands at the outermost level instead.
                val seen = mutableSetOf(group.id)
                var above = parents[group.id].orEmpty()
                while (above.isNotEmpty()) {
                    if (!seen.add(above)) {
                        parents[group.id] = ""
                        break
                    }
                    above = parents[above].orEmpty()
                }
            }
            for (node in diagram.nodes) parents[node.id] = node.group?.takeIf { it in known }.orEmpty()
            return parents
        }
    }
}
