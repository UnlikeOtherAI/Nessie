package works.nessie.chat

import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.geometry.Rect
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private fun sectionIcon(key: String) = when (key) {
    "channels" -> NessieIconName.Conversations
    "comms" -> NessieIconName.Inbox
    "finance" -> NessieIconName.Credits
    "projects" -> NessieIconName.Checklist
    "dev" -> NessieIconName.Code
    "knowledge" -> NessieIconName.Document
    "admin" -> NessieIconName.Settings
    "search" -> NessieIconName.Search
    "more" -> NessieIconName.More
    else -> menuIcon(key) ?: NessieIconName.Folder
}

@Composable
internal fun ShellDock(model: JSONObject, choose: (String, String) -> Unit) {
    val items = model.rows("routes").map {
        val key = it.text("key")
        NessieTabItem(key, it.text("title"), sectionIcon(key), it.optInt("badge"))
    }
    val current = items.getOrNull(model.optInt("index")) ?: return
    NessieTabBar(current.value, { choose("select", it) }, items)
}

@Composable
internal fun MoreSections(model: JSONObject, copy: PageCopy, choose: (String, String) -> Unit) {
    val sections = model.rows("routes")
    val split = model.optInt("barCount")
    val frames = remember { mutableMapOf<String, Rect>() }
    var target by remember { mutableStateOf<String?>(null) }
    fun move(from: Int, to: Int) {
        if (from == to || to !in sections.indices) return
        val order = sections.map { it.text("key") }.toMutableList()
        order.add(to, order.removeAt(from))
        choose("order", JSONArray(order).toString())
    }
    NessieSheet(copy("More"), true, { choose("close", "") }, size = NessieSheetSize.Large) {
        for ((start, group) in listOf(0 to sections.take(split), split to sections.drop(split))) {
            if (group.isEmpty()) continue
            NessieSection(title = copy(if (start == 0) "Tab bar" else "More")) {
                group.forEachIndexed { offset, row ->
                    val key = row.text("key")
                    val index = start + offset
                    val title = row.text("title")
                    Row(Modifier.fillMaxWidth().onGloballyPositioned { frames[key] = it.boundsInRoot() }
                        .pointerInput(model, key) {
                            detectDragGesturesAfterLongPress(
                                onDragCancel = { target = null },
                                onDragEnd = {
                                    move(index, sections.indexOfFirst { it.text("key") == target })
                                    target = null
                                },
                                onDrag = { change, _ ->
                                    change.consume()
                                    val point = frames[key]?.topLeft?.plus(change.position)
                                    target = if (point == null) null else frames.entries.find { point in it.value }?.key
                                },
                            )
                        }, verticalAlignment = Alignment.CenterVertically) {
                        NessieListRow(title, Modifier.weight(1f), leading = NessieRowLeading.Icon(sectionIcon(key)),
                            isSelected = target == key || (target == null && index == model.optInt("index")),
                            onClick = { choose("select", key) })
                        NessieIconButton(NessieIconName.ArrowUp, copy("Move up") + " · " + title,
                            { move(index, index - 1) }, enabled = index > 0)
                        NessieIconButton(NessieIconName.ArrowDown, copy("Move down") + " · " + title,
                            { move(index, index + 1) }, enabled = index < sections.lastIndex)
                    }
                }
            }
        }
    }
}
