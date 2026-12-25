package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val STEP_LIMIT = 200
private val STEP_WORDS = listOf("title", "instructions", "result")

/**
 * A ticket's checklist: a title and ordered steps (docs/standards/ticket-activity.md). Creating it,
 * adding a step and removing an empty checklist are buttons; a tick, a move and a removal happen as
 * they are pressed; the title and a step's words are saved with Done.
 */
@Composable
internal fun TicketChecklistSection(store: TicketStore) {
    val session = store.session
    val scope = rememberCoroutineScope()
    val checklist = store.checklist
    val steps = checklist?.rows("steps").orEmpty()
    val fail = session.proj("checklist.saveError")
    fun save(change: JSONObject) = store.change(fail) { store.editChecklist(change) }

    NessieSection(title = session.ticket("taskDialog.checklistTab")) {
        when {
            "checklist" in store.failures ->
                TicketFailure(session.ticket("checklist.loadError")) { scope.launch { store.readChecklist() } }
            checklist == null -> NessieSpinner()
            checklist.length() == 0 -> {
                NessieListRow(
                    session.proj("checklist.empty"), leading = NessieRowLeading.Icon(NessieIconName.Checklist),
                )
                if (store.editable) TicketChecklistCreation(store, fail)
            }
            else -> {
                TicketChecklistTitle(store, checklist.text("title"), fail)
                steps.forEachIndexed { index, step ->
                    TicketChecklistStep(store, step, index, steps.lastIndex, ::save)
                }
                if (store.editable && !store.writing) TicketChecklistAdditions(store, steps.size, ::save)
            }
        }
    }
}

/** The checklist does not exist yet: its first title, and the button that makes it. */
@Composable
private fun TicketChecklistCreation(store: TicketStore, fail: String) {
    val session = store.session
    var title by remember { mutableStateOf("") }
    Column(Modifier.padding(NessieSpace.s16)) {
        NessieFormField(session.proj("checklist.title"), isRequired = true) {
            NessieTextField(title, { title = it }, session.proj("checklist.title"))
        }
        NessieButton(
            session.ticket("checklist.create"), onClick = {
                store.change(fail) {
                    store.createChecklist(title.trim())
                    title = ""
                }
            }, variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact,
            isLoading = store.writing, enabled = title.isNotBlank() && !store.writing,
        )
    }
}

/** The checklist's own title, renamed in a sheet: an emptied title is held, not sent. */
@Composable
private fun TicketChecklistTitle(store: TicketStore, saved: String, fail: String) {
    val session = store.session
    var renaming by remember { mutableStateOf(false) }
    var title by remember { mutableStateOf(saved) }
    NessieListRow(
        session.proj("checklist.title"), subtitle = saved, accessory = NessieRowAccessory.Chevron,
        onClick = if (store.editable && !store.writing) ({ title = saved; renaming = true }) else null,
    )
    if (renaming) {
        NessieSheet(
            session.proj("checklist.title"), true, { renaming = false },
            confirm = NessieSheetAction(
                session.ticket("comments.save"), enabled = title.isNotBlank() && !store.writing,
                isLoading = store.writing,
            ) {
                store.change(fail) {
                    store.editChecklist(JSONObject().put("action", "rename").put("title", title.trim()))
                    renaming = false
                }
            },
        ) {
            NessiePageMargin {
                NessieFormField(session.proj("checklist.title"), isRequired = true) {
                    NessieTextField(title, { title = it }, session.proj("checklist.title"))
                }
            }
        }
    }
}

/** One step: its tick, its words, and what can be done with it. Its editor opens under it. */
@Composable
private fun TicketChecklistStep(
    store: TicketStore, step: JSONObject, index: Int, last: Int, save: (JSONObject) -> Unit,
) {
    val session = store.session
    val key = step.text("key")
    val done = step.text("completedAt").isNotEmpty()
    val said = step.text("result").ifEmpty { step.text("instructions") }
    var editing by remember(key) { mutableStateOf(false) }
    var words by remember(key) { mutableStateOf(STEP_WORDS.associateWith { step.text(it) }) }
    val editable = store.editable && !store.writing
    Row(verticalAlignment = Alignment.CenterVertically) {
        NessieChoiceRow(
            step.text("title"), isSelected = done, onClick = {
                save(JSONObject().put("action", "update").put("stepKey", key).put("completed", !done))
            },
            modifier = Modifier.weight(1f), detail = said.takeIf(String::isNotBlank), kind = NessieChoiceKind.Multiple,
        )
        if (editable) {
            TicketStepMenu(
                session, store, step, index, last, onEdit = { editing = true }, onMove = {
                    save(JSONObject().put("action", "reorder").put("stepKeys", store.stepOrder(key, it)))
                }, onRemove = { save(JSONObject().put("action", "remove").put("stepKey", key)) },
            )
        }
    }
    if (editing && editable) {
        TicketStepEditor(store, words, { words = it }, fail = {
            save(stepWords(key, words))
            editing = false
        }) { editing = false }
    }
}

/** The change that saves a step's words; an empty result clears it. */
private fun stepWords(key: String, words: Map<String, String>): JSONObject = JSONObject()
    .put("action", "update").put("stepKey", key)
    .put("title", words.getValue("title").trim()).put("instructions", words.getValue("instructions"))
    .put("result", words["result"]?.takeIf(String::isNotBlank) ?: JSONObject.NULL)

/** A step's words: its title, what to do and what was found. Each is saved with Done. */
@Composable
private fun TicketStepEditor(
    store: TicketStore, words: Map<String, String>, set: (Map<String, String>) -> Unit,
    fail: () -> Unit, cancel: () -> Unit,
) {
    val session = store.session
    val name = session.ticket("checklist.stepTitle")
    val blank = words.getValue("title").isBlank()
    Column(Modifier.padding(NessieSpace.s16)) {
        NessieFormField(name, error = session.ticket("checklist.stepTitleRequired").takeIf { blank }) {
            NessieTextField(
                words.getValue("title"), { set(words + ("title" to it)) }, name, hasError = blank,
            )
        }
        val instructions = session.ticket("checklist.instructions")
        NessieFormField(instructions) {
            NessieTextArea(
                words.getValue("instructions"), { set(words + ("instructions" to it)) }, instructions,
                minLines = 2, maxLines = 5,
            )
        }
        val result = session.ticket("checklist.resultFor", "title" to words.getValue("title"))
        NessieFormField(result) {
            NessieTextArea(
                words.getValue("result"), { set(words + ("result" to it)) },
                session.ticket("checklist.resultPlaceholder"), minLines = 2, maxLines = 5,
            )
        }
        NessieButtonRow {
            NessieButton(session.ticket("comments.cancel"), cancel, size = NessieButtonSize.Compact)
            // A step needs a title: until it has one, it keeps the old title.
            NessieButton(
                session.ticket("taskDescription.done"), fail, variant = NessieButtonVariant.Primary,
                size = NessieButtonSize.Compact, isLoading = store.writing, enabled = !blank && !store.writing,
            )
        }
    }
}

/** What can be done with a step: change its words, move it, take it off. */
@Composable
private fun TicketStepMenu(
    session: PageSession, store: TicketStore, step: JSONObject, index: Int, last: Int,
    onEdit: () -> Unit, onMove: (Int) -> Unit, onRemove: () -> Unit,
) {
    val name = step.text("title")
    val more = session.ticket("checklist.editStep") + ", " + name
    val idle = !store.writing
    val items = buildList {
        add(NessieMenuItem(session.ticket("checklist.editStep"), icon = NessieIconName.Pencil, onClick = onEdit))
        if (index > 0) {
            add(
                NessieMenuItem(
                    session.ticket("checklist.moveUp", "title" to name), icon = NessieIconName.ArrowUp,
                    enabled = idle, onClick = { onMove(-1) },
                ),
            )
        }
        if (index < last) {
            add(
                NessieMenuItem(
                    session.ticket("checklist.moveDown", "title" to name), icon = NessieIconName.ArrowDown,
                    enabled = idle, onClick = { onMove(1) },
                ),
            )
        }
        add(
            NessieMenuItem(
                session.ticket("checklist.removeStep", "title" to name), icon = NessieIconName.Trash,
                destructive = true, enabled = idle, onClick = onRemove,
            ),
        )
    }
    NessieMenu(
        listOf(items), label = more, modifier = Modifier.padding(end = NessieSpace.s8),
    ) { NessieIconButton(NessieIconName.Ellipsis, more, onClick = {}) }
}

/** The next step, and the way to remove a checklist that holds none. */
@Composable
private fun TicketChecklistAdditions(store: TicketStore, count: Int, save: (JSONObject) -> Unit) {
    val session = store.session
    var newStep by remember { mutableStateOf("") }
    Column(Modifier.padding(NessieSpace.s16)) {
        val field = session.proj("checklist.newStep")
        NessieFormField(field) { NessieTextField(newStep, { newStep = it }, field) }
        NessieButtonRow {
            val fail = session.proj("checklist.saveError")
            val add = JSONObject().put("action", "add").put("title", newStep.trim()).put("instructions", "")
            NessieButton(
                session.ticket("checklist.addStep"), onClick = {
                    store.change(fail) {
                        store.editChecklist(add)
                        newStep = ""
                    }
                }, size = NessieButtonSize.Compact, isLoading = store.writing,
                enabled = newStep.isNotBlank() && count < STEP_LIMIT && !store.writing,
            )
            if (count == 0) {
                NessieButton(
                    session.ticket("checklist.removeChecklist"), { save(JSONObject().put("action", "delete")) },
                    variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact,
                    destructive = true, enabled = !store.writing,
                )
            }
        }
    }
}

/** Makes the ticket's checklist; there is one per ticket. */
internal suspend fun TicketStore.createChecklist(title: String) {
    require(title.isNotBlank())
    val body = JSONObject().put("title", title).put("steps", JSONArray())
    checklist = session.exchange("$taskPath/checklist", "POST", body).obj("data")
}

/** One change to the checklist (`EditTaskChecklistBody`). The answer is the checklist as it stands. */
internal suspend fun TicketStore.editChecklist(change: JSONObject) {
    checklist = session.exchange("$taskPath/checklist", "PATCH", change).obj("data")
}

/** The order of the steps with one moved: `key` by `offset` places, up (−1) or down (+1). */
internal fun TicketStore.stepOrder(key: String, offset: Int): JSONArray {
    val order = checklist?.rows("steps").orEmpty().map { it.text("key") }.toMutableList()
    val from = order.indexOf(key)
    if (from in order.indices && from + offset in order.indices) {
        order[from] = order[from + offset]
        order[from + offset] = key
    }
    return JSONArray(order)
}
