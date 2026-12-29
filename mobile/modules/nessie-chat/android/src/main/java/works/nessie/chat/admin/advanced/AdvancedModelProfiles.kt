package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** A model named for one kind of work, as it is being edited. */
private data class AdvancedProfileDraft(
    val name: String = "", val guidance: String = "", val intendedUses: String = "", val limitations: String = "",
    val latency: String = "", val dataHandling: String = "", val provider: String = "", val model: String = "",
    val enabled: Boolean = true,
) {
    val complete get() = name.isNotBlank() && model.isNotEmpty()

    fun body(profile: JSONObject?): JSONObject {
        val body = JSONObject().put("dataHandling", dataHandling.trim()).put("enabled", enabled)
            .put("guidance", guidance.trim()).put("intendedUses", intendedUses.trim()).put("label", name.trim())
            .put("latencyExpectation", latency.trim()).put("limitations", limitations.trim())
        if (profile == null) {
            body.put("exposure", "standard").put("mode", "single").put("streamPolicy", "primary-only")
        }
        if (profile == null || !runsSeveral(profile)) {
            val saved = profile?.obj("routeGraph")?.rows("stages")?.firstOrNull()
            val stage = saved?.let { JSONObject(it.toString()) }
                ?: JSONObject().put("id", "answer").put("role", "executor")
            stage.put("model", model).put("provider", provider).put("userVisible", true)
            body.put("routeGraph", JSONObject().put("stages", JSONArray().put(stage)))
        }
        return body
    }

    companion object {
        fun of(profile: JSONObject): AdvancedProfileDraft {
            val stage = profile.obj("routeGraph").rows("stages").firstOrNull() ?: JSONObject()
            return AdvancedProfileDraft(
                profile.text("label"), profile.text("guidance"), profile.text("intendedUses"),
                profile.text("limitations"), profile.text("latencyExpectation"), profile.text("dataHandling"),
                stage.text("provider"), stage.text("model"), profile.optBoolean("enabled"),
            )
        }
    }
}

private fun runsSeveral(profile: JSONObject): Boolean =
    profile.text("mode") != "single" || profile.obj("routeGraph").rows("stages").size > 1

private class AdvancedProfilesRead(val profiles: List<JSONObject>, val models: List<JSONObject>?)

private class AdvancedProfileTarget(val profile: JSONObject?, val draft: AdvancedProfileDraft)

@Composable
internal fun AdvancedModelProfilesScreen(session: AdminSession) {
    var version by remember { mutableIntStateOf(0) }
    AdminScreen(session.page, session.adminText("aiModels.profiles.title"), onRefresh = { version++ }) {
        AdvancedRead(
            session, "profiles", session.adminText("aiModels.profiles.loadFailed"), version = version,
            load = { readProfiles(session) },
        ) { read -> ProfileList(session, read) { version++ } }
    }
}

private suspend fun readProfiles(session: AdminSession): AdvancedProfilesRead {
    val profiles = session.envelope("/api/v1/inference/routing-profiles").rows("data")
    return AdvancedProfilesRead(profiles, readProfileModels(session))
}

private suspend fun readProfileModels(session: AdminSession): List<JSONObject>? =
    try {
        session.get("/api/v1/inference/tier-plan").takeUnless { it.isNull("choices") }?.rows("choices")
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }

@Composable
private fun ProfileList(session: AdminSession, read: AdvancedProfilesRead, changed: () -> Unit) {
    var editing by remember { mutableStateOf<AdvancedProfileTarget?>(null) }
    val profiles = read.profiles
    AdvancedText(session.adminText("aiModels.profiles.intro"))
    AdvancedButton(session.adminText("aiModels.profiles.new"), variant = NessieButtonVariant.Primary) {
        editing = AdvancedProfileTarget(null, AdvancedProfileDraft())
    }
    if (profiles.size < 5) Starters(session, profiles) { editing = AdvancedProfileTarget(null, it) }
    if (profiles.isEmpty()) NessieEmptyState(session.adminText("aiModels.profiles.empty"))
    else NessieSection {
        profiles.forEach { profile ->
            key(profile.id) {
                ProfileRow(session, profile, read.models.orEmpty()) {
                    editing = AdvancedProfileTarget(profile, AdvancedProfileDraft.of(profile))
                }
            }
        }
    }
    val target = editing
    val close = {
        editing = null
        changed()
    }
    NessieSheet(
        if (target?.profile == null) session.adminText("aiModels.profiles.editor.newTitle")
        else session.adminText("aiModels.profiles.editor.editTitle"),
        target != null, close, size = NessieSheetSize.Large,
    ) {
        if (target != null) key(target) { ProfileEditor(session, target, read.models, close) }
    }
}

@Composable
private fun ProfileRow(session: AdminSession, profile: JSONObject, models: List<JSONObject>, open: () -> Unit) {
    val offered = profile.text("lifecycleStatus") == "approved" && profile.optBoolean("enabled")
    val status = when {
        profile.text("lifecycleStatus") == "deprecated" -> session.adminText("aiModels.profiles.status.retired")
        offered -> session.adminText("aiModels.profiles.status.offered")
        else -> session.adminText("aiModels.profiles.status.hidden")
    }
    NessieListRow(
        profile.text("label"), subtitle = modelName(models, AdvancedProfileDraft.of(profile)), subtitleLines = 3,
        accessory = NessieRowAccessory.Pill(status, if (offered) NessieTone.Success else NessieTone.Neutral),
        onClick = open,
    )
}

private fun modelName(models: List<JSONObject>, draft: AdvancedProfileDraft): String =
    models.firstOrNull { it.text("provider") == draft.provider && it.text("model") == draft.model }
        ?.let(AdvancedHosting::name)
        ?: listOf(draft.model, draft.provider).filter { it.isNotEmpty() }.joinToString(" · ")

@Composable
private fun Starters(session: AdminSession, profiles: List<JSONObject>, create: (AdvancedProfileDraft) -> Unit) {
    val left = listOf("discovery", "planning", "production", "visual", "review").map { starter ->
        AdvancedProfileDraft(
            session.adminText("aiModels.profiles.starters.${starter}"),
            session.adminText("aiModels.profiles.starters.${starter}Guidance"),
        )
    }.filter { starter -> profiles.none { it.text("label") == starter.name } }
    if (left.isEmpty()) return
    NessieSection(
        title = if (profiles.isEmpty()) session.adminText("aiModels.profiles.startFirst")
        else session.adminText("aiModels.profiles.startMore"),
    ) {
        left.forEach { starter ->
            key(starter.name) {
                NessieListRow(
                    starter.name, subtitle = starter.guidance, subtitleLines = 3,
                    accessory = NessieRowAccessory.Chevron, onClick = { create(starter) },
                )
            }
        }
    }
}

@Composable
private fun ProfileEditor(
    session: AdminSession, target: AdvancedProfileTarget, models: List<JSONObject>?, close: () -> Unit,
) {
    val actions = rememberAdvancedActions(session)
    val autosave = rememberAdvancedAutosave()
    var draft by remember { mutableStateOf(target.draft) }
    var stored by remember { mutableStateOf(target.draft) }
    var revision by remember { mutableIntStateOf(0) }
    val saveFailed = session.adminText("aiModels.profiles.saveFailed")

    fun change(next: AdvancedProfileDraft, now: Boolean = false) {
        if (actions.busy != null) return
        draft = next
        val profile = target.profile ?: return
        val editRevision = ++revision
        if (!next.complete) return autosave.forget()
        autosave.save(now, refused = {
            // A newer incomplete draft must not offer Retry for the old values.
            if (revision != editRevision) return@save autosave.forget()
            draft = stored
            autosave.refusal = advancedFailure(session, it, saveFailed)
        }) {
            // Retry starts from the reverted form. Reapply only this edit.
            if (revision == editRevision) draft = next
            session.patch("/api/v1/inference/routing-profiles/" + segment(profile.id), next.body(profile))
            stored = next
        }
    }

    ProfileFields(session, target, draft, models) { next, now -> change(next, now) }
    AdvancedOutcome(actions)
    if (target.profile != null) return AdvancedSaveLine(autosave)
    AdvancedButton(
        if (actions.busy == null) session.adminText("aiModels.profiles.editor.create")
        else session.adminText("aiModels.profiles.editor.creating"),
        variant = NessieButtonVariant.Primary, loading = actions.busy != null, enabled = draft.complete,
    ) {
        actions.run("create", saveFailed) {
            session.post("/api/v1/inference/routing-profiles", draft.body(null))
            close()
        }
    }
}

@Composable
private fun ProfileFields(
    session: AdminSession, target: AdvancedProfileTarget, draft: AdvancedProfileDraft, models: List<JSONObject>?,
    change: (AdvancedProfileDraft, Boolean) -> Unit,
) {
    AdvancedInput(
        session.adminText("aiModels.profiles.editor.name"), draft.name, { change(draft.copy(name = it), false) },
        required = true, error = if (target.profile != null && draft.name.isBlank()) {
            session.adminText("aiModels.profiles.editor.nameRequired")
        } else null,
    )
    ProfileModel(session, target, draft, models) { change(it, true) }
    AdvancedLongInput(
        session.adminText("aiModels.profiles.editor.when"), draft.guidance,
        { change(draft.copy(guidance = it), false) }, help = session.adminText("aiModels.profiles.editor.whenHelp"),
    )
    AdvancedInput(
        session.adminText("aiModels.profiles.editor.goodFor"), draft.intendedUses,
        { change(draft.copy(intendedUses = it), false) },
    )
    AdvancedInput(
        session.adminText("aiModels.profiles.editor.notFor"), draft.limitations,
        { change(draft.copy(limitations = it), false) },
    )
    AdvancedInput(
        session.adminText("aiModels.profiles.editor.speed"), draft.latency,
        { change(draft.copy(latency = it), false) },
        placeholder = session.adminText("aiModels.profiles.editor.speedPlaceholder"),
    )
    AdvancedInput(
        session.adminText("aiModels.profiles.editor.data"), draft.dataHandling,
        { change(draft.copy(dataHandling = it), false) },
        placeholder = session.adminText("aiModels.profiles.editor.dataPlaceholder"),
    )
    NessieSection {
        NessieSwitchRow(
            session.adminText("aiModels.profiles.editor.offer"), draft.enabled,
            { change(draft.copy(enabled = it), true) },
            detail = session.adminText("aiModels.profiles.editor.offerDetail"),
        )
    }
}

@Composable
private fun ProfileModel(
    session: AdminSession, target: AdvancedProfileTarget, draft: AdvancedProfileDraft, models: List<JSONObject>?,
    change: (AdvancedProfileDraft) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    var recoveredModels by remember { mutableStateOf<List<JSONObject>?>(null) }
    var retrying by remember { mutableStateOf(false) }
    val choices = models ?: recoveredModels
    val name = modelName(choices.orEmpty(), draft)
    if (target.profile != null && runsSeveral(target.profile)) {
        return AdvancedNotice(session.adminText("aiModels.profiles.editor.multiStage"), title = name)
    }
    if (choices == null) {
        if (retrying) {
            NessieSpinner()
            LaunchedEffect(Unit) {
                recoveredModels = readProfileModels(session)
                retrying = false
            }
        } else {
            val strings = LocalNessieStrings.current.copy(
                retry = session.adminText("aiModels.profiles.editor.reloadModels"),
            )
            CompositionLocalProvider(LocalNessieStrings provides strings) {
                NessieErrorState(
                    session.adminText("aiModels.plan.catalogueUnavailable"),
                    layout = NessieStateLayout.Inline, onRetry = { retrying = true },
                )
            }
        }
        return
    }
    NessieSection(
        title = session.adminText("aiModels.profiles.editor.model"),
        footer = session.adminText("aiModels.profiles.editor.modelHelp"),
    ) {
        NessieListRow(
            name.ifEmpty { session.adminText("aiModels.profiles.editor.chooseModel") },
            accessory = NessieRowAccessory.Chevron, onClick = { picking = true },
        )
    }
    NessieSelectSheet(
        session.adminText("aiModels.profiles.editor.chooseModel"), picking, { picking = false },
        choices.map { NessieOption(AdvancedHosting.pair(it), AdvancedHosting.name(it)) },
        session.adminText("aiModels.profiles.editor.noModelMatches"), draft.provider + "\n" + draft.model,
        { change(draft.copy(provider = it.substringBefore('\n'), model = it.substringAfter('\n'))) },
    )
}
