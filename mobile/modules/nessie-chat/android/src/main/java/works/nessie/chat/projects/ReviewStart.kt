package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** What a person chose to have reviewed. */
private class StartChoices(project: JSONObject) {
    var tracks by mutableStateOf(project.words("defaultTracks").ifEmpty { listOf("security") })
    var partial by mutableStateOf(false)
    var changedSince by mutableStateOf("main")
    var target by mutableStateOf(project.text("decepticonTarget"))
    var workspace by mutableStateOf("")
    var instruction by mutableStateOf("")
    var approveRoe by mutableStateOf("")

    val ready get() = tracks.isNotEmpty() && (!partial || changedSince.isNotBlank())

    fun body(security: Boolean): JSONObject {
        val body = JSONObject()
        if (security) body.put("tracks", JSONArray(tracks))
        if ("decepticon" in tracks) {
            val given = listOf(
                "target" to target, "workspace" to workspace, "instruction" to instruction, "approveRoe" to approveRoe,
            ).filter { it.second.isNotBlank() }
            if (given.isNotEmpty()) {
                val decepticon = JSONObject()
                given.forEach { (name, value) -> decepticon.put(name, value.trim()) }
                body.put("decepticon", decepticon)
            }
        }
        if (partial) body.put("scope", JSONObject().put("changedSince", changedSince.trim()))
        return body
    }
}

/**
 * Starting a review. A project's first one also asks where the code is, and every later one shows that
 * repository with a way to change it. Which tracks run is a choice only in a security project: an ordinary
 * one has its architecture reviewed and nothing else.
 */
@Composable
internal fun StartReviewSheet(
    session: PageSession, project: JSONObject, path: String, started: () -> Unit, close: () -> Unit,
    keepPrivate: () -> Unit,
) {
    val actions = rememberActions()
    val security = project.optBoolean("security")
    val choices = remember { StartChoices(project) }
    val repository = remember { RepositoryForm(SavedRepository.of(project), security) }
    var choosing by remember { mutableStateOf(repository.saved == null) }
    val inference = readInference(session)
    var picked by remember { mutableStateOf("") }
    val runsOn = picked.ifEmpty { inference.firstOrNull { it.available }?.id ?: "external" }
    val busy = actions.busy != null
    val ready = choices.ready && (!choosing || repository.ready)

    NessieSheet(
        session.deep(
            if (security) "review.launchTitle" else "architecture.launchTitle", "project" to project.text("name"),
        ),
        isPresented = true, onClose = { if (!busy) close() }, size = NessieSheetSize.Large,
    ) {
        val saved = repository.saved
        if (choosing || saved == null) {
            RepositoryFormFields(session, repository, !busy)
        } else {
            NessieSection(title = session.deep("repository.title")) {
                NessieListRow(
                    saved.label, subtitle = projDetails(session.deep("host.${saved.host}"), saved.branch),
                    leading = NessieRowLeading.Icon(NessieIconName.Code),
                    accessory = NessieRowAccessory.Value(session.deep("repository.change")),
                    onClick = { if (!busy) choosing = true },
                )
            }
        }
        if (security) TrackChoices(session, choices, !busy)
        // The first review reads everything: there is no earlier one that changes could be counted from.
        if (security || project.optJSONObject("review") != null) ScopeChoices(session, choices, !busy)
        InferenceChoice(session, inference, runsOn, enabled = !busy) { picked = it }
        if (!security) {
            NessiePageMargin {
                SmallPrint(session.deep("architecture.seen"))
                NessieLink(session.deep("architecture.private"), onClick = { if (!busy) keepPrivate() })
            }
        }
        NessiePageMargin { SmallPrint(session.deep("review.takes")) }
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        NessiePageMargin {
            NessieButton(
                if (security) session.projCount("deepTest.review.launchAction", choices.tracks.size)
                else session.deep("review.start"),
                onClick = {
                    actions.submitRecovering("deep-start", session.deepFailure(session.deep("review.startFailed"))) {
                        val body = choices.body(security).put("inference", runsOn)
                        if (choosing) body.put("repository", repository.body())
                        session.post("$path/reviews", body)
                        // The token is not kept a moment longer than the request needed it.
                        repository.forgetToken()
                        started()
                    }
                },
                variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = busy, enabled = ready,
            )
        }
    }
}

@Composable
private fun SmallPrint(text: String) =
    NessieText(text, role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle)

@Composable
private fun TrackChoices(session: PageSession, choices: StartChoices, enabled: Boolean) {
    NessieSection(title = session.deep("tracks.pickerTitle"), footer = session.deep("tracks.pickerHelp")) {
        REVIEW_TRACKS.forEach { track ->
            val chosen = track in choices.tracks
            NessieChoiceRow(
                session.deep("tracks.$track.label"), isSelected = chosen,
                onClick = { choices.tracks = if (chosen) choices.tracks - track else choices.tracks + track },
                detail = session.deep("tracks.$track.description"), kind = NessieChoiceKind.Multiple,
                enabled = enabled,
            )
        }
    }
    if (choices.tracks.isEmpty()) NessieNotice(session.deep("tracks.atLeastOne"), tone = NessieTone.Danger)
    if ("decepticon" !in choices.tracks) return
    NessiePageMargin {
        NessieText(session.deep("tracks.decepticon.configTitle"), role = NessieTextRole.BodyStrong)
        NessieText(
            session.deep("tracks.decepticon.configHelp"),
            role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
        )
    }
    DecepticonField(session, "target", choices.target, "https://staging.example.com", enabled) {
        choices.target = it
    }
    DecepticonField(session, "workspace", choices.workspace, "/workspaces/engagement", enabled) {
        choices.workspace = it
    }
    DecepticonField(
        session, "instruction", choices.instruction,
        session.deep("tracks.decepticon.instructionPlaceholder"), enabled,
    ) { choices.instruction = it }
    DecepticonField(session, "approveRoe", choices.approveRoe, "", enabled) { choices.approveRoe = it }
}

@Composable
private fun DecepticonField(
    session: PageSession, key: String, value: String, placeholder: String, enabled: Boolean,
    change: (String) -> Unit,
) {
    val label = session.deep("tracks.decepticon.$key")
    NessiePageMargin {
        NessieFormField(label) { NessieTextField(value, change, placeholder.ifEmpty { label }, enabled = enabled) }
    }
}

/** Whether a review reads all of the code or only what changed since a commit or branch. */
@Composable
private fun ScopeChoices(session: PageSession, choices: StartChoices, enabled: Boolean) {
    NessieSection(title = session.deep("tracks.scopeMode")) {
        NessieChoiceRow(
            session.deep("tracks.scopeFull"), isSelected = !choices.partial,
            onClick = { choices.partial = false }, enabled = enabled,
        )
        NessieChoiceRow(
            session.deep("tracks.scopePartial"), isSelected = choices.partial,
            onClick = { choices.partial = true }, enabled = enabled,
        )
    }
    if (!choices.partial) return
    val label = session.deep("tracks.changedSince")
    NessiePageMargin {
        NessieFormField(label, isRequired = true) {
            NessieTextField(choices.changedSince, { choices.changedSince = it }, label, enabled = enabled)
        }
    }
}

/**
 * Changing the repository a project has reviewed, or giving DeepTest a token that works again: a review
 * that stopped because its access was refused carries on by itself once this is saved.
 */
@Composable
internal fun RepositorySheet(
    session: PageSession, project: JSONObject, path: String, saved: () -> Unit, close: () -> Unit,
) {
    val actions = rememberActions()
    val form = remember { RepositoryForm(SavedRepository.of(project), project.optBoolean("security")) }
    val busy = actions.busy != null
    NessieSheet(
        session.deep("repository.editTitle"), isPresented = true, onClose = { if (!busy) close() },
        size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            session.deep("repository.save"), enabled = form.ready && !busy, isLoading = busy,
            onClick = {
                val failed = session.deep("repository.saveFailed")
                actions.submitRecovering("deep-repository", session.deepFailure(failed)) {
                    session.exchange("$path/repository", "PUT", form.body())
                    form.forgetToken()
                    saved()
                }
            },
        ),
    ) {
        NessiePageMargin {
            NessieText(
                session.deep("repository.editText"),
                role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
            )
        }
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        RepositoryFormFields(session, form, !busy)
    }
}
