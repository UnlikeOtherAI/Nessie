package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** Saves the newest words after a short rest, one write at a time. */
private class AdminAgentWordSave(private val session: AdminSession) {
    enum class State { Idle, Saving, Saved, Failed }

    var state by mutableStateOf(State.Idle)
        private set
    var problem by mutableStateOf("")
        private set

    /** Outlives the reader, so closing it still sends what was typed last. */
    private val scope = MainScope()
    private var waiting: (suspend () -> Unit)? = null
    private var rest: Job? = null
    private var writing: Job? = null

    fun soon(work: suspend () -> Unit) {
        waiting = work
        rest?.cancel()
        rest = scope.launch {
            delay(REST)
            // A write under way must not stop when the next key is pressed.
            scope.launch { settle() }
        }
    }

    /** Writes what is waiting, and says whether everything is kept. */
    suspend fun settle(): Boolean {
        while (true) (writing ?: break).join()
        val work = waiting ?: return state != State.Failed
        waiting = null
        state = State.Saving
        val job = scope.launch { write(work) }
        writing = job
        job.join()
        return state != State.Failed
    }

    private suspend fun write(work: suspend () -> Unit) {
        try {
            work()
            state = State.Saved
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            problem = session.errorMessage(error, session.adminText("common.autosave.failed"))
            state = State.Failed
            // Newer words replace the ones that were refused.
            if (waiting == null) waiting = work
        } finally {
            writing = null
        }
    }

    fun retry() {
        scope.launch { settle() }
    }

    fun leave(saved: () -> Unit) {
        scope.launch { if (settle() && state == State.Saved) saved() }
    }

    private companion object {
        const val REST = 800L
    }
}

@Composable
private fun WordSaveStatus(session: AdminSession, save: AdminAgentWordSave) {
    when (save.state) {
        AdminAgentWordSave.State.Idle -> AdminAgentLine(session.adminText("common.autosave.automatic"))
        AdminAgentWordSave.State.Saving -> AdminAgentLine(session.adminText("common.autosave.saving"))
        AdminAgentWordSave.State.Saved -> AdminAgentLine(session.adminText("common.autosave.saved"))
        AdminAgentWordSave.State.Failed -> AdminAgentNote(save.problem, tone = NessieTone.Danger) {
            NessieButton(
                session.adminText("common.autosave.retry"), { save.retry() }, size = NessieButtonSize.Compact,
            )
        }
    }
}

/** One part of a version, where it is read and written, and what may be done with it. */
private class AdminAgentPart(
    val session: AdminSession, val path: String, val version: JSONObject, val item: JSONObject,
    val actions: AdminAgentActions, val changed: () -> Unit,
) {
    val itemPath: String = path + "/items/" + segment(item.id)
    val editable: Boolean = AdminAgentPublishItem.editable(version)
    val isListing: Boolean = item.text("kind") == "listing"
    val included: Boolean = item.optBoolean("included")
    val canExclude: Boolean = item.optBoolean("canExclude")

    fun patch(name: String, value: Boolean) = act("patch") { session.patch(itemPath, agentBody(name to value)) }

    fun decide(finding: String, keep: Boolean) = act("decide") {
        session.put(path + "/findings/" + segment(finding) + "/decision", agentBody("keep" to keep))
    }

    private fun act(id: String, work: suspend () -> Unit) {
        val fallback = session.adminText("agentStore.publish.saveError")
        actions.run(id, fallback) {
            adminAgentStore(session, fallback, work)
            changed()
        }
    }
}

private enum class AdminAgentPartMode { Reading, Writing, Listing }

/** The text as it will be published, what the check found in it, and how to change it. */
@Composable
internal fun AdminAgentPublishReader(
    session: AdminSession,
    /** Where the version is read and written. */
    path: String,
    version: JSONObject, item: JSONObject, changed: () -> Unit,
) {
    val actions = rememberAdminAgentActions(session)
    val save = remember(session) { AdminAgentWordSave(session) }
    val tell by rememberUpdatedState(changed)
    val part = AdminAgentPart(session, path, version, item, actions) { tell() }
    val scope = rememberCoroutineScope()
    var detail by remember { mutableStateOf<JSONObject?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var mode by remember { mutableStateOf(AdminAgentPartMode.Reading) }
    var draft by remember { mutableStateOf("") }
    var listing by remember { mutableStateOf(AdminAgentListing.of(version.obj("listing"))) }
    LaunchedEffect(part.itemPath, attempt, AdminAgentPublishItem.revision(item)) {
        problem = null
        try {
            detail = session.get(part.itemPath)
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            detail = null
            problem = AdminAgentStoreWords.refusal(
                session, error, session.adminText("agentStore.publish.itemLoadError"),
            )
        }
    }
    DisposableEffect(save) { onDispose { save.leave { tell() } } }

    val refused = session.adminText("agentStore.publish.saveError")
    val keep: (String, JSONObject) -> Unit = { address, body ->
        save.soon { adminAgentStore(session, refused) { session.patch(address, body) } }
    }
    val finish: () -> Unit = {
        scope.launch {
            if (save.settle()) {
                mode = AdminAgentPartMode.Reading
                attempt++
                tell()
            }
        }
    }
    AdminAgentStack {
        when (if (part.editable) mode else AdminAgentPartMode.Reading) {
            AdminAgentPartMode.Reading -> Reading(part, detail, problem, retry = { attempt++ }) {
                detail?.let {
                    listing = AdminAgentListing.of(version.obj("listing"))
                    draft = it.text("preparedText")
                    mode = if (part.isListing) AdminAgentPartMode.Listing else AdminAgentPartMode.Writing
                }
            }
            AdminAgentPartMode.Writing -> {
                AdminAgentField(session.adminText("agentStore.publish.editLabel")) {
                    NessieTextArea(
                        draft,
                        {
                            val next = it.take(MOST_TEXT)
                            if (next != draft) {
                                draft = next
                                keep(part.itemPath, agentBody("preparedText" to next))
                            }
                        },
                        placeholder = "", minLines = 12, maxLines = 24,
                    )
                }
                WordSaveStatus(session, save)
                Finish(session, save, enabled = true, finish)
            }
            AdminAgentPartMode.Listing -> {
                val number = version.agentWhole("number")
                val problems = listing.problems(number)
                AdminAgentListingFields(session, listing, number, problems) { next ->
                    if (next != listing) {
                        listing = next
                        if (next.problems(number).isEmpty()) keep(path, agentBody("listing" to next.body(number)))
                    }
                }
                WordSaveStatus(session, save)
                Finish(session, save, enabled = problems.isEmpty(), finish)
            }
        }
    }
}

@Composable
private fun Finish(session: AdminSession, save: AdminAgentWordSave, enabled: Boolean, finish: () -> Unit) {
    AdminAgentButton(
        session.adminText("agentStore.publish.doneEditing"), variant = NessieButtonVariant.Primary,
        busy = save.state == AdminAgentWordSave.State.Saving, enabled = enabled, onClick = finish,
    )
}

@Composable
private fun Reading(
    part: AdminAgentPart, detail: JSONObject?, problem: String?, retry: () -> Unit, write: () -> Unit,
) {
    val session = part.session
    AdminAgentProblem(part.actions)
    if (!part.included) {
        AdminAgentNote(session.adminText("agentStore.publish.excludedLine"))
    } else if (part.item.text("state") == "unprepared") {
        AdminAgentNote(session.adminText("agentStore.publish.unpreparedLine"), tone = NessieTone.Danger)
    }
    when {
        detail != null -> {
            if (part.included) Findings(part, detail, write)
            val removed = AdminAgentPublishItem.removed(part.item)
            val edited = part.item.optBoolean("edited")
            if (removed > 0 || edited) {
                AdminAgentLine(
                    agentJoined(
                        if (removed > 0) session.agentWords.adminCount("agentStore.publish.removedLine", removed)
                        else null,
                        if (edited) session.adminText("agentStore.publish.editedLine") else null, separator = " ",
                    ),
                )
            }
            PreparedText(part, detail)
        }
        problem != null -> NessieErrorState(problem, layout = NessieStateLayout.Inline, onRetry = retry)
        else -> NessieSkeleton(count = 4)
    }
    if (part.editable) PartChanges(part, detail, write)
}

@Composable
private fun Findings(part: AdminAgentPart, detail: JSONObject, write: () -> Unit) {
    val findings = AdminAgentPublishItem.findings(detail)
    if (findings.isEmpty() && part.item.text("state") == "checked") {
        AdminAgentNote(part.session.adminText("agentStore.publish.noFindings"), tone = NessieTone.Success)
    }
    for (finding in findings) key(finding.id) { Finding(part, finding, detail.text("preparedText"), write) }
}

@Composable
private fun PreparedText(part: AdminAgentPart, detail: JSONObject) {
    val session = part.session
    val prepared = detail.text("preparedText")
    val compares = detail.agentHolds("sourceText") && !part.isListing
    var changes by remember { mutableStateOf(session.query["show"] == "changes") }
    if (compares) NessiePageMargin {
        NessieSegmentedControl(
            session.adminText("agentStore.publish.showLabel"), changes, { changes = it },
            options = listOf(
                NessieOption(false, session.adminText("agentStore.publish.showPrepared")),
                NessieOption(true, session.adminText("agentStore.publish.showChanges")),
            ),
        )
    }
    if (compares && changes) {
        val source = detail.text("sourceText")
        val lines = remember(source, prepared) { AdminAgentPublishItem.changes(source, prepared) }
        AdminAgentLine(session.adminText("agentStore.publish.onlyYou"))
        if (lines.any { it.text("kind") != "same" }) NessiePageMargin { AdminTextDiff(session.page, lines) }
        else AdminAgentNote(session.adminText("agentStore.publish.noChanges"))
    } else {
        NessiePageMargin { NessieCodeBlock(prepared) }
    }
}

@Composable
private fun PartChanges(part: AdminAgentPart, detail: JSONObject?, write: () -> Unit) {
    val session = part.session
    val idle = part.actions.busy == null
    var restarting by remember { mutableStateOf(false) }
    if (part.included) AdminAgentButton(
        if (part.isListing) session.adminText("agentStore.publish.editListing")
        else session.adminText("agentStore.publish.edit"),
        icon = NessieIconName.Pencil, variant = NessieButtonVariant.Primary, enabled = idle && detail != null,
        onClick = write,
    )
    if (part.canExclude) AdminAgentButton(
        if (part.included) session.adminText("agentStore.publish.leaveOut")
        else session.adminText("agentStore.publish.putBack"),
        busy = part.actions.busy == "patch", enabled = idle,
    ) { part.patch("included", !part.included) }
    if (detail?.agentHolds("sourceText") == true && !part.isListing && part.included) AdminAgentButton(
        session.adminText("agentStore.publish.startAgain"), icon = NessieIconName.Undo, enabled = idle,
    ) { restarting = true }
    NessieConfirm(
        restarting, title = session.adminText("agentStore.publish.startAgainTitle"),
        confirmTitle = session.adminText("agentStore.publish.startAgain"),
        cancelTitle = session.adminText("common.cancel"), onConfirm = { part.patch("restart", true) },
        onDismiss = { restarting = false }, message = session.adminText("agentStore.publish.startAgainBody"),
    )
}

/** Something the check stopped at, where it is, and what the publisher may do about it. */
@Composable
private fun Finding(part: AdminAgentPart, finding: JSONObject, text: String, write: () -> Unit) {
    val session = part.session
    val requirement = finding.text("requirement")
    val kept = finding.agentHolds("decision")
    val idle = part.actions.busy == null
    var passage by remember { mutableStateOf(false) }
    var reason by remember { mutableStateOf(false) }
    // Something is only kept once the words it is about were looked at.
    var seen by remember { mutableStateOf(false) }
    val fixes = part.editable && requirement == "fix"
    val decides = part.editable && (kept || requirement == "decide")
    AdminAgentNote(
        AdminAgentStoreWords.finding(session, finding), title = findingFacts(session, finding),
        tone = when {
            requirement == "fix" -> NessieTone.Danger
            requirement == "decide" && !kept -> NessieTone.Warning
            else -> NessieTone.Info
        },
    ) {
        if (fixes) {
            NessieButton(
                session.adminText("agentStore.publish.editText"), write, size = NessieButtonSize.Compact,
                enabled = idle,
            )
            if (part.canExclude) NessieButton(
                session.adminText("agentStore.publish.leaveItemOut"), { part.patch("included", false) },
                size = NessieButtonSize.Compact, enabled = idle,
            )
        }
        if (decides) NessieButton(
            if (kept) session.adminText("agentStore.publish.undo") else session.adminText("agentStore.publish.keep"),
            { part.decide(finding.id, !kept) },
            variant = if (kept) NessieButtonVariant.Secondary else NessieButtonVariant.Primary,
            size = NessieButtonSize.Compact, enabled = idle && (kept || seen),
        )
    }
    if (part.editable && requirement == "decide" && !kept && !seen) {
        AdminAgentLine(session.adminText("agentStore.publish.keepHelp"), role = NessieTextRole.Caption)
    }
    NessieDisclosure(
        if (passage) session.adminText("agentStore.publish.hidePassage")
        else session.adminText("agentStore.publish.showPassage"),
        passage,
        {
            passage = it
            if (it) seen = true
        },
    ) { NessiePageMargin { NessieCodeBlock(AdminAgentPublishItem.passage(text, finding)) } }
    val rationale = finding.text("rationale")
    if (rationale.isNotEmpty()) {
        NessieDisclosure(session.adminText("agentStore.publish.whyFlagged"), reason, { reason = it }) {
            AdminAgentLine(rationale)
        }
    }
}

private fun findingFacts(session: AdminSession, finding: JSONObject): String {
    val decision = finding.optJSONObject("decision")
    val date = session.agentWords.day(decision?.text("keptAt").orEmpty())
    return agentJoined(
        when (finding.text("requirement")) {
            "fix" -> session.adminText("agentStore.publish.requirementFix")
            "decide" -> session.adminText("agentStore.publish.requirementDecide")
            else -> session.adminText("agentStore.publish.requirementNote")
        },
        session.adminText(
            "agentStore.publish.line", "line" to session.agentWords.number(finding.agentWhole("line")),
        ),
        when {
            decision == null -> null
            decision.optBoolean("byViewer") -> session.adminText("agentStore.publish.keptByYou", "date" to date)
            else -> session.adminText("agentStore.publish.keptBySomeone", "date" to date)
        },
    )
}

private const val MOST_TEXT = 64 * 1024
