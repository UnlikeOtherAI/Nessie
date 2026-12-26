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

/** The stages every team starts with: their English wording and colour, as `DEFAULT_SALES_STAGES` has them. */
private class ShippedStage(val label: String, val instruction: String, val color: String)

private val shippedStages = mapOf(
    "uncontacted" to ShippedStage("Uncontacted", "First outreach has not been accepted and no conversation has " +
        "begun. Research and drafts do not count as contact.", "#88929e"),
    "cold" to ShippedStage("Contacted · Cold", "Contact has been made. There is no meaningful evidence of " +
        "interest. A routine acknowledgement alone is insufficient.", "#54a9ed"),
    "prospect" to ShippedStage("Prospect", "The person expressed interest, asked for details or agreed to a " +
        "next step.", "#eb9742"),
    "client" to ShippedStage("Client", "A purchase, agreement or other reliable evidence establishes an " +
        "active client relationship.", "#54b87a"),
    "rejected" to ShippedStage("Rejected", "The person explicitly declined this outreach or asked for " +
        "contact to stop.", "#d57578"),
    "cancelled" to ShippedStage("Cancelled", "A previously agreed sale, service or engagement was called " +
        "off.", "#a48acc"),
    "other" to ShippedStage("Other", "The relationship clearly falls outside the other stages. Uncertainty " +
        "alone is insufficient.", "#829b9e"),
)

/** Only the shipped wording is translated; a team's own name and rule travel as written. */
private fun PageSession.stageName(stage: SalesStage): String =
    if (shippedStages[stage.key]?.label == stage.label) clientSettings("commsOutbox.sales.marks." + stage.key)
    else stage.label

private fun PageSession.stageRule(stage: SalesStage): String =
    if (shippedStages[stage.key]?.instruction == stage.instruction)
        clientSettings("commsOutbox.sales.instructions." + stage.key)
    else stage.instruction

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
                // What would be lost or reapplied, before either is chosen.
                stages.filter { mine ->
                    val before = original.firstOrNull { it.key == mine.key }
                    before?.label != mine.label || before.instruction != mine.instruction
                }.forEach { NessieListRow(title = session.stageName(it), subtitle = session.stageRule(it),
                    subtitleLines = 8) }
                PageButton(text("reapply")) {
                    val previous = original.associateBy { it.key }
                    val mine = stages.associateBy { it.key }
                    val fresh = latest.salesStages()
                    stages = fresh.map { stage ->
                        val before = previous[stage.key]
                        val changed = mine[stage.key]
                        if (before == null || changed == null) stage else stage.copy(
                            label = if (before.label != changed.label) changed.label else stage.label,
                            instruction = if (before.instruction == changed.instruction) stage.instruction
                            else changed.instruction,
                        )
                    } + stages.filter { it.key !in previous && fresh.none { row -> row.key == it.key } }
                    replacements = emptyMap()
                    base = latest
                }
                PageButton(text("useLatest"), onClick = ::reset)
            }
            latest.salesStages().forEach {
                NessieListRow(title = session.stageName(it), subtitle = session.stageRule(it), subtitleLines = 8,
                    leading = NessieRowLeading.Stage(clientsStage(it.key, it.mark, color = it.color)))
            }
        } else {
            stages.forEachIndexed { index, stage ->
                key(stage.key) {
                    fun set(value: SalesStage) { stages = stages.toMutableList().apply { this[index] = value } }
                    NessieSection {
                        ClientsField(text("name"), session.stageName(stage)) { set(stage.copy(label = it)) }
                        ClientsStageMarkPicker(text("face"), stage.mark, marks.map {
                            ClientsStageOption(it, text("marks.$it"), clientsStage(stage.key, it, color = stage.color))
                        }) { set(stage.copy(mark = it)) }
                        NessiePageMargin {
                            NessieColorPicker(
                                text("color"),
                                stage.color,
                                { set(stage.copy(color = it)) },
                                swatches = shippedStages.map { (mark, shipped) ->
                                    NessieSwatch(shipped.color, text("marks.$mark"))
                                },
                            )
                        }
                        NessiePageMargin {
                            NessieFormField(text("guidance")) {
                                NessieTextArea(session.stageRule(stage), { set(stage.copy(instruction = it)) },
                                    text("guidance"))
                            }
                        }
                        PageButton(text("up"), index > 0 && actions.busy == null) {
                            stages = stages.toMutableList().apply { add(index - 1, removeAt(index)) }
                        }
                        PageButton(text("down"), index < stages.lastIndex && actions.busy == null) {
                            stages = stages.toMutableList().apply { add(index + 1, removeAt(index)) }
                        }
                        if (stage.key !in listOf("cold", "uncontacted")) {
                            // A stage others were moved into cannot itself go nowhere.
                            val unused = if (stage.key in replacements.values) emptyList()
                            else listOf("" to text("unused"))
                            ClientsPicker(text("archive"), null,
                                unused + stages.filter { it.key != stage.key }.map {
                                    it.key to session.stageName(it)
                                }) { target ->
                                replacements = replacements
                                    .mapValues { if (it.value == stage.key) target else it.value }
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
                ClientsPicker(session.clientSettings("commsOutbox.sales.archived", "name" to session.stageName(old)),
                    replacements[old.key].orEmpty(), listOf("" to text("unused")) +
                        stages.map { it.key to session.stageName(it) }) { target ->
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
                actions.submitRecovering("sales-lifecycle", { error ->
                    text(if (error.refusalStatus == 409) "conflict" else "failed")
                }) {
                    try {
                        val body = clientsBody("version" to base.optInt("version"), "stages" to wire,
                            "replacements" to JSONObject(replacements))
                        val result = session.clientsWrite(path, "PATCH", body)
                        base = result
                        stages = result.salesStages()
                        replacements = emptyMap()
                        saved = true
                    } finally {
                        if (session.active()) actions.refresh()
                    }
                }
            }
            if (dirty) PageButton(session.copy("Cancel"), actions.busy == null, onClick = ::reset)
            if (saved && !dirty) PageNote(text("saved"))
        }
    }
}
