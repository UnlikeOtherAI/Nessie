package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** The person's own Nessie, first among their helpers. */
@Composable
internal fun FamilyNessieCard(session: PageSession) {
    val actions = rememberActions()
    val name = session.famHome("shell.helpers.nessie")
    NessieSection {
        NessieListRow(
            name, subtitle = session.famHome("helpers.nessie.job"),
            leading = NessieRowLeading.Avatar(name, familyHelperArt("nessie"), NessieIconName.Sparkles))
        NessiePageMargin {
            NessieButton(
                session.famHome("helpers.card.chat"), icon = NessieIconName.Message,
                variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy != null,
                onClick = {
                    actions.submit("chat", session.famHome("helpers.card.chatFailed", "name" to name)) {
                        session.open(FamilyPaths.conversation(session.familyAssistantChat().id))
                    }
                },
            )
        }
        actions.error?.let { FamilyRefusalLine(it) }
    }
}

/**
 * One hired helper: who it is, what it may do, the reader's own switch for its emails, Chat and,
 * for a parent, rename and remove.
 */
@Composable
internal fun FamilyHelperCard(
    session: PageSession, helper: FamilyHelper, parent: Boolean, changed: () -> Unit,
) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    var renaming by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    var renameError by remember { mutableStateOf<String?>(null) }
    var removing by remember { mutableStateOf(false) }
    val shown = helper.name
    val path = "/api/v1/agents/${segment(helper.id)}"

    fun rename() {
        val next = name.trim()
        if (next.isEmpty() || saving) return
        if (next == shown) {
            renaming = false
            return
        }
        saving = true
        renameError = null
        scope.launch {
            if (familyTry { session.exchange(path, "PUT", JSONObject().put("name", next)) }) {
                renaming = false
                changed()
            } else {
                renameError = session.famHome("helpers.rename.failed")
            }
            saving = false
        }
    }

    NessieSection {
        NessieListRow(
            shown, subtitle = helper.job(session),
            leading = NessieRowLeading.Avatar(shown, familyHelperArt(helper.recruitKey), NessieIconName.Bot))
        if (helper.recruitKey != null) FamilyHelperAccess(session, helper.id, shown)
        FamilyHelperEmails(session, helper.id, shown)
        NessiePageMargin {
            NessieButton(
                session.famHome("helpers.card.chat"), icon = NessieIconName.Message,
                variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy == "chat",
                onClick = {
                    actions.submit("chat", session.famHome("helpers.card.chatFailed", "name" to shown)) {
                        val channel = session.post(
                            "/api/v1/messaging/channels/conversations",
                            JSONObject().put("agentIds", JSONArray().put(helper.id)).put("userIds", JSONArray()))
                        session.open(FamilyPaths.conversation(channel.id))
                    }
                },
            )
        }
        if (parent) {
            NessiePageMargin {
                NessieLink(session.famHome("helpers.card.rename"), {
                    name = shown
                    renameError = null
                    renaming = true
                })
            }
            NessiePageMargin {
                NessieLink(session.famHome("helpers.card.remove"), { removing = true }, destructive = true)
            }
        }
        actions.error?.let { FamilyRefusalLine(it) }
    }

    NessieSheet(
        session.famHome("helpers.rename.title", "name" to shown),
        isPresented = renaming,
        onClose = { if (!saving) renaming = false },
        confirm = NessieSheetAction(
            session.famHome(if (saving) "helpers.rename.saving" else "helpers.rename.save"),
            enabled = !saving && name.isNotBlank(), isLoading = saving,
        ) { rename() },
    ) {
        NessiePageMargin {
            NessieFormField(session.famHome("helpers.rename.label"), error = renameError) {
                NessieTextField(
                    name, { name = it }, session.famHome("helpers.rename.label"), maxLength = 80,
                    onSubmit = ::rename)
            }
        }
    }
    NessieConfirm(
        isPresented = removing,
        title = session.famHome("helpers.remove.title", "name" to shown),
        confirmTitle = session.famHome("helpers.remove.confirm"),
        cancelTitle = session.famHome("helpers.remove.cancel"),
        onConfirm = {
            removing = false
            actions.submit("remove", session.famHome("helpers.remove.failed", "name" to shown)) {
                session.exchange("$path?deleteDocuments=true", "DELETE")
                changed()
            }
        },
        onDismiss = { removing = false },
        message = session.famHome("helpers.remove.body", "name" to shown),
    )
}

/** What a helper may do, in the family's words. */
internal fun PageSession.familyHelperAccessLabel(access: String): String = when (access) {
    "lists" -> famHome("helpers.access.lists")
    "calendar_read" -> famHome("helpers.access.calendarRead")
    "calendar_write" -> famHome("helpers.access.calendarWrite")
    "browser" -> famHome("helpers.access.browser")
    "email_read" -> famHome("helpers.access.emailRead")
    "email_subscribers" -> famHome("helpers.access.emailSubscribers")
    else -> access
}

/**
 * The access its job needs, read from its setup list. Whoever may grant one has its switch, which
 * saves when pressed; anyone else sees whether it is allowed.
 */
@Composable
internal fun FamilyHelperAccess(session: PageSession, agentId: String, name: String) {
    val scope = rememberCoroutineScope()
    val path = "/api/v1/agents/recruits/agents/${segment(agentId)}"
    var saved by remember(agentId) { mutableStateOf<List<JSONObject>?>(null) }
    var saving by remember(agentId) { mutableStateOf<String?>(null) }
    var writeFailed by remember(agentId) { mutableStateOf(false) }
    val read = readPage("${session.route.owner}:access:$agentId", 0) { session.projObj("$path/setup") }
    val rows = saved ?: read.value?.rows("items")?.filter { it.text("kind") == "access" }.orEmpty()
    if (read.value == null) {
        if (read.failed) {
            NessiePageMargin {
                NessieNotice(session.famHome("helpers.access.error"), tone = NessieTone.Warning)
            }
        }
        return
    }
    if (rows.isEmpty()) return

    NessiePageMargin {
        NessieText(
            session.famHome("helpers.access.cardHeading", "name" to name), role = NessieTextRole.LabelStrong,
            color = NessieColorRole.InkMuted)
    }
    rows.forEach { row ->
        val access = row.text("access")
        val label = session.familyHelperAccessLabel(access)
        val done = row.optBoolean("done")
        val canAct = row.optBoolean("canAct")
        val state = session.famHome(
            when {
                done -> "helpers.access.allowed"
                canAct -> "helpers.access.notAllowed"
                else -> "helpers.access.askParent"
            })
        key(access) {
            if (canAct) {
                NessieSwitchRow(
                    label, done, { enabled ->
                        if (saving == null) {
                            saving = access
                            writeFailed = false
                            scope.launch {
                                val setup = familyOptional {
                                    session.exchange(
                                        "$path/access/${segment(access)}", "PUT",
                                        JSONObject().put("enabled", enabled)).obj("data")
                                }
                                if (setup == null) writeFailed = true
                                else saved = setup.rows("items").filter { it.text("kind") == "access" }
                                saving = null
                            }
                        }
                    }, detail = state, isBusy = saving == access,
                )
            } else {
                NessieListRow(label, subtitle = state, titleLines = 3)
            }
        }
    }
    if (writeFailed) FamilyRefusalLine(session.famHome("helpers.access.failed"))
}

/**
 * The reader's own switch for a helper's emails. Nothing shows for a helper that cannot send them,
 * unless the reader still has it on and so can switch it off.
 */
@Composable
private fun FamilyHelperEmails(session: PageSession, agentId: String, name: String) {
    val scope = rememberCoroutineScope()
    val path = "/api/v1/comms/agents/${segment(agentId)}/email-subscription"
    var saved by remember(agentId) { mutableStateOf<JSONObject?>(null) }
    var saving by remember(agentId) { mutableStateOf(false) }
    var failed by remember(agentId) { mutableStateOf(false) }
    // A helper whose state cannot be read shows no switch.
    val read = readPage("${session.route.owner}:emails:$agentId", 0) {
        familyOptional { session.projObj(path) }
    }
    val state = saved ?: read.value ?: return
    val on = state.optBoolean("subscribed")
    if (state.text("unavailable").isNotEmpty() && !on) return

    NessieSwitchRow(
        session.famHome("helpers.emails.label", "name" to name), on, { value ->
            if (!saving) {
                saving = true
                failed = false
                scope.launch {
                    val next = familyOptional {
                        session.exchange(path, "PUT", JSONObject().put("subscribed", value)).obj("data")
                    }
                    if (next == null) failed = true else saved = next
                    saving = false
                }
            }
        },
        detail = if (on) session.famHome("helpers.emails.on")
            else session.famHome("helpers.emails.off", "name" to name),
        isBusy = saving,
    )
    if (failed) FamilyRefusalLine(session.famHome("helpers.emails.failed"))
}
