package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.geometry.Offset
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun AdminWorkflowCanvas(item: JSONObject, send: (JSONObject) -> Unit) {
    val diagram = item.obj("diagram")
    val words = item.obj("words")
    val editable = !item.optBoolean("disabled")
    fun event(action: String, id: String? = null) = JSONObject().put("action", action).put("id", id)
    fun point(action: String, id: String?, position: Offset) {
        if (position.x.isFinite() && position.y.isFinite()) {
            send(event(action, id).put("x", position.x.toDouble()).put("y", position.y.toDouble()))
        }
    }
    NessieWorkflowCanvas(
        nodes = diagram.rows("nodes").map { node ->
            val ports = node.optJSONArray("ports")
            NessieWorkflowNode(
                node.id, Offset(node.optDouble("x").toFloat(), node.optDouble("y").toFloat()),
                node.text("title"), node.text("detail"),
                icon = NessieIconName.entries.firstOrNull { it.name.equals(node.text("icon"), true) }
                    ?: NessieIconName.Play,
                tone = NessieTone.entries.firstOrNull { it.name.equals(node.text("tone"), true) } ?: NessieTone.Accent,
                input = node.optBoolean("input"), output = node.optBoolean("output"),
                ports = if (ports == null) emptyList() else List(ports.length()) { ports.optString(it) },
                selected = node.optBoolean("selected"),
            )
        },
        links = diagram.rows("links").map { link ->
            NessieWorkflowLink(link.id, link.text("source"), link.text("target"), link.text("label"),
                link.optInt("port"), link.optBoolean("selected"))
        },
        labels = NessieWorkflowLabels(words.text("zoomOut"), words.text("zoomIn"), words.text("reset"),
            words.text("fit"), words.text("connect")),
        panOnly = item.optBoolean("checked"),
        onSelect = { send(event(if (it == null) "clear" else "select", it)) },
        onLink = { send(event("link", it)) },
        onMove = if (editable) { id, position -> point("move", id, position) } else null,
        onCenter = { point("center", null, it) },
        onConnect = if (editable) { id, port, target ->
            send(event("connect", id).put("port", port).put("target", target))
        } else null,
    )
}
