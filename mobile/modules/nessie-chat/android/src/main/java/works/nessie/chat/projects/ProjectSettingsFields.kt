package works.nessie.chat

import androidx.compose.runtime.*
import java.time.Instant
import java.util.Locale
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** The kinds of custom field, in the web's order. */
private val fieldTypes = listOf("text", "number", "date", "url", "select", "multi_select", "user")

/** Project settings › Fields: the fields this project's tickets carry, and each one's choices. */
@Composable
internal fun ProjectSettingsFields(writer: ProjectWriter, fields: List<JSONObject>, canModify: Boolean) {
    val session = writer.session
    var editing by remember { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var type by remember { mutableStateOf("text") }
    val path = "${writer.path}/fields"

    NessieSection(
        title = session.proj("fieldSettings.title"), footer = session.proj("fieldSettings.description"),
    ) {
        fields.forEach { field ->
            NessieListRow(
                field.text("name"),
                subtitle = projDetails(
                    session.proj("fieldSettings.type.${field.text("type")}"),
                    if (field.optBoolean("showOnCard")) session.proj("fieldSettings.showOnCard") else "",
                ),
                accessory = NessieRowAccessory.Chevron.takeIf { canModify },
                onClick = if (canModify) {
                    { editing = field.id }
                } else {
                    null
                },
            )
        }
        if (fields.isEmpty()) {
            NessieEmptyState(
                session.proj("fieldSettings.emptyTitle"),
                message = session.proj("fieldSettings.emptyBody"),
                icon = NessieIconName.List,
            )
        }
    }
    if (!canModify) return
    NessieSection {
        NessieListRow(
            session.proj("fieldSettings.addField"),
            leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
            onClick = {
                name = ""
                type = "text"
                creating = true
            },
        )
    }
    val edited = fields.firstOrNull { it.id == editing }
    NessieSheet(
        edited?.text("name").orEmpty(),
        isPresented = edited != null,
        onClose = { editing = null },
        size = NessieSheetSize.Large,
    ) {
        if (edited != null) ProjectFieldEditor(writer, edited) { editing = null }
    }
    NessieSheet(
        session.proj("fieldSettings.addField"),
        isPresented = creating,
        onClose = { creating = false },
        confirm = NessieSheetAction(
            session.proj("common.add"),
            enabled = name.isNotBlank(),
            isLoading = writer.actions.busy == "add-field",
        ) {
            writer.change("add-field", session.proj("fieldSettings.addFieldError")) {
                session.exchange(path, "POST", JSONObject().put("name", name.trim()).put("type", type))
                creating = false
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(session.proj("fieldSettings.newFieldName"), isRequired = true) {
                NessieTextField(name, { name = it }, session.proj("fieldSettings.newFieldNamePlaceholder"))
            }
        }
        NessiePageMargin {
            NessieFormField(session.proj("fieldSettings.newFieldType")) {
                NessieSelect(
                    session.proj("fieldSettings.newFieldType"),
                    value = type,
                    onChange = { type = it },
                    options = fieldTypes.map { NessieOption(it, session.proj("fieldSettings.type.$it")) },
                )
            }
        }
    }
}

/** One field: its name, whether cards show it, its choices when it offers any, and removing it. */
@Composable
private fun ProjectFieldEditor(writer: ProjectWriter, field: JSONObject, close: () -> Unit) {
    val session = writer.session
    val held = field.text("name")
    var name by remember(field.id, held) { mutableStateOf(held) }
    var choice by remember(field.id) { mutableStateOf("") }
    var choiceError by remember(field.id) { mutableStateOf<String?>(null) }
    var confirming by remember { mutableStateOf(false) }
    val path = "${writer.path}/fields/${segment(field.id)}"
    val options = field.rows("options")
    val patch: (JSONObject, String, () -> Unit) -> Unit = { body, failure, after ->
        writer.change("field", session.proj(failure)) {
            session.exchange(path, "PATCH", body)
            after()
        }
    }

    NessiePageMargin {
        NessieFormField(session.proj("fieldSettings.fieldName"), isRequired = true) {
            NessieTextField(name, { name = it }, session.proj("fieldSettings.fieldName"))
        }
    }
    NessiePageMargin {
        NessieButton(
            session.proj("common.save"),
            onClick = { patch(JSONObject().put("name", name.trim()), "fieldSettings.renameError") {} },
            variant = NessieButtonVariant.Primary,
            fullWidth = true,
            isLoading = writer.actions.busy == "field",
            enabled = name.isNotBlank() && name.trim() != held,
        )
    }
    NessieSection {
        NessieSwitchRow(
            session.proj("fieldSettings.showOnCard"),
            value = field.optBoolean("showOnCard"),
            onChange = { on ->
                patch(JSONObject().put("showOnCard", on), "fieldSettings.showOnCardError") {}
            },
            isBusy = writer.busy,
        )
    }
    if (field.text("type") in listOf("select", "multi_select")) {
        NessieSection {
            options.filter { it.text("retiredAt").isEmpty() }.forEach { option ->
                NessieListRow(
                    option.text("label"),
                    meta = session.proj("fieldSettings.retireOption", "label" to option.text("label")),
                    onClick = {
                        val now = Instant.now().toString()
                        val next = options.map { written(it, now.takeIf { _ -> it.id == option.id }) }
                        patch(
                            JSONObject().put("options", JSONArray(next)), "fieldSettings.retireOptionError",
                        ) {}
                    },
                )
            }
        }
        NessiePageMargin {
            NessieFormField(session.proj("fieldSettings.newOptionFor", "name" to held), error = choiceError) {
                NessieTextField(
                    choice, { choice = it; choiceError = null }, session.proj("fieldSettings.addOption"),
                    hasError = choiceError != null,
                )
            }
        }
        NessiePageMargin {
            NessieButton(
                session.proj("common.add"),
                onClick = {
                    val label = choice.trim()
                    val taken = options.any {
                        it.text("retiredAt").isEmpty() && it.text("label").equals(label, ignoreCase = true)
                    }
                    if (taken) {
                        choiceError =
                            session.proj("fieldSettings.duplicateOption", "label" to label, "name" to held)
                    } else {
                        val next = options.map { written(it, null) } +
                            JSONObject().put("id", optionId(label)).put("label", label)
                                .put("retiredAt", JSONObject.NULL)
                        patch(
                            JSONObject().put("options", JSONArray(next)), "fieldSettings.addOptionError",
                        ) { choice = "" }
                    }
                },
                fullWidth = true,
                enabled = choice.isNotBlank() && !writer.busy,
            )
        }
    }
    NessieSection {
        NessieListRow(
            session.proj("fieldSettings.deleteField"),
            leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger),
            destructive = true,
            onClick = { confirming = true },
        )
    }
    NessieConfirm(
        isPresented = confirming,
        title = session.proj("fieldSettings.deleteTitle", "name" to held),
        message = session.proj("fieldSettings.deleteBody"),
        confirmTitle = session.proj("fieldSettings.deleteField"),
        cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            writer.change("field", session.proj("fieldSettings.deleteError")) {
                session.exchange(path, "DELETE")
                close()
            }
        },
        onDismiss = { confirming = false },
    )
}

/** The server takes the whole list, so every choice goes back, retired ones included. */
private fun written(option: JSONObject, retiredNow: String?): JSONObject {
    val value = JSONObject().put("id", option.id).put("label", option.text("label"))
    if (option.text("tone").isNotEmpty()) value.put("tone", option.text("tone"))
    val retired = retiredNow ?: option.text("retiredAt").ifEmpty { null }
    return value.put("retiredAt", retired ?: JSONObject.NULL)
}

/** An id is what tickets hold, so it stays when the label changes and never repeats. */
private fun optionId(label: String): String {
    val slug = label.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]+"), "-").trim('-').take(40)
    return "$slug-${UUID.randomUUID().toString().take(4)}"
}
