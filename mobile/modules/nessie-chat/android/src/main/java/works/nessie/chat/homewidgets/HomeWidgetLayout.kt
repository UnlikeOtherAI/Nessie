package works.nessie.chat

import works.nessie.chat.HomeWidgetNode.Align

/**
 * Lays a design out in the room it stands in. It decides every place itself instead of asking Compose to, because the
 * Home Screen is given a picture and needs to know where the parts that can be tapped are. The rules are those of
 * `HomeWidgetFace.swift`: change both together.
 */
internal class HomeWidgetLayout(
    private val ink: HomeWidgetColor, private val typesetter: HomeWidgetTypesetter,
    /** False for a target that leads nowhere. */
    private val leads: (String) -> Boolean = { true },
) {
    fun scene(node: HomeWidgetNode, values: HomeWidgetValues, width: Float, height: Float): HomeWidgetScene {
        val sheet = HomeWidgetSheet()
        part(node, values, HomeWidgetAxis.Down)?.box(HomeWidgetRoom(width, height))?.draw?.invoke(sheet, 0f, 0f)
        return HomeWidgetScene(sheet.marks, sheet.areas, sheet.words.joinToString(", "))
    }

    /** Null when its condition does not hold. [axis] is the direction of the stack it is in. */
    private fun part(node: HomeWidgetNode, values: HomeWidgetValues, axis: HomeWidgetAxis): HomeWidgetElement? {
        if (!values.allows(node.condition)) return null
        val content = content(node, values, axis)
        val target = node.link?.let(values::text)?.takeIf { it.isNotEmpty() && leads(it) }
        return HomeWidgetElement(priority(node, axis)) { room -> framed(node, content, axis, room, target) }
    }

    /** Words keep their lines, a list takes what is left, and a spacer what the list leaves. */
    private fun priority(node: HomeWidgetNode, axis: HomeWidgetAxis) = when {
        node.kind is HomeWidgetNode.Spacer -> 0
        axis == HomeWidgetAxis.Across -> 1
        node.grows || node.kind is HomeWidgetNode.Rows || node.kind is HomeWidgetNode.Chart -> 1
        else -> 2
    }

    private fun framed(
        node: HomeWidgetNode, content: (HomeWidgetRoom) -> HomeWidgetBox, axis: HomeWidgetAxis, room: HomeWidgetRoom,
        target: String?,
    ): HomeWidgetBox {
        val inside = content(HomeWidgetRoom(node.width ?: room.width, node.height ?: room.height))
        val isAlignedText = (node.kind as? HomeWidgetNode.Words)?.align != null && axis == HomeWidgetAxis.Down
        val growsAcross = if (node.grows) axis == HomeWidgetAxis.Across else isAlignedText
        val growsDown = node.grows && axis == HomeWidgetAxis.Down
        fun side(fixed: Float?, own: Float, offered: Float?, grows: Boolean): Float {
            val least = fixed ?: own
            return if (grows && offered != null) maxOf(least, offered) else least
        }
        val width = side(node.width, inside.width, room.width, growsAcross)
        val height = side(node.height, inside.height, room.height, growsDown)
        val (across, down) = place(node)
        return HomeWidgetBox(width, height, (height - inside.height) * down + inside.baseline) { left, top ->
            val rect = HomeWidgetRect(left, top, width, height)
            val said = words.size
            decorated(node, rect) {
                inside.draw(this, left + (width - inside.width) * across, top + (height - inside.height) * down)
            }
            if (target != null) areas += HomeWidgetArea(rect, target, words.drop(said).joinToString(", "))
        }
    }

    /** The ground of a stack, its rounded corners and its opacity. */
    private fun HomeWidgetSheet.decorated(node: HomeWidgetNode, rect: HomeWidgetRect, draw: () -> Unit) {
        val stack = stack(node)
        val radius = stack?.radius ?: 0f
        val drawAll = {
            stack?.fill?.let { mark(HomeWidgetMark.Ground(rect, radius, HomeWidgetInk(it))) }
            draw()
        }
        val isCut = radius > 0 || stack?.fill != null
        if (isCut || node.opacity < 1) group(node.opacity, rect.takeIf { isCut }, radius, drawAll) else drawAll()
    }

    private fun stack(node: HomeWidgetNode) = when (val kind = node.kind) {
        is HomeWidgetNode.Row -> kind.stack
        is HomeWidgetNode.Column -> kind.stack
        is HomeWidgetNode.Layer -> kind.stack
        else -> null
    }

    /** Where the content stands in a frame larger than itself. */
    private fun place(node: HomeWidgetNode): Pair<Float, Float> = when (val kind = node.kind) {
        is HomeWidgetNode.Row -> kind.stack.justify.or(Align.Start) to kind.stack.align.or(Align.Center)
        is HomeWidgetNode.Column -> kind.stack.align.or(Align.Start) to kind.stack.justify.or(Align.Start)
        is HomeWidgetNode.Layer -> kind.stack.align.or(Align.Center) to kind.stack.justify.or(Align.Center)
        is HomeWidgetNode.Words -> kind.align.or(Align.Start) to Align.Center.share
        is HomeWidgetNode.Rows -> 0f to 0f
        else -> 0.5f to 0.5f
    }

    private fun Align?.or(other: Align) = (this ?: other).share

    private fun parts(stack: HomeWidgetNode.Stack, values: HomeWidgetValues, axis: HomeWidgetAxis) =
        stack.children.mapNotNull { part(it, values, axis) }

    private fun content(
        node: HomeWidgetNode, values: HomeWidgetValues, axis: HomeWidgetAxis,
    ): (HomeWidgetRoom) -> HomeWidgetBox = when (val kind = node.kind) {
        is HomeWidgetNode.Row -> padded(kind.stack, HomeWidgetStack(
            parts(kind.stack, values, HomeWidgetAxis.Across), HomeWidgetAxis.Across, kind.stack.spacing ?: 6f,
            kind.stack.align.or(Align.Center), onBaseline = kind.stack.align == Align.End)::box)
        is HomeWidgetNode.Column -> padded(kind.stack, HomeWidgetStack(
            parts(kind.stack, values, HomeWidgetAxis.Down), HomeWidgetAxis.Down, kind.stack.spacing ?: 4f,
            kind.stack.align.or(Align.Start))::box)
        is HomeWidgetNode.Layer -> padded(kind.stack, layers(kind.stack, values))
        is HomeWidgetNode.Words -> words(kind, values)
        is HomeWidgetNode.Icon -> sized { _ ->
            val side = kind.size * HOME_WIDGET_ICON_ROOM
            HomeWidgetBox(side, side) { left, top ->
                val rect = HomeWidgetRect(left, top, side, side)
                mark(HomeWidgetMark.Icon(rect, HomeWidgetIcons.glyph(kind.name), ink(kind.color)))
            }
        }
        is HomeWidgetNode.Drawing -> sized { room ->
            filling(room) { mark(HomeWidgetMark.Drawing(it, kind.drawing)) }
        }
        is HomeWidgetNode.Progress -> progress(kind, values)
        is HomeWidgetNode.Chart -> sized { room ->
            val numbers = values.rows(kind.source).mapNotNull { it[kind.column]?.number?.toFloat() }
            filling(room) { rect -> chart(numbers, kind.isBars, ink(kind.color), rect) }
        }
        is HomeWidgetNode.Rows -> rows(kind, values)
        HomeWidgetNode.Spacer -> sized { room ->
            val isAcross = axis == HomeWidgetAxis.Across
            HomeWidgetBox(if (isAcross) room.width ?: 0f else 0f, if (isAcross) 0f else room.height ?: 0f)
        }
        is HomeWidgetNode.Divider -> sized { room ->
            val isAcross = axis == HomeWidgetAxis.Across
            val width = if (isAcross) 1f else room.width ?: UNASKED
            val height = if (isAcross) room.height ?: UNASKED else 1f
            HomeWidgetBox(width, height) { left, top ->
                val line = HomeWidgetInk(kind.color ?: ink, if (kind.color == null) 0.2f else 1f)
                mark(HomeWidgetMark.Ground(HomeWidgetRect(left, top, width, height), 0f, line))
            }
        }
    }

    /** `when` would read the braces of a bare function as a block. */
    private fun sized(measure: (HomeWidgetRoom) -> HomeWidgetBox) = measure

    private fun ink(chosen: HomeWidgetColor?) = HomeWidgetInk(chosen ?: ink)

    private fun filling(room: HomeWidgetRoom, draw: HomeWidgetSheet.(HomeWidgetRect) -> Unit): HomeWidgetBox {
        val (width, height) = (room.width ?: UNASKED) to (room.height ?: UNASKED)
        return HomeWidgetBox(width, height) { left, top -> draw(HomeWidgetRect(left, top, width, height)) }
    }

    private fun padded(
        stack: HomeWidgetNode.Stack, content: (HomeWidgetRoom) -> HomeWidgetBox,
    ): (HomeWidgetRoom) -> HomeWidgetBox = { room ->
        val (x, y) = stack.paddingX to stack.paddingY
        val inside = content(room.less(2 * x, 2 * y))
        HomeWidgetBox(inside.width + 2 * x, inside.height + 2 * y, inside.baseline + y) { left, top ->
            inside.draw(this, left + x, top + y)
        }
    }

    /** Parts over each other. */
    private fun layers(stack: HomeWidgetNode.Stack, values: HomeWidgetValues): (HomeWidgetRoom) -> HomeWidgetBox {
        val parts = parts(stack, values, HomeWidgetAxis.Down)
        val (across, down) = stack.align.or(Align.Center) to stack.justify.or(Align.Center)
        return { room ->
            val boxes = parts.map { it.box(room) }
            val width = boxes.maxOfOrNull { it.width } ?: 0f
            val height = boxes.maxOfOrNull { it.height } ?: 0f
            HomeWidgetBox(width, height) { left, top ->
                for (box in boxes) {
                    box.draw(this, left + (width - box.width) * across, top + (height - box.height) * down)
                }
            }
        }
    }

    private fun words(look: HomeWidgetNode.Words, values: HomeWidgetValues): (HomeWidgetRoom) -> HomeWidgetBox {
        val plain = values.text(look.text)
        val text = if (look.caps) values.upper(plain) else plain
        return { room ->
            val lines = typesetter.set(
                text, look, room.width?.takeIf { it.isFinite() }, room.height?.takeIf { it.isFinite() })
            HomeWidgetBox(if (text.isEmpty()) 0f else lines.width, lines.height, lines.baseline) { left, top ->
                if (text.isEmpty()) return@HomeWidgetBox
                val rect = HomeWidgetRect(left, top, lines.width, lines.height)
                mark(HomeWidgetMark.Words(rect, lines, ink(look.color)))
                words += text
            }
        }
    }

    private fun progress(
        kind: HomeWidgetNode.Progress, values: HomeWidgetValues,
    ): (HomeWidgetRoom) -> HomeWidgetBox {
        val done = values.fraction(kind.value, kind.total)
        val track = kind.track?.let { HomeWidgetInk(it) } ?: HomeWidgetInk(kind.color ?: ink, 0.22f)
        val said = values.percent(done)
        if (kind.isRing) {
            return { room ->
                val side = listOfNotNull(room.width, room.height).minOrNull() ?: UNASKED
                HomeWidgetBox(side, side) { left, top ->
                    val rect = HomeWidgetRect(left, top, side, side)
                    mark(HomeWidgetMark.Ring(rect, kind.thickness, done, ink(kind.color), track))
                    words += said
                }
            }
        }
        return { room ->
            val width = room.width ?: UNASKED
            HomeWidgetBox(width, kind.thickness) { left, top ->
                val whole = HomeWidgetRect(left, top, width, kind.thickness)
                mark(HomeWidgetMark.Ground(whole, kind.thickness / 2, track))
                if (done > 0) {
                    val part = whole.copy(width = maxOf(kind.thickness, width * done))
                    mark(HomeWidgetMark.Ground(part, kind.thickness / 2, ink(kind.color)))
                }
                words += said
            }
        }
    }

    /** Bars stand on zero; a line shows how something moves, so it uses the whole height. */
    private fun HomeWidgetSheet.chart(numbers: List<Float>, isBars: Boolean, ink: HomeWidgetInk, rect: HomeWidgetRect) {
        if (numbers.isEmpty()) return
        if (isBars) {
            val top = maxOf(numbers.max(), 0.0001f)
            val step = rect.width / numbers.size
            val gap = step * 0.28f
            val width = maxOf(0.5f, (rect.width - gap * (numbers.size - 1)) / numbers.size)
            numbers.forEachIndexed { index, number ->
                val height = maxOf(2f, rect.height * maxOf(number, 0f) / top)
                val bar = HomeWidgetRect(rect.left + index * (width + gap), rect.bottom - height, width, height)
                mark(HomeWidgetMark.Ground(bar, minOf(4f, step * 0.2f), ink, below = 0f))
            }
        } else if (numbers.size > 1) {
            val low = numbers.min()
            val span = maxOf(numbers.max() - low, 0.0001f)
            val points = numbers.mapIndexed { index, number ->
                rect.left + rect.width * index / (numbers.size - 1) to
                    rect.top + 2 + (rect.height - 4) * (1 - (number - low) / span)
            }
            mark(HomeWidgetMark.Line(rect, points, ink))
        }
    }

    /** As many rows as fit whole: a row cut in half reads as a mistake. */
    private fun rows(kind: HomeWidgetNode.Rows, values: HomeWidgetValues): (HomeWidgetRoom) -> HomeWidgetBox {
        val shown = values.rows(kind.source).take(kind.most)
        if (shown.isEmpty()) {
            val empty = kind.empty?.let { part(it, values, HomeWidgetAxis.Down) }
            return { room -> empty?.box(room) ?: HomeWidgetBox(0f, 0f) }
        }
        val parts = shown.map { part(kind.row, values.at(it), HomeWidgetAxis.Down) }
        fun first(count: Int) = HomeWidgetStack(
            parts.take(count).filterNotNull(), HomeWidgetAxis.Down, kind.spacing, Align.Start.share)
        return { room ->
            val height = room.height
            val count = if (height == null) shown.size else (shown.size downTo 2).firstOrNull {
                first(it).box(room.copy(height = null)).height <= height + ROUNDING
            } ?: 1
            first(count).box(room)
        }
    }

    private companion object {
        /** The length of a part that would fill any room, when it is asked how long it wants to be. */
        const val UNASKED = 10f
        const val ROUNDING = 0.01f
    }
}

/** The space an icon of the font takes, for each unit of the size a design gives it. */
internal const val HOME_WIDGET_ICON_ROOM = 1.2f
