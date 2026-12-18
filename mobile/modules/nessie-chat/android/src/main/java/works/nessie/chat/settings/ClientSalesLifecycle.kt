package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

private data class SalesStage(val key: String, val label: String, val instruction: String,
    val mark: String, val color: String) {
    fun wire() = clientsBody("key" to key, "label" to label.trim(), "instruction" to instruction.trim(),
        "mark" to mark, "color" to color.lowercase())
}

private fun JSONObject.salesStages() = rows("stages").map {
    SalesStage(it.text("key"), it.text("label"), it.text("instruction"), it.text("mark"), it.text("color"))
}

@Composable
internal fun ClientSalesLifecycle(session: PageSession, actions: PageActions) {
    val path = "$CLIENTS_API/outbox/lifecycle"
    val read = readPage(session.route.owner to path, actions.version) { session.get(path) }
    fun text(key: String) = session.clientSettings("commsOutbox.sales.$key")
    ClientsRead(session, read, actions, session.records("fields.loadFailed")) { latest ->
        var base by remember { mutableStateOf(latest) }
        var stages by remember { mutableStateOf(latest.salesStages()) }
        var replacements by remember { mutableStateOf(mapOf<String, String>()) }
        var saved by remember { mutableStateOf(false) }
        val original = base.salesStages()
        val conflict = latest.optInt("version") != base.optInt("version")
        val dirty = stages != original
        fun reset() { base = latest; stages = latest.salesStages(); replacements = emptyMap(); saved = false }
        val marks = listOf("uncontacted", "cold", "prospect", "client", "rejected", "cancelled", "other")
        if (!latest.optBoolean("canManage") || conflict) {
            if (conflict && latest.optBoolean("canManage")) {
                PageNote(text("conflict"))
                PageButton(text("reapply")) {
                    val previous = original.associateBy { it.key }
                    val mine = stages.associateBy { it.key }
                    val fresh = latest.salesStages()
                    stages = fresh.map { stage ->
                        val before = previous[stage.key]
                        val changed = mine[stage.key]
                        if (before == null || changed == null) stage else stage.copy(
                            label = if (before.label != changed.label) changed.label else stage.label,
                            instruction = if (before.instruction != changed.instruction) changed.instruction else stage.instruction,
                        )
                    } + stages.filter { it.key !in previous && fresh.none { row -> row.key == it.key } }
                    replacements = emptyMap()
                    base = latest
                }
                PageButton(text("useLatest"), onClick = ::reset)
            }
            latest.salesStages().forEach { NessieListRow(title = it.label, subtitle = it.instruction) }
        } else {
            stages.forEachIndexed { index, stage ->
                key(stage.key) {
                    fun set(value: SalesStage) { stages = stages.toMutableList().apply { this[index] = value } }
                    NessieSection {
                        ClientsField(text("name"), stage.label) { set(stage.copy(label = it)) }
                        ClientsPicker(text("face"), stage.mark, marks.map { it to text("marks.$it") }) {
                            set(stage.copy(mark = it))
                        }
                        ClientsField(text("color"), stage.color) { set(stage.copy(color = it)) }
                        NessiePageMargin {
                            NessieFormField(text("guidance")) {
                                NessieTextArea(stage.instruction, { set(stage.copy(instruction = it)) }, text("guidance"))
                            }
                        }
                        PageButton(text("up"), index > 0 && actions.busy == null) {
                            stages = stages.toMutableList().apply { add(index - 1, removeAt(index)) }
                        }
                        PageButton(text("down"), index < stages.lastIndex && actions.busy == null) {
                            stages = stages.toMutableList().apply { add(index + 1, removeAt(index)) }
                        }
                        if (stage.key !in listOf("cold", "uncontacted")) {
                            ClientsPicker(text("archive"), null, listOf("" to text("unused")) +
                                stages.filter { it.key != stage.key }.map { it.key to it.label }) { target ->
                                replacements = replacements.mapValues { if (it.value == stage.key) target else it.value }
                                    .filterValues(String::isNotEmpty)
                                if (target.isNotEmpty() && original.any { it.key == stage.key }) {
                                    replacements = replacements + (stage.key to target)
                                }
                                stages = stages.filterNot { it.key == stage.key }
                            }
                        }
                    }
                }
            }
            original.filter { old -> stages.none { it.key == old.key } }.forEach { old ->
                ClientsPicker(session.clientSettings("commsOutbox.sales.archived", "name" to old.label),
                    replacements[old.key].orEmpty(), listOf("" to text("unused")) +
                        stages.map { it.key to it.label }) { target ->
                    replacements = if (target.isEmpty()) replacements - old.key else replacements + (old.key to target)
                }
            }
            PageButton(text("add"), stages.size < 40 && actions.busy == null) {
                stages = stages + SalesStage("stage_" + UUID.randomUUID(), text("newStage"), "", "other", "#829b9e")
            }
            val wire = JSONArray(stages.map(SalesStage::wire))
            val valid = stages.size <= 40 && stages.all {
                it.label.isNotBlank() && it.label.length <= 80 && it.instruction.isNotBlank() &&
                    it.instruction.length <= 800 && it.color.matches(Regex("#[a-fA-F0-9]{6}"))
            } && wire.toString().toByteArray().size <= 13_000
            if (!valid) PageNote(text("invalid"))
            PageButton(text("save"), valid && dirty && actions.busy == null) {
                actions.submit("sales-lifecycle", text("conflict")) {
                    try {
                        val result = session.clientsWrite(path, "PATCH", clientsBody("version" to base.optInt("version"),
                            "stages" to wire, "replacements" to JSONObject(replacements)))
                        base = result
                        stages = result.salesStages()
                        replacements = emptyMap()
                        saved = true
                    } finally {
                        if (session.active()) actions.refresh()
                    }
                }
            }
            if (dirty) PageButton(session.copy("Cancel"), actions.busy == null, ::reset)
            if (saved && !dirty) PageNote(text("saved"))
        }
    }
}
