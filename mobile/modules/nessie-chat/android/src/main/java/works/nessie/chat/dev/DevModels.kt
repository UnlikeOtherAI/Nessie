package works.nessie.chat

import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import java.util.UUID
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** The edits one person holds against the team's table, and what the server said about the last save. */
@Stable
private class DevModelEdits {
    var draft by mutableStateOf<JSONObject?>(null)
    /** The view the last save answered with, newer than the read until that catches up. */
    var saved by mutableStateOf<JSONObject?>(null)
    /** The server's rows the draft was started from: the base of a 409 rebase. */
    var baseRows: List<JSONObject> = emptyList()
    /** The server's view carried by a 409, the person's edits still to re-apply or drop. */
    var conflict by mutableStateOf<JSONObject?>(null)
    var dropped by mutableStateOf<List<JSONObject>>(emptyList())
    var saving by mutableStateOf(false)
    var failed by mutableStateOf(false)
    var undoRows: List<JSONObject>? = null
    var undoNote by mutableStateOf<String?>(null)

    fun change(server: JSONObject, rows: List<JSONObject>) {
        if (draft == null) baseRows = server.rows("rows")
        draft = JSONObject((draft ?: server).toString()).put("rows", JSONArray(rows))
    }

    fun offerUndo(note: String, before: List<JSONObject>) {
        undoRows = before
        undoNote = note
    }
}

private const val DEV_MODELS_PATH = "$DEV_API/model-preferences"

/** The team's table of which model does which work, with what the computers really offer. */
@Composable
internal fun DevModels(session: PageSession) {
    val actions = rememberActions()
    val read = devRead(session, DEV_MODELS_PATH, actions)
    val edits = remember(session.route.owner) { DevModelEdits() }
    val scope = rememberCoroutineScope()

    fun put(view: JSONObject, change: JSONObject, then: () -> Unit = {}) {
        if (edits.saving) return
        val body = JSONObject(change.toString()).put("expectedRevision", view.optInt("revision"))
        edits.saving = true
        edits.failed = false
        scope.launch {
            try {
                val answer = session.exchange(DEV_MODELS_PATH, "PUT", body).obj("data")
                edits.saved = answer
                edits.dropped = answer.rows("droppedCustomRows")
                if (!change.has("dismissUpgradeNotice")) {
                    edits.draft = null
                    edits.conflict = null
                }
                then()
                actions.refresh()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                val current = (failure as? PageFailure)?.takeIf { it.code == "HTTP_409" }
                    ?.details?.optJSONObject("current")
                when {
                    current == null -> edits.failed = true
                    current.optBoolean("corrupt") -> {
                        edits.conflict = null
                        edits.draft = null
                        edits.saved = current
                        actions.refresh()
                    }
                    else -> {
                        edits.conflict = current
                        actions.refresh()
                    }
                }
            } finally {
                edits.saving = false
            }
        }
    }

    /** Rows still missing a model or a work type stay on screen; only complete ones can be stored. */
    fun save(value: JSONObject) {
        val (complete, unfinished) = value.rows("rows").partition(DevModelPreferences::isComplete)
        put(value, cardJson("rows" to JSONArray(complete))) {
            val view = edits.saved
            if (unfinished.isNotEmpty() && view != null) {
                edits.draft = JSONObject(view.toString()).put("rows", JSONArray(view.rows("rows") + unfinished))
            }
        }
    }

    DevScreen(session, session.dev("modelPreferences.title"), actions) {
        DevReadResult(session, read, actions, "modelPreferences.loadError") { data ->
            val server = edits.saved?.takeIf { it.optInt("revision") > data.optInt("revision") } ?: data
            val current = edits.draft ?: server
            val editable = server.optBoolean("canEdit")
            CardText(session.dev("modelPreferences.lead") +
                if (editable) "" else " " + session.dev("modelPreferences.readOnlyLead"))
            if (server.optBoolean("corrupt")) {
                DevModelCorrupt(session, editable, edits.saving, edits.failed) {
                    put(server, cardJson("resetToDefaults" to cardJson("removeCustomRows" to true)))
                }
                DevModelCatalog(session, server, false) {}
                return@DevReadResult
            }
            val rows = current.rows("rows")
            val models = server.rows("availableModels")
            val canChange = editable && !read.failed && !edits.saving
            DevModelNotices(session, server, edits,
                onRetry = { save(current) },
                onReapply = { conflict ->
                    val merged = DevModelPreferences.rebase(
                        base = edits.baseRows.ifEmpty { server.rows("rows") },
                        local = current.rows("rows"), server = conflict.rows("rows"))
                    val rebased = JSONObject(conflict.toString()).put("rows", JSONArray(merged))
                    edits.conflict = null
                    edits.saved = conflict
                    edits.baseRows = conflict.rows("rows")
                    edits.draft = rebased
                    save(rebased)
                },
                onDiscard = {
                    edits.conflict = null
                    edits.draft = null
                    actions.refresh()
                },
                onDismissUpgrade = {
                    if (editable) put(server, cardJson("dismissUpgradeNotice" to true))
                })
            DevModelCatalog(session, server, canChange) { model ->
                edits.change(server, rows + DevModelPreferences.withModel(devEmptyRow(), model.text("slug"), models))
            }
            edits.undoNote?.let { note ->
                NessieCard {
                    NessieText(note, role = NessieTextRole.Caption)
                    NessieButton(session.dev("modelPreferences.actions.undo"), onClick = {
                        edits.undoRows?.let { edits.change(server, it) }
                        edits.undoRows = null
                        edits.undoNote = null
                    })
                }
            }
            val hint = DevModelPreferences.reviewHint(rows, models)
            val noComputers = server.optInt("connectedComputers") == 0 && models.isEmpty()
            rows.forEachIndexed { index, row -> key(row.id) {
                DevModelRow(session, row, index, rows.size, models, canChange, noComputers,
                    hint?.takeIf { it.first == row.id }?.let { (_, vendor, count) ->
                        session.dev(
                            "modelPreferences.warnings.sameVendorReview" + if (count == 2) "Two" else "Many",
                            "vendor" to session.devWord("modelPreferences.vendors", vendor), "count" to count)
                    },
                    DevModelRowActions(
                        replace = { next -> edits.change(server, rows.map { if (it.id == row.id) next else it }) },
                        move = { delta ->
                            edits.change(server, rows.toMutableList().apply { add(index + delta, removeAt(index)) })
                        },
                        duplicate = {
                            val copy = JSONObject(row.toString()).put("id", UUID.randomUUID().toString()).apply {
                                if (!isNull("presetKey")) {
                                    put("presetKey", JSONObject.NULL)
                                    put("presetVersion", JSONObject.NULL)
                                }
                            }
                            edits.change(server, rows.toMutableList().apply { add(index + 1, copy) })
                        },
                        restore = {
                            edits.offerUndo(session.dev("modelPreferences.toast.rowReset"), rows)
                            edits.change(server, rows.map {
                                if (it.id == row.id) DevModelPreferences.reset(it) else it
                            })
                        },
                        delete = {
                            edits.offerUndo(session.dev("modelPreferences.toast.deleted",
                                "name" to DevModelPreferences.name(row, models)), rows)
                            edits.change(server, rows.filterNot { it.id == row.id })
                        },
                    ))
            } }
            if (canChange || edits.saving) {
                NessieButton(session.dev("modelPreferences.actions.addRow"),
                    onClick = { edits.change(server, rows + devEmptyRow()) })
                if (edits.draft != null) {
                    NessieButton(session.dev("common.save"), isLoading = edits.saving, onClick = { save(current) })
                    NessieButton(session.dev("common.cancel"), onClick = {
                        edits.draft = null
                        edits.failed = false
                    })
                }
                DevModelReset(session, server, rows) { removeCustom ->
                    put(server, cardJson("resetToDefaults" to cardJson("removeCustomRows" to removeCustom))) {
                        edits.offerUndo(session.dev("modelPreferences.toast.resetDefaults"), rows)
                    }
                }
            }
            DevModelPreview(session, rows)
        }
    }
}

private fun devEmptyRow(): JSONObject = cardJson(
    "id" to UUID.randomUUID().toString(), "modelSlug" to "", "workTypeCustom" to "",
    "workTypeKey" to JSONObject.NULL, "presetKey" to JSONObject.NULL, "presetVersion" to JSONObject.NULL,
    "notes" to "", "editedFromDefault" to false, "effort" to JSONObject.NULL, "maxEffort" to JSONObject.NULL,
)

/** A stored table that fails validation is never shown as the team's; only a reset recovers it. */
@Composable
private fun DevModelCorrupt(
    session: PageSession, canEdit: Boolean, saving: Boolean, failed: Boolean, reset: () -> Unit,
) {
    NessieNotice(
        session.dev(if (canEdit) "modelPreferences.corrupt.body" else "modelPreferences.corrupt.readOnlyBody"),
        title = session.dev("modelPreferences.corrupt.title"), tone = NessieTone.Danger)
    if (failed) NessieNotice(session.dev("common.autosave.failed"), tone = NessieTone.Danger)
    if (canEdit) NessieButton(
        session.dev(if (saving) "modelPreferences.corrupt.resetting" else "modelPreferences.corrupt.resetAction"),
        isLoading = saving, onClick = reset)
}

@Composable
private fun DevModelNotices(
    session: PageSession, server: JSONObject, edits: DevModelEdits, onRetry: () -> Unit,
    onReapply: (JSONObject) -> Unit, onDiscard: () -> Unit, onDismissUpgrade: () -> Unit,
) {
    var upgradeHidden by remember { mutableStateOf(false) }
    if (edits.failed) {
        NessieNotice(session.dev("common.autosave.failed"), tone = NessieTone.Danger)
        NessieButton(session.dev("common.autosave.retry"), onClick = onRetry)
    }
    edits.conflict?.let { conflict ->
        NessieCard {
            NessieCardHeader(session.dev("modelPreferences.save.conflict"))
            NessieText(session.dev("modelPreferences.save.conflictBody"), role = NessieTextRole.Caption)
            NessieButton(session.dev("modelPreferences.save.reapply"), onClick = { onReapply(conflict) })
            NessieButton(session.dev("modelPreferences.save.discard"), onClick = onDiscard)
        }
    }
    val upgrade = server.optJSONObject("upgradeNotice")
    if (upgrade != null && !upgradeHidden) {
        val title = session.devCount(
            "modelPreferences.upgradeNotice.title", upgrade.optJSONArray("upgradedKeys")?.length() ?: 0,
        ).replace("{{version}}", upgrade.optInt("toVersion").toString())
        NessieNotice(title + " " + session.dev("modelPreferences.upgradeNotice.body"), onDismiss = {
            upgradeHidden = true
            onDismissUpgrade()
        })
    }
    if (edits.dropped.isEmpty()) return
    NessieNotice(
        session.devCount("modelPreferences.resetDroppedNotice.title", edits.dropped.size) + " " +
            session.dev("modelPreferences.resetDroppedNotice.body"),
        tone = NessieTone.Warning, onDismiss = { edits.dropped = emptyList() },
    ) {
        edits.dropped.forEach { item ->
            val model = DevModelPreferences.name(item, server.rows("availableModels"))
            val type = devModelWorkType(session, item)
            CardText(session.dev("modelPreferences.resetDroppedNotice.item",
                "model" to model.ifEmpty { session.dev("modelPreferences.resetDroppedNotice.unnamedModel") },
                "workType" to type.ifEmpty { session.dev("modelPreferences.resetDroppedNotice.unnamedWorkType") },
                "reason" to session.devWord("modelPreferences.resetDroppedNotice.reasons", item.text("reasonCode"))))
        }
    }
}

@Composable
private fun DevModelReset(
    session: PageSession, server: JSONObject, rows: List<JSONObject>, reset: (Boolean) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    var removeCustom by remember { mutableStateOf(false) }
    if (!open) {
        NessieButton(session.dev("modelPreferences.actions.resetDefaults"), onClick = {
            removeCustom = false
            open = true
        })
        return
    }
    val custom = rows.count { it.isNull("presetKey") }
    NessieCard {
        NessieCardHeader(session.dev("modelPreferences.resetDialog.title"))
        CardText(session.dev("modelPreferences.resetDialog.body",
            "count" to DevModelPreferences.presets.size, "version" to server.optInt("defaultsVersion")))
        if (custom > 0) NessieChoiceRow(
            session.devCount("modelPreferences.resetDialog.removeCustom", custom), isSelected = removeCustom,
            kind = NessieChoiceKind.Multiple, onClick = { removeCustom = !removeCustom })
        NessieButton(session.dev("modelPreferences.resetDialog.confirm"), destructive = true, onClick = {
            open = false
            reset(removeCustom)
        })
        NessieButton(session.dev("modelPreferences.resetDialog.cancel"), onClick = { open = false })
    }
}

@Composable
private fun DevModelPreview(session: PageSession, rows: List<JSONObject>) {
    var preview by remember { mutableStateOf("") }
    var copied by remember { mutableStateOf(false) }
    val clipboard = LocalClipboardManager.current
    NessieSection(title = session.dev("modelPreferences.preview.title")) {
        NessieText(session.dev("modelPreferences.preview.subtitle"), role = NessieTextRole.Caption)
        // The shared compiler answers through the preview route, shortly after the last change.
        if (preview.isEmpty()) {
            NessieText(session.dev("modelPreferences.preview.empty"), role = NessieTextRole.Caption)
        } else {
            NessieButton(session.dev("modelPreferences.preview.${if (copied) "copied" else "copy"}"), onClick = {
                clipboard.setText(AnnotatedString(preview))
                copied = true
            })
            SelectionContainer { CardText(preview) }
            NessieText(session.dev("modelPreferences.preview.fencedNote"), role = NessieTextRole.Caption)
        }
    }
    LaunchedEffect(rows.joinToString("|") { it.toString() }) {
        delay(600)
        try {
            val answer = session.post("$DEV_MODELS_PATH/preview", cardJson("rows" to JSONArray(rows)))
            if (session.active()) {
                preview = answer.text("prompt")
                copied = false
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The last compiled prompt stays until the next one lands.
        }
    }
}
