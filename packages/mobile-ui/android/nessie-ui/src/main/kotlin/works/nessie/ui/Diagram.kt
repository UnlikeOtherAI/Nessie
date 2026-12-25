package works.nessie.ui

/** Which way the arrows run. */
enum class NessieDiagramDirection { Downward, Upward, Rightward, Leftward }

/** The outline of a node. */
enum class NessieDiagramShape {
    Rectangle, Rounded, Stadium, Subroutine, Cylinder, Circle, DoubleCircle, Flag, Diamond, Hexagon,
    LeanRight, LeanLeft, Trapezoid, TrapezoidFlipped,
}

enum class NessieDiagramLine { Solid, Dotted, Thick, Hidden }

enum class NessieDiagramTip { None, Arrow, Circle, Cross }

/** [tone] is readiness or kind; null draws a plain box. [opens] says a tap on it leads somewhere. */
data class NessieDiagramNode(
    val id: String,
    val title: String,
    val caption: String = "",
    val shape: NessieDiagramShape = NessieDiagramShape.Rounded,
    val tone: NessieTone? = null,
    val dashed: Boolean = false,
    val opens: Boolean = false,
    val group: String? = null,
)

/** An arrow. Either end may be a node or a group. */
data class NessieDiagramLink(
    val source: String,
    val target: String,
    val label: String = "",
    val line: NessieDiagramLine = NessieDiagramLine.Solid,
    val head: NessieDiagramTip = NessieDiagramTip.Arrow,
    val tail: NessieDiagramTip = NessieDiagramTip.None,
)

/** A titled frame around nodes and other groups. */
data class NessieDiagramGroup(
    val id: String,
    val title: String,
    val parent: String? = null,
    val direction: NessieDiagramDirection? = null,
)

/**
 * A picture of boxes and arrows with no positions of its own: `NessieWorkflowCanvas(diagram)` places everything.
 * [name] says what the picture is, for a person who hears it.
 */
data class NessieDiagram(
    val name: String,
    val nodes: List<NessieDiagramNode>,
    val links: List<NessieDiagramLink>,
    val groups: List<NessieDiagramGroup> = emptyList(),
    val direction: NessieDiagramDirection = NessieDiagramDirection.Downward,
)

/** How a diagram stands in a screen. */
enum class NessieDiagramStyle {
    /** As wide as the column and never larger than life. It does not take a finger, so the page under it scrolls. */
    Fitted,

    /** Fills the space it is given, moves with one finger and zooms with two. */
    Explorable,
}
