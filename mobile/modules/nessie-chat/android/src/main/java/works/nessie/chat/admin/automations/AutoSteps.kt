package works.nessie.chat

import androidx.compose.ui.geometry.Offset
import kotlin.math.abs
import kotlin.math.max

/** A step on a workflow's canvas (`WorkflowCanvasNode`). */
internal data class AutoStep(
    val id: String,
    val label: String,
    /** The whole of the step's input, with what this editor does not show. */
    val config: AutoValue,
    val source: String,
    /** agent, classifier, tool, transform or trigger. */
    val type: String,
    val x: Double,
    val y: Double,
    val meta: String? = null,
    /** The condition it runs on, kept as saved. */
    val condition: String? = null,
) {
    /** A classifier's card grows by one row for each path out, and one line when some of its outcomes stop. */
    val height: Double get() {
        if (type != "classifier") return BASE
        val ports = AutoClassifier.ports(config).size
        val stopped = if (AutoClassifier.ids(config).size > ports) 22 else 0
        return BASE + max(1, ports) * PORT_ROW + stopped + 8
    }

    /** Where a connection leaves the card. */
    fun exit(port: String?): Offset {
        val row = AutoClassifier.ports(config).indexOf(port.orEmpty()).coerceAtLeast(0)
        val down = if (type != "classifier") BASE / 2 else BASE + row * PORT_ROW + PORT_ROW / 2
        return Offset((x + WIDTH).toFloat(), (y + down).toFloat())
    }

    companion object {
        const val WIDTH = 208.0
        const val BASE = 56.0
        const val GAP_X = 96.0
        const val GAP_Y = 40.0
        const val PORT_ROW = 26.0
    }
}

/** A connection. A classifier's leaves by one of its outcomes. */
internal data class AutoEdge(
    val from: String, val target: String, val port: String? = null, val id: String = Auto.uuid(),
)

/** Why a canvas cannot be saved, and at which step. */
internal class AutoCanvasRefusal(override val message: String, val step: String? = null) : Exception(message)

/**
 * The rules of the canvas: one connected tree that forks only at a classifier (`canvas-structure.ts`, `geometry.ts`,
 * `tree-layout.ts`).
 */
internal object AutoSteps {
    /** The steps in the order they run, with the outcome each runs on. */
    class Run(val steps: List<AutoStep>, val branches: Map<String, AutoValue>)

    // MARK: Connecting

    fun allows(edge: AutoEdge, edges: List<AutoEdge>): Boolean {
        if (edge.from == edge.target) return false
        if (edges.any { it.target == edge.target || it.from == edge.from && it.port == edge.port }) return false
        val seen = mutableSetOf<String>()
        val stack = ArrayDeque(listOf(edge.target))
        while (stack.isNotEmpty()) {
            val id = stack.removeLast()
            if (id == edge.from) return false
            if (seen.add(id)) stack += edges.filter { it.from == id }.map { it.target }
        }
        return true
    }

    /** A connection that left an outcome goes with the outcome. */
    fun pruned(edges: List<AutoEdge>, steps: List<AutoStep>): List<AutoEdge> {
        val ports = steps.filter { it.type == "classifier" }.associate { it.id to AutoClassifier.ports(it.config) }
        return edges.filter { edge -> ports[edge.from]?.contains(edge.port) ?: true }
    }

    // MARK: The order they run in

    /** The tree the steps make, or an [AutoCanvasRefusal] that says where it is none. */
    fun run(session: AdminSession, steps: List<AutoStep>, edges: List<AutoEdge>): Run {
        val byId = steps.associateBy { it.id }
        val known = edges.filter { it.from in byId && it.target in byId }
        val entering = known.groupBy { it.target }
        val leaving = known.groupBy { it.from }
        for (step in steps) check(session, step, entering[step.id].orEmpty(), leaving[step.id].orEmpty())
        val starts = steps.filter { it.id !in entering }
        if (steps.isNotEmpty() && starts.isEmpty()) {
            throw AutoCanvasRefusal(session.adminText("workflows.canvasError.cycle"), steps.first().id)
        }
        if (starts.size > 1) {
            throw AutoCanvasRefusal(session.adminText("workflows.canvasError.disconnected"), starts[1].id)
        }
        val order = mutableListOf<AutoStep>()
        val branches = mutableMapOf<String, AutoValue>()
        val pending = ArrayDeque<Pair<AutoStep, AutoValue?>>()
        starts.forEach { pending += it to null }
        while (pending.isNotEmpty()) {
            val (step, branch) = pending.removeLast()
            order += step
            if (branch != null) branches[step.id] = branch
            val out = leaving[step.id].orEmpty()
            if (step.type != "classifier") {
                out.firstOrNull()?.let { edge -> byId[edge.target] }?.let { pending += it to branch }
                continue
            }
            // Reversed, so the first outcome's whole path runs first.
            for (port in AutoClassifier.ports(step.config).reversed()) {
                val next = out.firstOrNull { it.port == port }?.let { byId[it.target] } ?: continue
                pending += next to autoObject("outcome" to port, "step" to step.id)
            }
        }
        if (order.size != steps.size) {
            val seen = order.map { it.id }.toSet()
            throw AutoCanvasRefusal(session.adminText("workflows.canvasError.disconnected"),
                steps.firstOrNull { it.id !in seen }?.id)
        }
        return Run(order, branches)
    }

    private fun check(session: AdminSession, step: AutoStep, entering: List<AutoEdge>, leaving: List<AutoEdge>) {
        if (entering.size > 1) {
            throw AutoCanvasRefusal(
                session.adminText("workflows.canvasError.mergeNamed", "name" to step.label), step.id)
        }
        if (step.type == "classifier") {
            val ports = AutoClassifier.ports(step.config)
            if (leaving.any { it.port !in ports }) {
                throw AutoCanvasRefusal(
                    session.adminText("workflows.canvasError.unknownOutcomeNamed", "name" to step.label), step.id)
            }
        }
        val shared = leaving.map { it.port.orEmpty() }.distinct().size != leaving.size
        if (shared || step.type != "classifier" && leaving.size > 1) {
            throw AutoCanvasRefusal(
                session.adminText("workflows.canvasError.fanOutNamed", "name" to step.label), step.id)
        }
    }

    /** The steps whose output this one can use: those on its own path back to the start. */
    fun upstream(all: List<AutoStep>, edges: List<AutoEdge>, id: String): List<AutoStep> {
        val steps = all.filter { it.type != "trigger" }
        val byId = steps.associateBy { it.id }
        val between = edges.filter { it.from in byId && it.target in byId }
        if (between.isEmpty()) return steps.take(steps.indexOfFirst { it.id == id }.coerceAtLeast(0))
        val found = ArrayDeque<AutoStep>()
        val seen = mutableSetOf(id)
        var current = id
        while (true) {
            val previous = between.firstOrNull { it.target == current }?.let { byId[it.from] } ?: break
            if (!seen.add(previous.id)) break
            found.addFirst(previous)
            current = previous.id
        }
        return found.toList()
    }

    // MARK: Where they stand

    /** The free place nearest the middle of the view, in its column. */
    fun place(center: Offset, steps: List<AutoStep>, type: String): Pair<Double, Double> {
        // Branch presets start with up to two rows under the card.
        val branching = type in listOf("classifier", "classify", "gate", "human_approval")
        val height = AutoStep.BASE + if (branching) 2 * AutoStep.PORT_ROW else 0.0
        val x = Math.round(center.x - AutoStep.WIDTH / 2).toDouble()
        val start = Math.round(center.y - AutoStep.BASE / 2).toDouble()
        val column = steps.filter { abs(it.x - x) < AutoStep.WIDTH }.sortedBy { it.y }
        var below = start
        var above = start
        for (step in column) {
            val bottom = step.y + step.height
            if (below < bottom && below + height > step.y) below = bottom + AutoStep.GAP_Y
        }
        for (step in column.reversed()) {
            if (above < step.y + step.height && above + height > step.y) above = step.y - height - AutoStep.GAP_Y
        }
        return x to if (below - start <= start - above) below else above
    }

    /** Positions for a tree nobody has laid out: left to right, each outcome on a row of its own. */
    fun laidOut(steps: List<AutoStep>, edges: List<AutoEdge>): List<AutoStep> {
        val byId = steps.associateBy { it.id }
        val entered = edges.map { it.target }.toSet()
        val placed = mutableMapOf<String, AutoStep>()
        fun children(step: AutoStep): List<AutoStep> {
            val ports = if (step.type == "classifier") AutoClassifier.ports(step.config) else emptyList()
            return edges.filter { it.from == step.id }.sortedBy { ports.indexOf(it.port.orEmpty()) }
                .mapNotNull { byId[it.target] }
        }
        fun put(step: AutoStep, depth: Int, top: Double): Double {
            if (step.id in placed) return 0.0
            placed[step.id] = step.copy(x = depth * (AutoStep.WIDTH + AutoStep.GAP_X), y = top)
            var cursor = top
            for (child in children(step)) {
                val used = put(child, depth + 1, cursor)
                if (used > 0) cursor += used + AutoStep.GAP_Y
            }
            return max(step.height, cursor - AutoStep.GAP_Y - top)
        }
        var top = 0.0
        for (step in steps.filter { it.id !in entered } + steps) {
            val used = put(step, 0, top)
            if (used > 0) top += used + AutoStep.GAP_Y
        }
        return steps.map { placed[it.id] ?: it }
    }
}
