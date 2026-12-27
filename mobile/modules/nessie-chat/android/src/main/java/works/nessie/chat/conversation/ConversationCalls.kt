package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

private fun JSONObject.meetingAddress(): String? = text("meetingUri").takeIf {
    val url = Uri.parse(it)
    url.scheme == "https" && !url.host.isNullOrBlank() && url.userInfo == null && it.none(Char::isISOControl)
}

internal fun canFinishConversationCall(status: String, caller: String, viewer: String, answer: String?): Boolean =
    viewer.isNotBlank() && when (status) {
        "ringing" -> viewer == caller
        "active" -> viewer == caller || answer == "accepted"
        else -> false
    }

@Composable
internal fun rememberConversationCall(
    session: PageSession, route: ConversationRoute, channel: JSONObject?, agentCall: Boolean, actions: PageActions,
    callRevision: Int = 0,
    /** Owners and admins may change the team's call provider, so its name leads them there. */
    managesCalls: Boolean = false,
): ConversationCall {
    if (agentCall || channel == null || channel.text("systemChannelType") == "personal_assistant") {
        return ConversationCall(emptyList(), null)
    }
    val t = session.copy
    val links = LocalUriHandler.current
    val path = "${route.channelApi}/call"
    val read = readPageWithPolicy(path, actions.version + callRevision, clearOnAccessLoss = true) {
        coroutineScope {
            val members = async { session.page("${route.channelApi}/members").rows("data").size }
            val call = session.page(path).optJSONObject("data")?.takeIf {
                it.id.isNotEmpty() && it.text("status") in setOf("ringing", "active")
            }
            call to members.await()
        }
    }
    var finished by remember(path) { mutableStateOf<String?>(null) }
    val current = read.value?.first?.takeUnless { it.id == finished }
    val link = current?.meetingAddress()
    // The caller's controls, raised by starting a call and by asking for the one running.
    var shown by rememberSaveable(path) { mutableStateOf<String?>(null) }
    var refused by remember(path) { mutableStateOf<String?>(null) }
    fun openMeeting(url: String) {
        if (session.active()) links.openUri(url)
    }
    fun join(url: String) = actions.submit("join-call", t("Try again")) { openMeeting(url) }
    refused?.let { code -> ConversationCallRefusal(session, code, link, ::join) { refused = null } }
    val available = !read.loading && (!read.failed || current != null) && actions.busy == null
    current?.takeIf { it.id == shown }?.let { call ->
        key(call.id) {
            ConversationCallerSheet(
                session, channel.conversationLabel(), call, link, managesCalls, ::openMeeting, actions::refresh,
                onFinished = { finished = call.id }, close = { shown = null },
            )
        }
    }
    val banner = link?.let { url -> current?.let { ConversationRunningCall(it.text("startedByDisplayName"), url) } }
    return ConversationCall(buildList {
        if (current != null) {
            add(NessieMenuItem(t("Join call"), NessieIconName.Phone, enabled = available) { shown = current.id })
        } else {
            val eligible = (read.value?.second ?: 0) >= 2
            val name = when {
                actions.busy == "start-call" -> "Starting call…"
                eligible -> "Start a call"
                else -> "You can only start a call with humans for now"
            }
            add(NessieMenuItem(t(name), NessieIconName.Phone, enabled = available && eligible) {
                actions.submit("start-call", t("Try again")) {
                    try {
                        shown = session.post(path, JSONObject()).id
                    } catch (failure: PageFailure) {
                        refused = failure.detail?.text("code").orEmpty()
                    }
                    actions.refresh()
                }
            })
        }
    }, banner)
}

internal class ConversationRunningCall(val startedBy: String, val link: String)

/** The header's call entries, and the call now running for the banner. */
internal class ConversationCall(val items: List<NessieMenuItem>, val running: ConversationRunningCall?)

/** "Ann started a call, Join", above the messages. */
@Composable
internal fun ConversationCallBanner(session: PageSession, call: ConversationRunningCall) {
    val copy = session.copy
    val links = LocalUriHandler.current
    NessieNotice(
        copy("call.startedBy", call.startedBy.ifBlank { copy("common.unknownUser") }),
        tone = NessieTone.Success,
    ) {
        NessieButton(copy("Join call"), { if (session.active()) links.openUri(call.link) },
            variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact)
    }
}

/** The caller's controls: the link, who accepted, declined or missed the call, and ending it. */
@Composable
private fun ConversationCallerSheet(
    session: PageSession, channel: String, call: JSONObject, link: String?, managesCalls: Boolean,
    openMeeting: (String) -> Unit, refresh: () -> Unit, onFinished: () -> Unit, close: () -> Unit,
) {
    val actions = rememberActions()
    val copy = session.copy
    val context = LocalContext.current
    var copied by remember(call.id) { mutableStateOf(false) }
    val ringing = call.text("status") == "ringing"
    val invites = call.rows("invites")
    val answer = invites.firstOrNull { it.text("userId") == session.route.user }?.text("state")
    val canFinish = canFinishConversationCall(call.text("status"), call.text("startedById"), session.route.user, answer)
    val provider = when (call.text("provider")) {
        "google_meet" -> "Google Meet"
        "microsoft_teams" -> "Microsoft Teams"
        else -> "Jitsi"
    }
    val via = copy("call.inChannelVia", channel, provider)
    NessieSheet(copy("Call started"), true, { if (actions.busy == null) close() },
        subtitle = via.takeUnless { managesCalls }) {
        if (managesCalls) Row(
            Modifier.padding(horizontal = NessieSpace.s16), verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieText(via.substringBeforeLast(provider), color = NessieColorRole.InkMuted)
            NessieLink(provider, onClick = {
                close()
                session.open("/admin/teams")
            })
            NessieText(via.substringAfterLast(provider, ""), color = NessieColorRole.InkMuted)
        }
        NessieText(copy(if (ringing) "call.waitingForResponses" else "call.linkReady"))
        if (link != null) NessieButtonRow {
            NessieButton(copy("Join call"), {
                actions.submit("join-call", copy("Try again")) { openMeeting(link) }
            }, variant = NessieButtonVariant.Primary, enabled = actions.busy == null)
            NessieButton(copy("Copy link"), {
                val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText(copy("Call link"), link))
                copied = true
            })
        }
        if (copied) NessieText(copy("call.linkCopied"), role = NessieTextRole.Caption)
        NessieSection(title = copy("call.responses")) {
            if (invites.isEmpty()) NessieText(copy("call.noResponses"), color = NessieColorRole.InkSubtle)
            invites.forEach { invite ->
                val state = invite.text("state").let { if (it == "ringing") "waiting" else it }
                NessieValueRow(
                    invite.text("displayName").ifBlank { copy("common.unknownUser") },
                    copy("call.invite.$state"),
                )
            }
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (canFinish) NessieButton(
            copy(if (actions.busy == "end-call") if (ringing) "call.cancelling" else "call.ending"
                else if (ringing) "call.cancel" else "call.end"),
            {
                actions.submitRecovering("end-call", { failure ->
                    if (failure is PageFailure && failure.code in setOf("HTTP_404", "HTTP_409")) {
                        val code = failure.detail?.text("code").orEmpty()
                        if (code in setOf("CALL_NOT_ACTIVE", "CALL_NOT_FOUND", "CHANNEL_NOT_FOUND")) onFinished()
                        refresh()
                    }
                    copy("call.actionError")
                }) {
                    val action = if (ringing) "cancel" else "end"
                    session.post("/api/v1/messaging/calls/${segment(call.id)}/$action", JSONObject())
                    onFinished()
                    refresh()
                    close()
                }
            },
            destructive = true, enabled = actions.busy == null,
        )
    }
}
