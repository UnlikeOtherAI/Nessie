package works.nessie.chat

import android.util.Log
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private data class SecurityProjectRead(val access: JSONObject, val detail: JSONObject?)

/**
 * `/projects/security/:projectId` — a live security project. A member whose identity is not verified sees
 * that it exists and why it is closed to them, and nothing it holds.
 */
@Composable
internal fun ProjectSecurityPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val path = "$DEEP_TEST/projects/${segment(projectId)}"
    var tab by remember(projectId) {
        mutableStateOf(session.uri.getQueryParameter("tab").orEmpty().ifEmpty { "findings" })
    }
    var managing by remember { mutableStateOf(false) }

    val read = readPageWithPolicy(projectId, actions.version, true) {
        val access = session.projObj("$DEEP_TEST/access").obj("access")
        val verified = access.obj("identity").text("state") == "verified"
        SecurityProjectRead(access, if (verified) session.projObj(path) else null)
    }
    val detail = read.value?.detail
    val review = detail?.obj("project")?.optJSONObject("review")
    val active = review?.text("state") in setOf("running", "preparing")
    // A review under way is read again until it ends.
    RefreshVisiblePage(session, actions.busy != null, interval = 10_000L.takeIf { active }, refresh = actions::refresh)

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(session.deep("title"), leading = NessieBarLeading.Back { session.emit("back") })
        },
        onRefresh = { actions.refresh() },
    ) {
        val loaded = read.value
        when {
            loaded == null && read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            loaded == null -> NessieErrorState(
                session.proj("common.forms.actionFailed"), onRetry = actions::refresh,
            )
            detail == null -> SecurityGate(session, loaded.access, projectId)
            else -> {
                SecurityReview(session, detail, tab, { tab = it }) { findingId ->
                    session.open("/projects/security/${segment(projectId)}/findings/${segment(findingId)}")
                }
                actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
                if (!active) {
                    NessiePageMargin {
                        NessieButton(
                            session.deep(if (review == null) "review.start" else "review.again"),
                            onClick = {
                                actions.submit("deep-review", session.proj("common.forms.actionFailed")) {
                                    session.exchange("$path/reviews", "POST", JSONObject())
                                    actions.refresh()
                                }
                            },
                            variant = if (review == null) NessieButtonVariant.Primary
                            else NessieButtonVariant.Secondary,
                            fullWidth = true, isLoading = actions.busy == "deep-review",
                        )
                    }
                }
                NessieSection {
                    NessieListRow(
                        session.proj("boardView.members", "count" to detail.optInt("memberCount")),
                        leading = NessieRowLeading.Icon(NessieIconName.Users),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { managing = true },
                    )
                }
            }
        }
    }

    NessieSheet(
        session.deep("access.people.title"), isPresented = managing && detail != null,
        onClose = { managing = false }, size = NessieSheetSize.Large,
    ) {
        if (detail != null) SecurityMembers(session, path, detail.rows("members"), actions::refresh)
    }
}

@Composable
private fun SecurityGate(session: PageSession, access: JSONObject, projectId: String) {
    val waiting = access.rows("waiting").firstOrNull { it.id == projectId }
    val name = waiting?.text("name") ?: session.deep("title")
    val identity = access.obj("identity")
    if (identity.text("state") == "checking") {
        NessieEmptyState(
            session.deep("gate.checking.title"), message = session.deep("gate.checking.text", "project" to name),
            icon = NessieIconName.ShieldAlert,
        )
        return
    }
    val added = waiting?.let {
        session.deep("gate.added", "name" to it.text("addedBy"), "date" to session.copy.date(it.text("addedAt")))
    }
    val message = if (identity.text("state") == "refused") {
        session.deep(
            "gate.refused", "reason" to session.deep("steps.identity.refused.${identity.text("reason")}"),
        )
    } else {
        listOfNotNull(session.deep("gate.text"), added, session.deep("gate.how")).joinToString(" ")
    }
    NessieEmptyState(
        session.deep("gate.title", "project" to name), message = message, icon = NessieIconName.ShieldAlert,
    )
    NessiePageMargin {
        NessieButton(
            session.deep("title"), onClick = { session.open("/dev/deeptest") },
            variant = NessieButtonVariant.Primary, fullWidth = true,
        )
    }
}

/** Who may open the project: added by name, and removed while somebody else remains. */
@Composable
private fun SecurityMembers(
    session: PageSession, path: String, members: List<JSONObject>, changed: () -> Unit,
) {
    val actions = rememberActions()
    var chosen by remember { mutableStateOf("") }
    val people = readPage("deep-members", actions.version) { session.projRows("/api/v1/identity/users") }

    /** The server words why it refused; anything else is said in the web's words. */
    fun send(id: String, work: suspend () -> Unit) {
        actions.submitRecovering(id, { error ->
            Log.i("NessieProjects", "A security project's members were not changed", error)
            (error as? PageFailure)?.detail?.text("message")?.ifEmpty { null }
                ?: session.proj("common.forms.actionFailed")
        }) {
            work()
            changed()
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        NessiePageMargin { NessieNotice(session.deep("new.people.note")) }
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        NessieSection {
            members.forEach { member ->
                val state = member.text("state")
                NessieRowLayout(
                    leading = { NessieAvatar(member.text("name"), size = NessieAvatarSize.Sm) },
                    trailing = {
                        if (members.size > 1) {
                            NessieButton(
                                session.proj("membersDialog.remove"),
                                onClick = {
                                    send("deep-remove") {
                                        session.exchange("$path/members/${segment(member.id)}", "DELETE")
                                    }
                                },
                                size = NessieButtonSize.Compact, enabled = actions.busy == null,
                            )
                        }
                    },
                ) {
                    NessieText(member.text("name"))
                    NessiePill(session.deep("access.people.state.$state"), tone = deepPersonTone(state))
                }
            }
        }
        val available = people.value.orEmpty().filter { person -> members.none { it.id == person.id } }
        if (people.failed) {
            NessieErrorState(session.proj("common.forms.actionFailed"), onRetry = actions::refresh)
        }
        if (available.isNotEmpty()) {
            NessiePageMargin {
                NessieFormField(session.deep("new.people.people")) {
                    NessieSelect(
                        session.deep("new.people.search"), value = chosen, onChange = { chosen = it },
                        options = listOf(NessieOption("", session.deep("new.people.search"))) +
                            available.map { NessieOption(it.id, it.text("displayName")) },
                    )
                }
            }
            NessiePageMargin {
                NessieButton(
                    session.proj("membersDialog.add"),
                    onClick = {
                        send("deep-add") {
                            session.exchange("$path/members", "POST", JSONObject().put("userId", chosen))
                            chosen = ""
                        }
                    },
                    variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy == "deep-add",
                    enabled = chosen.isNotEmpty(),
                )
            }
        }
    }
}

/** `/projects/security/:projectId/findings/:findingId` — one finding, and its ticket on the board. */
@Composable
internal fun ProjectSecurityFindingPage(session: PageSession, projectId: String, findingId: String) {
    val actions = rememberActions()
    val path = "$DEEP_TEST/projects/${segment(projectId)}/findings/${segment(findingId)}"
    val read = readPageWithPolicy(projectId to findingId, actions.version, true) { session.projObj(path) }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(session.deep("title"), leading = NessieBarLeading.Back { session.emit("back") })
        },
        onRefresh = { actions.refresh() },
    ) {
        val data = read.value
        when {
            data == null && read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            data == null -> NessieErrorState(
                session.proj("common.forms.actionFailed"), onRetry = actions::refresh,
            )
            else -> {
                val finding = data.obj("finding")
                val key = finding.optJSONObject("ticket")?.text("key").orEmpty()
                SecurityFinding(session, finding, data.text("commit"))
                actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
                NessiePageMargin {
                    NessieButton(
                        if (key.isEmpty()) session.deep("finding.facts.ticket")
                        else session.deep("finding.openTicket", "key" to key),
                        onClick = {
                            actions.submit("deep-ticket", session.proj("common.forms.actionFailed")) {
                                val made = session.exchange("$path/ticket", "POST", JSONObject()).obj("data")
                                session.open(cardQuery(made.text("boardPath"), "task" to made.text("taskId")))
                            }
                        },
                        variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy != null,
                    )
                }
            }
        }
    }
}
