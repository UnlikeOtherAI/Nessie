package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt

/** The host decides which links are valid. Only the final drag position is sent back to it. */
@Composable
fun NessieWorkflowCanvas(
    nodes: List<NessieWorkflowNode>,
    links: List<NessieWorkflowLink>,
    labels: NessieWorkflowLabels,
    onSelect: (String?) -> Unit,
    onLink: (String) -> Unit,
    modifier: Modifier = Modifier,
    panOnly: Boolean = false,
    onMove: ((String, Offset) -> Unit)? = null,
    onConnect: ((String, Int, String?) -> Unit)? = null,
    onCenter: ((Offset) -> Unit)? = null,
) {
    val palette = LocalNessiePalette.current
    val density = LocalDensity.current.density
    val currentMove by rememberUpdatedState(onMove)
    val currentConnect by rememberUpdatedState(onConnect)
    val currentCenter by rememberUpdatedState(onCenter)
    val currentNodes by rememberUpdatedState(nodes)
    var moving by remember { mutableStateOf<NessieWorkflowNode?>(null) }
    var wire by remember { mutableStateOf<Pair<Offset, Offset>?>(null) }
    Column(modifier.fillMaxWidth().clip(RoundedCornerShape(NessieRadius.lg)).background(palette.surfaceRaised)) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val size = Offset(maxWidth.value, NessieSize.workflowHeight.value)
            val center = size / 2f
            var view by remember(size, nodes.isEmpty()) { mutableStateOf(WorkflowViewport.fit(nodes, size)) }
            LaunchedEffect(size, nodes.isEmpty()) { currentCenter?.invoke(view.world(center)) }
            val visible = nodes.map { node -> moving?.takeIf { it.id == node.id } ?: node }
            val byId = visible.associateBy { it.id }
            val wires = links.mapNotNull { link ->
                val source = byId[link.source] ?: return@mapNotNull null
                val target = byId[link.target] ?: return@mapNotNull null
                WorkflowWire(link, view.screen(source.anchor(link.port)), view.screen(target.anchor(null)))
            }
            val gestures = Modifier.pointerInput(size, panOnly, density, nodes.isEmpty()) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    val start = view
                    val first = start.world(down.position / density)
                    val port = if (panOnly || currentConnect == null) null else portAt(currentNodes, first)
                    val hit = if (panOnly || currentMove == null) null
                        else currentNodes.lastOrNull { it.contains(first) }
                    var dragging = false
                    var pinch = false
                    var last = first
                    try {
                        do {
                            val event = awaitPointerEvent(PointerEventPass.Initial)
                            val point = event.changes.first().position
                            val translation = (point - down.position) / density
                            if (event.changes.count { it.pressed } > 1) pinch = true
                            if (pinch || translation.getDistance() > NessieSpace.s4.value) dragging = true
                            if (dragging) {
                                if (pinch) {
                                    wire = null
                                    moving = null
                                    val pivot = event.calculateCentroid(useCurrent = false)
                                    if (pivot.x.isFinite() && pivot.y.isFinite()) {
                                        val next = view.scaled(view.zoom * event.calculateZoom(), pivot / density)
                                        view = next.copy(offset = next.offset + event.calculatePan() / density)
                                    }
                                } else if (port != null) {
                                    wire = start.screen(port.first.anchor(port.second)) to point / density
                                    last = start.world(point / density)
                                } else if (hit != null) {
                                    moving = hit.copy(position = hit.position + translation / start.zoom)
                                } else view = start.copy(offset = start.offset + translation)
                                event.changes.forEach { it.consume() }
                            }
                        } while (event.changes.any { it.pressed })
                        moving?.let { currentMove?.invoke(it.id, it.position) }
                        if (wire != null && port != null) {
                            currentNodes.lastOrNull { it.acceptsDrop(last) }?.let {
                                currentConnect?.invoke(port.first.id, port.second, it.id)
                            }
                        }
                        if (view != start) currentCenter?.invoke(view.world(center))
                    } finally {
                        moving = null
                        wire = null
                    }
                }
            }
            Column {
                Box(Modifier.fillMaxWidth().height(NessieSize.workflowHeight).clipToBounds()
                    .background(palette.surfaceSunken).then(gestures)) {
                    WorkflowFloor(view, wires, wire, Modifier.matchParentSize().clickable { onSelect(null) })
                    wires.forEach { edge ->
                        val target = NessieSize.touchTarget
                        NessieIconButton(NessieIconName.ArrowRight, edge.link.label, { onLink(edge.link.id) },
                            modifier = Modifier.absoluteOffset(edge.middle.x.dp - target / 2,
                                edge.middle.y.dp - target / 2))
                    }
                    visible.forEach { node ->
                        key(node.id) {
                            WorkflowCard(node, view, labels, onSelect, if (panOnly) null else onConnect)
                        }
                    }
                }
                fun update(next: WorkflowViewport) {
                    view = next
                    currentCenter?.invoke(next.world(center))
                }
                WorkflowZoomBar(view, labels, center, onFit = { update(WorkflowViewport.fit(nodes, size)) }) {
                    update(it)
                }
            }
        }
    }
}

/** The zoom buttons under a canvas: out, back to life size, in, and everything in view. */
@Composable
internal fun WorkflowZoomBar(
    view: WorkflowViewport,
    labels: NessieWorkflowLabels,
    center: Offset,
    modifier: Modifier = Modifier,
    floor: Float = 0.2f,
    ceiling: Float = 2f,
    onFit: () -> Unit,
    onChange: (WorkflowViewport) -> Unit,
) {
    fun zoom(value: Float) = onChange(view.scaled(value, center, floor, ceiling))
    Row(modifier.padding(horizontal = NessieSpace.s4), verticalAlignment = Alignment.CenterVertically) {
        NessieIconButton(NessieIconName.Minus, labels.zoomOut, { zoom(view.zoom / 1.25f) })
        NessieButton("${(view.zoom * 100).roundToInt()}%", { zoom(1f) },
            modifier = Modifier.semantics { contentDescription = labels.reset },
            variant = NessieButtonVariant.Plain)
        NessieIconButton(NessieIconName.Plus, labels.zoomIn, { zoom(view.zoom * 1.25f) })
        NessieIconButton(NessieIconName.Expand, labels.fit, onFit)
    }
}

private fun portAt(nodes: List<NessieWorkflowNode>, point: Offset): Pair<NessieWorkflowNode, Int>? {
    for (node in nodes.asReversed()) {
        if (!node.output) continue
        val height = if (node.ports.isEmpty()) NessieSize.touchTarget else NessieSize.workflowPort
        for (index in 0 until maxOf(1, node.ports.size)) {
            val delta = point - node.anchor(index)
            if (abs(delta.x) < NessieSize.touchTarget.value / 2 && abs(delta.y) < height.value / 2) {
                return node to index
            }
        }
    }
    return null
}

@Composable
private fun WorkflowFloor(
    view: WorkflowViewport,
    wires: List<WorkflowWire>,
    wire: Pair<Offset, Offset>?,
    modifier: Modifier,
) {
    val palette = LocalNessiePalette.current
    Canvas(modifier) {
        val pitch = NessieSpace.s24.toPx() * view.zoom
        var x = view.offset.x * density % pitch
        while (x < size.width) {
            var y = view.offset.y * density % pitch
            while (y < size.height) {
                drawCircle(palette.border, NessieSize.borderWidth.toPx(), Offset(x, y))
                y += pitch
            }
            x += pitch
        }
        for (edge in wires) {
            val start = edge.start * density
            val end = edge.end * density
            val bend = maxOf(NessieSpace.s24.toPx(), abs(end.x - start.x) / 2)
            val path = Path().apply {
                moveTo(start.x, start.y)
                cubicTo(start.x + bend, start.y, end.x - bend, end.y, end.x, end.y)
            }
            val color = if (edge.link.selected) palette.accent else palette.inkSubtle
            val width = if (edge.link.selected) NessieSize.focusRing else NessieSpace.s2
            drawPath(path, color, style = androidx.compose.ui.graphics.drawscope.Stroke(width.toPx()))
        }
        wire?.let { drawLine(palette.accent, it.first * density, it.second * density, NessieSpace.s2.toPx()) }
    }
}

@Composable
private fun WorkflowCard(
    node: NessieWorkflowNode,
    view: WorkflowViewport,
    labels: NessieWorkflowLabels,
    onSelect: (String?) -> Unit,
    onConnect: ((String, Int, String?) -> Unit)?,
) {
    val palette = LocalNessiePalette.current
    val position = view.screen(node.position)
    val shape = RoundedCornerShape(NessieRadius.md)
    val width = NessieSize.workflowWidth
    Box(Modifier.absoluteOffset(position.x.dp, position.y.dp).requiredSize(width, node.height.dp)
        .graphicsLayer {
            transformOrigin = TransformOrigin(0f, 0f)
            scaleX = view.zoom
            scaleY = view.zoom
        }.background(palette.surface, shape)
        .border(if (node.selected) NessieSpace.s2 else NessieSize.borderWidth,
            if (node.selected) palette.accent else palette.borderStrong, shape)) {
        Column(Modifier.fillMaxSize().semantics { selected = node.selected }.clickable { onSelect(node.id) }
            .padding(horizontal = NessieSpace.s12)) {
            Row(Modifier.height(NessieSize.workflowHeader), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                NessieIcon(node.icon,
                    Modifier.background(palette.toneSoft(node.tone), RoundedCornerShape(NessieRadius.sm))
                    .padding(NessieSpace.s6), size = NessieIconSize.Sm, tint = palette.toneFill(node.tone))
                Column {
                    NessieText(node.title, role = NessieTextRole.LabelStrong, maxLines = 1)
                    if (node.detail.isNotEmpty()) NessieText(node.detail, role = NessieTextRole.Caption,
                        tint = palette.inkMuted, maxLines = 1)
                }
            }
            for (port in node.ports) NessieText(port, Modifier.height(NessieSize.workflowPort),
                role = NessieTextRole.Caption, maxLines = 1)
        }
        if (node.input) Box(Modifier
            .absoluteOffset(-NessieSize.dot / 2, (NessieSize.workflowHeader - NessieSize.dot) / 2)
            .size(NessieSize.dot).background(palette.inkSubtle, CircleShape))
        if (onConnect != null && node.output) {
            val target = NessieSize.touchTarget
            val height = if (node.ports.isEmpty()) target else NessieSize.workflowPort
            for (index in 0 until maxOf(1, node.ports.size)) {
                val label = labels.connect + " " + node.ports.getOrElse(index) { node.title }
                Box(Modifier
                    .absoluteOffset(width - target / 2, (node.anchor(index).y - node.position.y).dp - height / 2)
                    .size(target, height).semantics { contentDescription = label }
                    .clickable { onConnect(node.id, index, null) }, contentAlignment = Alignment.Center) {
                    Box(Modifier.size(NessieSpace.s12).background(palette.accent, CircleShape))
                }
            }
        }
    }
}
