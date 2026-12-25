package works.nessie.chat

import works.nessie.ui.*

/**
 * A Mermaid flowchart (`flowchart` or `graph`) read into boxes, arrows and groups. Colours, classes and clicks
 * written in it are left out: a picture in a message follows the app's theme and never opens an address of its own.
 * Null when the source is another kind of diagram, too large, or not readable; the source is shown instead.
 */
internal fun parseFlowchart(source: String, name: String = ""): NessieDiagram? {
    if (source.length > 30_000) return null
    val statements = flowchartStatements(source)
    val header = flowchartHeader.find(statements.firstOrNull() ?: return null) ?: return null
    val reader = FlowchartReader(flowchartDirections[header.groupValues[1]] ?: NessieDiagramDirection.Downward)
    for (statement in statements.drop(1)) {
        if (!reader.read(statement) || reader.nodes.size > 100 || reader.links.size > 200) return null
    }
    return reader.finished(name)
}

private val flowchartHeader = Regex("^(?:graph|flowchart(?:-elk)?)(?:\\s+(TB|TD|BT|RL|LR|>|<|\\^|v))?$")
private val flowchartDirections = mapOf(
    "TB" to NessieDiagramDirection.Downward, "TD" to NessieDiagramDirection.Downward,
    "v" to NessieDiagramDirection.Downward, "BT" to NessieDiagramDirection.Upward,
    "^" to NessieDiagramDirection.Upward, "LR" to NessieDiagramDirection.Rightward,
    ">" to NessieDiagramDirection.Rightward, "RL" to NessieDiagramDirection.Leftward,
    "<" to NessieDiagramDirection.Leftward,
)
private val flowchartTips = mapOf(
    ">" to NessieDiagramTip.Arrow, "<" to NessieDiagramTip.Arrow, "x" to NessieDiagramTip.Cross,
    "o" to NessieDiagramTip.Circle,
)

private const val FLOWCHART_LINE = "-{2,}(?=[>xo])|-{3,}|={2,}(?=[>xo])|={3,}"
private val flowchartArrow = Regex("^(?:\\w+@)?([<xo])?($FLOWCHART_LINE|-\\.+-|~{3,})([>xo])?")
private val flowchartOpenArrow = Regex(
    "^(?:\\w+@)?([<xo])?(--|==|-\\.)\\s*(\"[^\"]*\"|.+?)\\s*($FLOWCHART_LINE|\\.+-)([>xo])?",
    RegexOption.DOT_MATCHES_ALL,
)
private val flowchartWords = Regex("^\\s*\\|(\"[^\"]*\"|[^|]*)\\|")
private val flowchartId = Regex("^[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_]|[-./](?=[\\p{L}\\p{N}_]))*")
private val flowchartNamed = Regex("^@\\{((?:\"[^\"]*\"|[^\"}])*)\\}")
private val flowchartClass = Regex("^:::[\\w-]+")
private val flowchartQuoted = Regex("^\\s*(\"[^\"]*\")\\s*")
private val flowchartGroup = Regex("^([^\\s\\[\"]+)\\s*\\[(.*)\\]$", RegexOption.DOT_MATCHES_ALL)

/** Longer brackets first: `((` is not `(` followed by something. */
private val flowchartBrackets: List<Pair<String, List<Pair<String, NessieDiagramShape>>>> = listOf(
    "(((" to listOf(")))" to NessieDiagramShape.DoubleCircle),
    "((" to listOf("))" to NessieDiagramShape.Circle),
    "([" to listOf("])" to NessieDiagramShape.Stadium),
    "(" to listOf(")" to NessieDiagramShape.Rounded),
    "[[" to listOf("]]" to NessieDiagramShape.Subroutine),
    "[(" to listOf(")]" to NessieDiagramShape.Cylinder),
    "[/" to listOf("/]" to NessieDiagramShape.LeanRight, "\\]" to NessieDiagramShape.Trapezoid),
    "[\\" to listOf("\\]" to NessieDiagramShape.LeanLeft, "/]" to NessieDiagramShape.TrapezoidFlipped),
    "[" to listOf("]" to NessieDiagramShape.Rectangle),
    "{{" to listOf("}}" to NessieDiagramShape.Hexagon),
    "{" to listOf("}" to NessieDiagramShape.Diamond),
    ">" to listOf("]" to NessieDiagramShape.Flag),
)

/** The names of `@{ shape: … }`; one that is not here is drawn as a rectangle. */
private val flowchartShapes = mapOf(
    NessieDiagramShape.Rounded to "rounded event", NessieDiagramShape.Stadium to "stadium pill terminal",
    NessieDiagramShape.Subroutine to "fr-rect subproc subprocess subroutine",
    NessieDiagramShape.Cylinder to "cyl db database cylinder", NessieDiagramShape.Circle to "circle circ",
    NessieDiagramShape.DoubleCircle to "dbl-circ double-circle",
    NessieDiagramShape.Diamond to "diam decision diamond question",
    NessieDiagramShape.Hexagon to "hex hexagon prepare", NessieDiagramShape.LeanRight to "lean-r lean-right in-out",
    NessieDiagramShape.LeanLeft to "lean-l lean-left out-in",
    NessieDiagramShape.Trapezoid to "trap-b trapezoid priority",
    NessieDiagramShape.TrapezoidFlipped to "trap-t manual inv-trapezoid", NessieDiagramShape.Flag to "odd",
).flatMap { (shape, names) -> names.split(' ').map { it to shape } }.toMap()

/** Reads one statement after another, remembering which group is open. */
private class FlowchartReader(private var direction: NessieDiagramDirection) {
    val nodes = LinkedHashMap<String, NessieDiagramNode>()
    val links = mutableListOf<NessieDiagramLink>()
    private val groups = LinkedHashMap<String, NessieDiagramGroup>()
    private val open = mutableListOf<String>()
    private var rest = ""

    fun finished(name: String): NessieDiagram? {
        if (open.isNotEmpty()) return null
        // An arrow may end at a group; the group is then not a box as well.
        val boxes = nodes.values.filter { it.id !in groups }
        if (boxes.isEmpty() && groups.isEmpty()) return null
        return NessieDiagram(name, boxes, links.toList(), groups.values.toList(), direction)
    }

    fun read(statement: String): Boolean {
        val word = statement.takeWhile { !it.isWhitespace() && it != ':' }
        val after = statement.substring(word.length).trim()
        when (word) {
            "subgraph" -> return group(after)
            "end" -> if (after.isEmpty()) {
                if (open.isEmpty()) return false
                open.removeAt(open.lastIndex)
                return true
            }
            "direction" -> {
                val chosen = flowchartDirections[after] ?: return false
                val id = open.lastOrNull()
                if (id == null) direction = chosen
                else groups[id]?.let { groups[id] = it.copy(direction = chosen) }
                return true
            }
            "style", "classDef", "class", "linkStyle", "click", "accTitle", "accDescr" -> return true
        }
        rest = statement
        return chain()
    }

    private fun group(text: String): Boolean {
        val named = flowchartGroup.find(text)
        val title = flowchartClean(named?.groupValues?.get(2) ?: text)
        val id = named?.groupValues?.get(1) ?: title.ifEmpty { "group-${groups.size}" }
        if (id in groups) return false
        groups[id] = NessieDiagramGroup(id, title, open.lastOrNull())
        open.add(id)
        return true
    }

    private fun chain(): Boolean {
        var left = row() ?: return false
        while (rest.isNotEmpty()) {
            val link = arrow() ?: return false
            val right = row() ?: return false
            for (from in left) for (into in right) links.add(link.copy(source = from, target = into))
            left = right
        }
        return true
    }

    /** One node, or several joined with `&`. */
    private fun row(): List<String>? {
        val ids = mutableListOf<String>()
        do {
            if (ids.isNotEmpty()) rest = rest.substring(1)
            rest = rest.trimStart()
            ids.add(node() ?: return null)
            rest = rest.trimStart()
        } while (rest.startsWith("&"))
        return ids
    }

    private fun take(pattern: Regex): MatchResult? {
        val found = pattern.find(rest) ?: return null
        rest = rest.substring(found.value.length)
        return found
    }

    private fun node(): String? {
        val id = take(flowchartId)?.value ?: return null
        val named = take(flowchartNamed)
        val inside = if (named != null) flowchartAttributes(named.groupValues[1]) else body()
        if (inside == null && rest.isNotEmpty() && rest.first() in "([{>") return null
        take(flowchartClass)
        val known = nodes[id] ?: NessieDiagramNode(id, id, shape = NessieDiagramShape.Rectangle)
        nodes[id] = known.copy(
            title = inside?.first ?: known.title, shape = inside?.second ?: known.shape,
            group = known.group ?: open.lastOrNull(),
        )
        return id
    }

    /** The words in a node's brackets, and the shape the brackets stand for. */
    private fun body(): Pair<String?, NessieDiagramShape?>? {
        for ((opening, closings) in flowchartBrackets) {
            if (!rest.startsWith(opening)) continue
            val inside = rest.substring(opening.length)
            val quoted = flowchartQuoted.find(inside)?.value.orEmpty()
            val after = inside.substring(quoted.length)
            val end = closings.map { (closing, shape) -> Triple(after.indexOf(closing), closing, shape) }
                .filter { if (quoted.isEmpty()) it.first >= 0 else it.first == 0 }
                .minByOrNull { it.first } ?: continue
            rest = after.substring(end.first + end.second.length)
            return flowchartClean(quoted.ifEmpty { after.substring(0, end.first) }) to end.third
        }
        return null
    }

    private fun arrow(): NessieDiagramLink? {
        val whole = take(flowchartArrow)
        val split = if (whole == null) take(flowchartOpenArrow) ?: return null else null
        val found = whole ?: split ?: return null
        val words = if (split != null) split.groupValues[3] else take(flowchartWords)?.groupValues?.get(1).orEmpty()
        val line = found.groupValues[2]
        return NessieDiagramLink(
            "", "", flowchartClean(words),
            line = when {
                line.startsWith("=") -> NessieDiagramLine.Thick
                line.startsWith("~") -> NessieDiagramLine.Hidden
                line.startsWith("-.") -> NessieDiagramLine.Dotted
                else -> NessieDiagramLine.Solid
            },
            head = flowchartTips[found.groupValues.last()] ?: NessieDiagramTip.None,
            tail = flowchartTips[found.groupValues[1]] ?: NessieDiagramTip.None,
        )
    }
}

/** `shape: diam, label: "Ready?"` of the long way to write a node. */
private fun flowchartAttributes(text: String): Pair<String?, NessieDiagramShape?> {
    val label = Regex("(?:^|[\\s,])label:\\s*(\"[^\"]*\"|[^,]*)").find(text)?.groupValues?.get(1)
    val shape = Regex("(?:^|[\\s,])shape:\\s*([\\w-]+)").find(text)?.groupValues?.get(1)
    return label?.let(::flowchartClean) to shape?.let { flowchartShapes[it] ?: NessieDiagramShape.Rectangle }
}

/**
 * The source without comments, settings and front matter, one statement at a time. A quoted text may hold a line
 * break or a semicolon.
 */
internal fun flowchartStatements(source: String): List<String> {
    var lines = source.lines().dropWhile { it.isBlank() }
    if (lines.firstOrNull()?.trim() == "---") {
        lines = lines.drop(1).dropWhile { it.trim() != "---" }.drop(1)
    }
    val found = mutableListOf<String>()
    val current = StringBuilder()
    var quoted = false
    var depth = 0
    fun finish() {
        current.toString().trim().takeIf { it.isNotEmpty() }?.let(found::add)
        current.clear()
        depth = 0
    }
    for (line in lines) {
        if (!quoted && line.trimStart().startsWith("%%")) continue
        for (letter in line) {
            if (letter == '"') quoted = !quoted
            if (!quoted) {
                if (letter in "([{") depth++
                if (letter in ")]}") depth = maxOf(0, depth - 1)
                if (letter == ';' && depth == 0) {
                    finish()
                    continue
                }
            }
            current.append(letter)
        }
        if (quoted) current.append('\n') else finish()
    }
    finish()
    return found
}

/** What a text says once its markup is gone. */
internal fun flowchartClean(text: String): String {
    var words = text.trim()
    if (words.length > 1 && words.startsWith('"') && words.endsWith('"')) words = words.drop(1).dropLast(1)
    if (words.length > 1 && words.startsWith('`') && words.endsWith('`')) {
        words = words.drop(1).dropLast(1).replace("**", "")
    }
    words = words.replace("\\n", "\n").replace(Regex("<br\\s*/?>"), "\n")
        .replace(Regex("</?[a-zA-Z][^>]*>"), "").replace(Regex("\\bfa[bsrl]?:fa-[\\w-]+\\s*"), "")
    words = Regex("[#&]#?(\\d+);").replace(words) { found ->
        val code = found.groupValues[1].toIntOrNull()
        if (code != null && Character.isValidCodePoint(code)) String(Character.toChars(code)) else ""
    }
    for ((name, letter) in listOf("quot" to "\"", "lt" to "<", "gt" to ">", "nbsp" to " ", "amp" to "&")) {
        words = words.replace(Regex("[#&]$name;"), letter)
    }
    return words.trim()
}
