package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private val agentTemplateSetupSteps =
    listOf("project_channel", "clients_role", "research", "client_records_connected", "client_records")

/** What is edited on the Listing and After they add it tabs, taken from the working copy when the tab opens. */
private data class AgentTemplateOfferDraft(
    val teamInterface: String,
    val offeredTo: String,
    val summary: String,
    val purpose: String,
    val minimumAge: String,
    val setup: Set<String>,
    val install: String,
    val afterImport: String,
) {
    fun notes(draft: JSONObject): JSONObject {
        val next = JSONObject(draft.toString())
        // An emptied note is an absent one: a package with neither opens no first conversation.
        for ((name, value) in listOf("install" to install, "afterImport" to afterImport)) {
            if (value.isBlank()) next.remove(name) else next.put(name, value.trim())
        }
        return next
    }

    fun listing(draft: JSONObject): JSONObject {
        val store = draft.text("placement") == "store"
        val next = JSONObject(draft.toString())
        next.put("interface", teamInterface).put("offeredTo", offeredTo).put("summary", summary.trim())
        if (store) next.put("minimumAge", minimumAge.trim().toIntOrNull() ?: JSONObject.NULL)
        next.remove("purpose")
        next.remove("setupSteps")
        if (store) {
            val chosen = agentTemplateSetupSteps.filter { it in setup }
            if (chosen.isNotEmpty()) next.put("setupSteps", JSONArray(chosen))
        } else {
            next.put("purpose", purpose.trim())
        }
        return next
    }

    companion object {
        fun of(draft: JSONObject) = AgentTemplateOfferDraft(
            draft.text("interface"), draft.text("offeredTo"), draft.text("summary"), draft.text("purpose"),
            if (draft.isNull("minimumAge")) "" else draft.optInt("minimumAge").toString(),
            draft.strings("setupSteps").toSet(), draft.text("install"), draft.text("afterImport"),
        )
    }
}

/** The Listing and After they add it tabs. */
@Composable
internal fun AgentTemplateOfferForm(
    session: AdminSession, detail: JSONObject, tab: String, saved: Boolean, onSaved: (JSONObject) -> Unit,
) {
    val draft = detail.obj("draft")
    val store = draft.text("placement") == "store"
    var form by remember { mutableStateOf(AgentTemplateOfferDraft.of(draft)) }
    var errors by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    fun invalid(): Map<String, String> {
        if (tab != "listing") return emptyMap()
        val found = mutableMapOf<String, String>()
        val required = session.adminText("agentStore.templates.required")
        if (form.summary.isBlank()) found["summary"] = required
        if (!store && form.purpose.isBlank()) found["purpose"] = required
        val age = form.minimumAge.trim()
        if (store && age.isNotEmpty() && (age.toIntOrNull() ?: 0) !in 1..120) {
            found["minimumAge"] = session.adminText("agentStore.templates.listing.ageInvalid")
        }
        return found
    }

    val unchangedNotes = tab == "after" && form.install.trim() == draft.text("install") &&
        form.afterImport.trim() == draft.text("afterImport")

    fun submit() {
        problem = null
        errors = invalid()
        if (errors.isNotEmpty() || busy || unchangedNotes) return
        busy = true
        val next = if (tab == "after") form.notes(draft) else form.listing(draft)
        scope.launch {
            try {
                onSaved(
                    session.put(
                        "$AGENT_TEMPLATES_API/" + segment(detail.text("key")),
                        JSONObject().put("package", next).put("revision", detail.optInt("revision")),
                    ),
                )
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                problem = agentTemplateProblems(refused, session.adminText("agentStore.templates.saveFailed"))
            } finally {
                busy = false
            }
        }
    }

    @Composable
    fun note(id: String, value: String, change: (String) -> Unit) {
        val label = session.adminText("agentStore.templates.notes." + id)
        NessieFormField(label, help = session.adminText("agentStore.templates.notes." + id + "Help")) {
            NessieTextArea(value, change, label, minLines = 4, maxLines = 14, enabled = !busy)
        }
    }

    if (tab == "after") {
        StoreNote(session.adminText("agentStore.templates.notes.description"))
        StoreBlock {
            note("install", form.install) { form = form.copy(install = it) }
            note("afterImport", form.afterImport) { form = form.copy(afterImport = it) }
        }
    } else {
        StoreNote(session.adminText("agentStore.templates.listing.description." + draft.text("placement")))
        StoreBlock {
            val summary = session.adminText("agentStore.templates.listing.summary")
            NessieFormField(
                summary, isRequired = true, help = session.adminText("agentStore.templates.listing.summaryHelp"),
                error = errors["summary"],
            ) {
                NessieTextArea(
                    form.summary, { form = form.copy(summary = it) }, summary, minLines = 2, maxLines = 6,
                    hasError = errors["summary"] != null,
                )
            }
            if (store) {
                AgentTemplateStoreFields(session, form, errors["minimumAge"]) { form = it }
            } else {
                val purpose = session.adminText("agentStore.templates.listing.purpose")
                NessieFormField(
                    purpose, isRequired = true,
                    help = session.adminText("agentStore.templates.listing.purposeHelp"),
                    error = errors["purpose"],
                ) {
                    NessieTextArea(
                        form.purpose, { form = form.copy(purpose = it) }, purpose, minLines = 3, maxLines = 10,
                        hasError = errors["purpose"] != null,
                    )
                }
            }
        }
        if (store) {
            NessieSection(
                title = session.adminText("agentStore.templates.listing.setup"),
                footer = session.adminText("agentStore.templates.listing.setupHelp"),
            ) {
                for (step in agentTemplateSetupSteps) key(step) {
                    NessieSwitchRow(
                        session.adminText("agentStore.templates.listing.steps." + step), step in form.setup,
                        { on -> form = form.copy(setup = if (on) form.setup + step else form.setup - step) },
                    )
                }
            }
        }
    }
    StoreBlock {
        if (saved && !busy && problem == null && form == AgentTemplateOfferDraft.of(draft)) {
            NessieNotice(session.adminText("agentStore.templates.saved"), tone = NessieTone.Success)
        }
        problem?.let { NessieNotice(it, tone = NessieTone.Danger) }
        val label = if (busy) session.adminText("agentStore.templates.saving")
        else session.adminText("agentStore.templates.save")
        NessieButton(
            label, { submit() }, variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = busy,
            enabled = !busy && !unchangedNotes,
        )
    }
}

@Composable
private fun AgentTemplateStoreFields(
    session: AdminSession, form: AgentTemplateOfferDraft, ageError: String?,
    change: (AgentTemplateOfferDraft) -> Unit,
) {
    val teamInterface = session.adminText("agentStore.templates.listing.interface")
    NessieFormField(teamInterface) {
        NessieSelect(
            teamInterface, form.teamInterface, { change(form.copy(teamInterface = it)) },
            listOf(
                NessieOption("work", session.adminText("agentStore.templates.listing.interfaceWork")),
                NessieOption("family", session.adminText("agentStore.templates.listing.interfaceFamily")),
            ),
        )
    }
    val offeredTo = session.adminText("agentStore.templates.listing.offeredTo")
    NessieFormField(offeredTo, help = session.adminText("agentStore.templates.listing.offeredToHelp")) {
        NessieSelect(
            offeredTo, form.offeredTo, { change(form.copy(offeredTo = it)) },
            listOf("everyone", "adults", "supervised").map {
                NessieOption(it, session.adminText("agentStore.templates.listing.offered." + it))
            },
        )
    }
    val age = session.adminText("agentStore.templates.listing.minimumAge")
    NessieFormField(
        age, help = session.adminText("agentStore.templates.listing.minimumAgeHelp"), error = ageError,
    ) {
        NessieTextField(
            form.minimumAge, { change(form.copy(minimumAge = it)) }, age, hasError = ageError != null,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        )
    }
}
