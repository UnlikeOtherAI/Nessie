package works.nessie.chat

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** The choices most people leave alone, folded away. */
@Composable
internal fun AdminAgentMore(
    session: AdminSession,
    isExpanded: Boolean,
    onToggle: (Boolean) -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    NessieDisclosure(session.adminText("agentSetup.advancedForm.more"), isExpanded, onToggle) {
        AdminAgentStack(Modifier.padding(vertical = NessieSpace.s8), content)
    }
}

/** What an agent is called and what is said beside its name. */
@Composable
internal fun AdminAgentIdentityFields(form: AdminAgentForm) {
    val session = form.session
    val nameless = form.agent != null && form.draft.name.isBlank()
    AdminAgentField(
        session.adminText("agentPage.config.name"), required = true,
        error = if (nameless) session.adminText("agentPage.config.nameRequired") else null,
    ) {
        NessieTextField(
            form.draft.name,
            { words -> form.save.edit(AdminAgentSetting.Name, resting = true) { it.copy(name = words) } },
            session.adminText("agentPage.config.namePlaceholder"), hasError = nameless,
        )
    }
    AdminAgentField(session.adminText("agentPage.config.role")) {
        NessieTextField(
            form.draft.role,
            { words -> form.save.edit(AdminAgentSetting.Role, resting = true) { it.copy(role = words) } },
            session.adminText("agentPage.config.rolePlaceholder"),
        )
    }
}

/** What an agent does, and how it speaks. */
@Composable
internal fun AdminAgentBehaviourFields(
    form: AdminAgentForm,
    readOnly: Boolean = false,
    /** Files with a draft somebody still has to decide about cannot be written over. */
    instructionsLocked: Boolean = false,
    styleLocked: Boolean = false,
) {
    val session = form.session
    var more by remember { mutableStateOf(false) }
    AdminAgentField(
        session.adminText("agentPage.config.instructions"),
        help = session.adminText("agentPage.config.instructionsHelp"),
    ) {
        NessieTextArea(
            form.draft.instructions,
            { words ->
                form.save.edit(AdminAgentSetting.Instructions, resting = true) { it.copy(instructions = words) }
            },
            session.adminText("agentPage.config.instructionsPlaceholder"), minLines = 5, maxLines = 16,
            enabled = !readOnly && !instructionsLocked,
        )
    }
    AdminAgentMore(session, more, { more = it }) {
        if (!readOnly && !styleLocked) StylePreset(form)
        AdminAgentField(
            session.adminText("agents.designer.speech.ariaLabel"),
            help = session.adminText("agents.designer.speech.description"),
        ) {
            NessieTextArea(
                form.draft.style,
                { words ->
                    val kept = words.take(AdminAgentStyle.LIMIT)
                    form.save.edit(AdminAgentSetting.Style, resting = true) { it.copy(style = kept) }
                },
                session.adminText("agents.designer.speech.placeholder"), enabled = !readOnly && !styleLocked,
            )
        }
    }
}

/** A ready-made way of speaking. A style of one's own has no name, so it is the choice called nothing. */
@Composable
private fun StylePreset(form: AdminAgentForm) {
    val session = form.session
    val custom = if (form.draft.style.isBlank()) session.adminText("agents.designer.speech.none")
    else session.adminText("agents.designer.speech.custom")
    AdminAgentField(session.adminText("agents.designer.speech.styleLabel")) {
        NessieSelect(
            custom, AdminAgentStyle.matching(form.draft.style)?.name.orEmpty(),
            { next ->
                val style = AdminAgentStyle.entries.firstOrNull { it.name == next }
                if (style != null) form.save.edit(AdminAgentSetting.Style) { it.copy(style = style.text) }
            },
            listOf(NessieOption("", custom)) +
                AdminAgentStyle.entries.map { NessieOption(it.name, it.title(session)) },
        )
    }
}

/** The voice an agent answers the telephone with. Every choice is saved as it is made. */
@Composable
internal fun AdminAgentPhoneVoice(session: AdminSession, agentId: String, readOnly: Boolean) {
    val actions = rememberAdminAgentActions(session)
    val path = AdminAgentPath.agent(agentId, "/telephone-voice")
    val unavailable = session.adminText("agentPage.settings.telephoneUnavailable")
    var picked by remember(agentId) { mutableStateOf<JSONObject?>(null) }
    NessieSectionHeader(session.adminText("agentPage.settings.telephoneTitle"))
    AdminAgentLoad(session, "/api/v1/agents/voice/telephone/models", failure = unavailable) { models ->
        AdminAgentLoad(session, path, failure = unavailable) { stored ->
            PhoneChoice(
                session, models.obj("data"), picked ?: stored.obj("data"), readOnly, enabled = actions.busy == null,
            ) { model, voice ->
                val before = picked
                val next = arrayOf<Pair<String, Any?>>(
                    "provider" to model.text("provider"), "model" to model.text("model"),
                    "voice" to voice.ifEmpty { null },
                )
                picked = agentBody(*next)
                actions.run("voice", session.adminText("agentPage.settings.telephoneSaveFailed")) {
                    try {
                        session.put(path, agentBody("enabled" to true, *next))
                    } catch (gone: CancellationException) {
                        throw gone
                    } catch (error: Exception) {
                        picked = before
                        throw error
                    }
                }
            }
        }
    }
    AdminAgentProblem(actions)
}

private fun phoneModel(model: JSONObject): String = model.text("provider") + "/" + model.text("model")

private fun phoneTitle(session: AdminSession, model: JSONObject): String {
    val provider = model.text("provider")
    val shown = if (provider == "openai") session.adminText("agentPage.settings.telephoneOpenAi") else provider
    return shown + " · " + model.text("model")
}

private fun phoneProvider(provider: String): String = when (provider) {
    "gemini" -> "Gemini"
    "inception" -> "Inception"
    else -> provider
}

@Composable
private fun PhoneChoice(
    session: AdminSession, answer: JSONObject, chosen: JSONObject, readOnly: Boolean, enabled: Boolean,
    put: (JSONObject, String) -> Unit,
) {
    val models = answer.rows("models")
    val current = models.firstOrNull { phoneModel(it) == phoneModel(chosen) } ?: models.firstOrNull()
    AdminAgentStack {
        if (current == null) {
            NessieEmptyState(session.adminText("agentPage.settings.telephoneNoModel"), icon = NessieIconName.Phone)
        } else {
            val voices = current.rows("voices").map { it.text("voice") }
            val voice = chosen.text("voice").takeIf { it in voices } ?: voices.firstOrNull().orEmpty()
            val title = phoneTitle(session, current)
            if (readOnly) NessieSection {
                NessieValueRow(session.adminText("agentPage.settings.telephoneModel"), title)
                NessieValueRow(session.adminText("agentPage.settings.telephoneVoice"), voice)
            } else {
                AdminAgentField(session.adminText("agentPage.settings.telephoneModel")) {
                    NessieSelect(
                        title, phoneModel(current),
                        { next ->
                            models.firstOrNull { phoneModel(it) == next }
                                ?.let { put(it, it.rows("voices").firstOrNull()?.text("voice").orEmpty()) }
                        },
                        models.map { NessieOption(phoneModel(it), phoneTitle(session, it)) }, enabled = enabled,
                    )
                }
                AdminAgentField(session.adminText("agentPage.settings.telephoneVoice")) {
                    NessieSelect(
                        voice, voice, { put(current, it) }, voices.map { NessieOption(it, it) }, enabled = enabled,
                    )
                }
            }
        }
        val others = answer.rows("unavailable").joinToString(", ") { phoneProvider(it.text("provider")) }
        if (others.isNotEmpty()) {
            AdminAgentLine(session.adminText("agentPage.settings.telephoneOtherProviders", "providers" to others))
        }
    }
}
