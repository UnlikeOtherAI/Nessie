package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Where an email watch set up from a conversation would report. */
internal data class EmailSetupPlace(
    val agent: String,
    val channel: String,
    val thread: String,
    /** The room is an agent's conversation with one person, so a new watch gets a conversation of its own. */
    val ownConversation: Boolean,
    /** Set up inside one of those conversations, the watch may post there instead. */
    val hereOffered: Boolean,
)

private fun JSONObject.referenceKey() = text("kind") + ":" + text("id")

/** The server writes an account's label as `<label> · <address>`, or the bare address. */
private fun accountAddress(label: String) = label.substringAfterLast(" · ")

/** The id the account routes take: `mailbox:<id>` or `comms:<id>`. */
private fun accountRoute(reference: JSONObject) =
    (if (reference.text("kind") == "provider") "comms:" else "mailbox:") + reference.text("id")

private val setupRefusals = mapOf(
    "EMAIL_TRIGGER_INBOX_OVERRIDE" to "New email in this mailbox’s Inbox already goes somewhere else.",
    "EMAIL_TRIGGER_READER_CONFLICT" to "New email in this mailbox’s Inbox already goes somewhere else.",
    "EMAIL_TRIGGER_DESTINATION_UNAVAILABLE" to
        "Choose a readable channel in this team where the agent is already present.",
    "EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED" to
        "The person who set up this email trigger needs to join this channel. Open the channel, then try again.",
    "EMAIL_TRIGGER_DESTINATION_CONFLICT" to
        "This watch already exists and posts somewhere else. " +
            "To change where it posts, ask the agent to move its updates.",
    "EMAIL_TRIGGER_CORRESPONDENT_REQUIRED" to "Choose the address that gets replies.",
    "EMAIL_TRIGGER_AUTOMATIC_UNAVAILABLE" to "Automatic replies are not available for this provider.",
    "EMAIL_TRIGGER_UNAVAILABLE" to "Mailbox no longer available",
    "EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE" to "The current email source could not be checked.",
    "EMAIL_TRIGGER_READER_ACCESS_REQUIRED" to
        "This agent needs mailbox read access and enabled mail tools before it can review arrivals.",
)

private const val saveFailure = "Unable to save trigger."
private const val permissionFailure = "Permission could not be checked or saved. Try again."

private fun PageCopy.refusal(error: Exception, fallback: String): String {
    val detail = (error as? PageFailure)?.detail ?: return invoke(fallback)
    return setupRefusals[detail.text("code")]?.let { invoke(it) }
        ?: detail.text("message").ifEmpty { invoke(fallback) }
}

/** The draft of one opening of the sheet. */
private class EmailDraft {
    var name by mutableStateOf("")
    var instructions by mutableStateOf("")
    var account by mutableStateOf<String?>(null)
    var behaviour by mutableStateOf("review")
    var sender by mutableStateOf<String?>(null)
    var duration by mutableStateOf("30d")
    var postHere by mutableStateOf(false)
    var saving by mutableStateOf(false)
    var problem by mutableStateOf<String?>(null)
}

/**
 * The sheet behind “Set up email triggers”, for the Personal Assistant: which mailbox, what happens when
 * email arrives, and, for a reply, who it goes to. It writes through the web editor's own calls.
 */
@Composable
internal fun ConversationEmailSetup(
    session: PageSession, place: EmailSetupPlace, agentName: String, close: () -> Unit, saved: () -> Unit,
) {
    val t = session.copy
    val scope = rememberCoroutineScope()
    val actions = rememberActions()
    val draft = remember(place) { EmailDraft() }
    val path = "/api/v1/workflows/agents/${segment(place.agent)}"
    val options = readPage(path, actions.version) { session.get("$path/email-trigger-options") }
    // The Personal Assistant watches its owner's own mailboxes only.
    val accounts = options.value?.rows("accounts").orEmpty().filter { it.optBoolean("personal") }
    val correspondents = options.value?.rows("correspondents").orEmpty()
    val choice = accounts.firstOrNull { it.obj("account").referenceKey() == draft.account }
    val correspondent = correspondents.firstOrNull { it.obj("account").referenceKey() == draft.sender }
    val replies = draft.behaviour != "review"
    val automatic = draft.behaviour == "automatic"
    val automaticOffered = choice?.optBoolean("automaticReplyEligible") == true
    val readBlocked = choice != null && !choice.optBoolean("readerEligible")

    fun missing(): String? = when {
        choice == null -> t("Choose a mailbox")
        readBlocked -> t("This agent needs mailbox read access and enabled mail tools before it can review arrivals.")
        draft.name.isBlank() -> t("Trigger name is required.")
        replies && correspondent == null -> t("Choose the address that gets replies.")
        else -> null
    }

    /** The owner's Save is the approval of what the form showed: the waiting request, then its approval. */
    suspend fun allowReplies(trigger: String, sender: JSONObject): Boolean {
        val consent = "/api/v1/workflows/triggers/${segment(trigger)}/email-replies"
        try {
            val reference = cardJson("kind" to sender.text("kind"), "id" to sender.text("id"))
            val view = session.post("$consent/request", cardJson("senderAccount" to reference))
            val pending = view.rows("requests").firstOrNull {
                val asked = it.obj("scope")
                it.text("state") == "pending" && asked.text("projectId").isEmpty() &&
                    asked.obj("senderAccount").referenceKey() == sender.referenceKey()
            }
            if (pending == null) {
                draft.problem = t(permissionFailure)
                return false
            }
            session.post("$consent/${segment(pending.id)}/approve", cardJson("duration" to draft.duration))
            return true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            // Saving again reuses the same watch, so the form stays open.
            val exists = (error as? PageFailure)?.detail?.text("code") == "EMAIL_REPLY_PERMISSION_EXISTS"
            draft.problem = if (exists) {
                t("Stop the existing permission before allowing another reply watch for this sender.")
            } else {
                t.refusal(error, permissionFailure)
            }
            return false
        }
    }

    fun save() {
        if (draft.saving) return
        draft.problem = missing()
        val account = choice?.obj("account")
        if (draft.problem != null || account == null) return
        val sender = correspondent?.obj("account")?.takeIf { replies }
        val body = cardJson(
            "account" to cardJson("kind" to account.text("kind"), "id" to account.text("id")),
            "name" to draft.name.trim(), "instructions" to draft.instructions,
            "replyBehavior" to draft.behaviour, "targetChannelId" to place.channel,
        )
        if (place.thread.isNotEmpty()) body.put("targetThreadId", place.thread)
        if (sender != null) {
            body.put("senderAccount", cardJson("kind" to sender.text("kind"), "id" to sender.text("id")))
        }
        if (place.ownConversation) {
            body.put("conversation", if (place.hereOffered && draft.postHere) "here" else "own")
        }
        draft.saving = true
        scope.launch {
            try {
                val result = session.post("$path/email-trigger", body)
                val trigger = result.obj("trigger").id
                when {
                    result.text("kind") == "clients" -> {
                        close()
                        session.open(result.obj("source").text("settingsUrl"))
                    }
                    automatic && sender != null && trigger.isNotEmpty() -> if (allowReplies(trigger, sender)) {
                        close()
                        session.open("/admin/automations/triggers/${segment(trigger)}")
                    }
                    else -> {
                        saved()
                        close()
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                draft.problem = t.refusal(error, saveFailure)
                // A routing refusal means the choices were stale: read them again for the Inbox press.
                val code = (error as? PageFailure)?.detail?.text("code")
                if (code == "EMAIL_TRIGGER_INBOX_OVERRIDE" || code == "EMAIL_TRIGGER_READER_CONFLICT") {
                    actions.refresh()
                }
            } finally {
                draft.saving = false
            }
        }
    }

    NessieSheet(
        t("Set up email triggers"), true, { if (!draft.saving) close() }, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(t("Save"), enabled = !readBlocked && !draft.saving, isLoading = draft.saving,
            onClick = ::save),
    ) {
        Column(
            Modifier.padding(horizontal = NessieSpace.s16),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s16),
        ) {
            NessieText(t("Choose a mailbox and what %@ does when email arrives.", agentName),
                role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
            NessieFormField(t("Trigger name")) {
                NessieTextField(draft.name, { draft.name = it }, t("Trigger name"))
            }
            NessieFormField(t("Mailbox")) {
                NessieSelect(t("Choose a mailbox"), draft.account, {
                    draft.account = it
                    draft.sender = null
                    val next = accounts.firstOrNull { row -> row.obj("account").referenceKey() == it }
                    if (draft.behaviour == "automatic" && next?.optBoolean("automaticReplyEligible") != true) {
                        draft.behaviour = "review"
                    }
                }, accounts.map { NessieOption(it.obj("account").referenceKey(), it.text("label")) })
            }
            if (options.loading && options.value == null) NessieSpinner(label = t("Loading…"))
            if (options.failed) {
                NessieErrorState(t("The current email source could not be checked."),
                    layout = NessieStateLayout.Inline, onRetry = actions::refresh)
            }
            NessieFormField(t("What happens next")) {
                NessieSelect(t("What happens next"), draft.behaviour, { draft.behaviour = it }, buildList {
                    add(NessieOption("review", t("Review email")))
                    if (choice != null) add(NessieOption("draft", t("Prepare a reply")))
                    if (automaticOffered) add(NessieOption("automatic", t("Reply automatically")))
                })
            }
            if (replies) {
                val from = choice?.let { accountAddress(it.text("label")) }
                NessieFormField(t("Reply only to emails from"),
                    help = from?.let { t("Replies are sent from %@.", it) }) {
                    NessieSelect(t("Choose an address"), draft.sender, { draft.sender = it }, correspondents.map {
                        NessieOption(it.obj("account").referenceKey(), accountAddress(it.text("label")))
                    })
                }
            }
            if (automatic) {
                if (choice != null && correspondent != null) {
                    NessieText(t("%1\$@ will reply to %2\$@ from %3\$@, in the same email thread. " +
                        "It never copies anyone in or starts new emails.", agentName,
                        accountAddress(correspondent.text("label")), accountAddress(choice.text("label"))),
                        role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
                }
                NessieFormField(t("Allow for")) {
                    NessieSelect(t("Allow for"), draft.duration, { draft.duration = it }, listOf(
                        NessieOption("10m", t("10 minutes")), NessieOption("today", t("Today")),
                        NessieOption("30d", t("30 days")), NessieOption("forever", t("Until I stop it")),
                    ))
                }
            }
            if (choice != null) EmailInboxAnswer(session, choice, agentName, actions)
            if (readBlocked && choice != null) {
                NessieNotice(
                    t("This agent needs mailbox read access and enabled mail tools before it can review arrivals."),
                    tone = NessieTone.Danger,
                ) {
                    NessieLink(t("Open account Access"), onClick = {
                        close()
                        session.open("/settings/accounts/" + accountRoute(choice.obj("account")))
                    })
                }
            }
            NessieFormField(t("Instructions")) {
                NessieTextArea(draft.instructions, { draft.instructions = it }, t("Instructions"))
            }
            if (place.ownConversation) {
                NessieText(t(if (place.hereOffered && draft.postHere) "Its updates will appear in this conversation."
                    else "Its updates will appear in a conversation of their own."),
                    role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
                if (place.hereOffered) {
                    NessieSwitchRow(t("Post in this conversation instead"), draft.postHere, { draft.postHere = it })
                }
            }
            draft.problem?.let { NessieNotice(it, tone = NessieTone.Danger) }
        }
    }
}

/** Somebody else answers new Inbox email: who, and one press that sets the Inbox to No action. */
@Composable
private fun EmailInboxAnswer(
    session: PageSession, choice: JSONObject, agentName: String, actions: PageActions,
) {
    val t = session.copy
    val incoming = choice.obj("incomingMailActions")
    val blocker = incoming.text("inboxEffectiveAction")
    if (blocker.isEmpty() || blocker == "none") return
    val path = "/api/v1/identity/accounts/${segment(accountRoute(choice.obj("account")))}/mail-automation"
    val writes = rememberActions()
    val routing = readPage(path, actions.version + writes.version) { session.get(path) }
    val settings = routing.value
    val named = settings?.rows("agents")?.firstOrNull { it.id == blocker }?.text("name")
        ?: choice.obj("currentReader").takeIf { it.text("agentId") == blocker }?.text("name")
    fun handOver() {
        val current = settings ?: return
        val folders = JSONObject(current.obj("folderActions").toString())
        folders.put(incoming.text("inboxFolderId").ifEmpty { "INBOX" }, "none")
        val body = cardJson("defaultAction" to current.text("defaultAction"), "folderActions" to folders)
        current.optJSONArray("inboxAgentIds")?.let { body.put("inboxAgentIds", JSONArray(it.toString())) }
        writes.submitRecovering("handover", { t.refusal(it, saveFailure) }) {
            session.exchange(path, "PUT", body)
            writes.refresh()
            actions.refresh()
        }
    }
    NessieNotice(t("%@ already answers new email in Inbox.", named ?: t("Another agent"))) {
        if (settings?.optBoolean("canManage") == true) {
            NessieButton(t("Let %@ answer instead", agentName), onClick = ::handOver, size = NessieButtonSize.Compact,
                enabled = writes.busy == null, isLoading = writes.busy != null)
        }
    }
    writes.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
}
