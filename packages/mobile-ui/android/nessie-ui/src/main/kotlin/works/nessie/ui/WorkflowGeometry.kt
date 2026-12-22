package works.nessie.ui

import androidx.compose.ui.geometry.Offset

/** Positions are in workflow units, independent of screen density or zoom. */
data class NessieWorkflowNode(
    val id: String,
    val position: Offset,
    val title: String,
    val detail: String = "",
    val icon: NessieIconName = NessieIconName.Play,
    val tone: NessieTone = NessieTone.Accent,
    val ports: List<String> = emptyList(),
    val input: Boolean = true,
    val output: Boolean = true,
    val selected: Boolean = false,
) {
    internal val height get() = NessieSize.workflowHeader.value + ports.size * NessieSize.workflowPort.value
    internal fun contains(point: Offset): Boolean {
        val delta = point - position
        return delta.x in 0f..NessieSize.workflowWidth.value && delta.y in 0f..height
    }

    internal fun acceptsDrop(point: Offset): Boolean =
        input && (contains(point) || (point - anchor(null)).getDistance() <= NessieSize.touchTarget.value / 2)

    internal fun anchor(port: Int?): Offset {
        val offset = if (port != null && ports.isNotEmpty()) {
            NessieSize.workflowHeader.value + (port + 0.5f) * NessieSize.workflowPort.value
        } else NessieSize.workflowHeader.value / 2
        return position + Offset(if (port != null) NessieSize.workflowWidth.value else 0f, offset)
    }
}

data class NessieWorkflowLink(
    val id: String,
    val source: String,
    val target: String,
    val label: String,
    val port: Int = 0,
    val selected: Boolean = false,
)

data class NessieWorkflowLabels(
    val zoomOut: String,
    val zoomIn: String,
    val reset: String,
    val fit: String,
    val connect: String,
)

internal data class WorkflowViewport(val zoom: Float = 1f, val offset: Offset = Offset.Zero) {
    fun screen(point: Offset) = point * zoom + offset
    fun world(point: Offset) = (point - offset) / zoom

    fun scaled(value: Float, pivot: Offset): WorkflowViewport {
        val factor = value.coerceIn(0.2f, 2f)
        return WorkflowViewport(factor, pivot - world(pivot) * factor)
    }

    companion object {
        fun fit(nodes: List<NessieWorkflowNode>, size: Offset): WorkflowViewport {
            if (nodes.isEmpty() || size.x <= 0 || size.y <= 0) return WorkflowViewport()
            val left = nodes.minOf { it.position.x }
            val top = nodes.minOf { it.position.y }
            val right = nodes.maxOf { it.position.x } + NessieSize.workflowWidth.value
            val bottom = nodes.maxOf { it.position.y + it.height }
            val margin = 2 * NessieSize.workflowPadding.value
            val zoom = minOf((size.x - margin) / (right - left), (size.y - margin) / (bottom - top))
                .coerceIn(0.2f, 1f)
            return WorkflowViewport(zoom, (size - Offset(left + right, top + bottom) * zoom) / 2f)
        }
    }
}

internal data class WorkflowWire(val link: NessieWorkflowLink, val start: Offset, val end: Offset) {
    val middle get() = (start + end) / 2f
}
