package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

private fun JSONObject.meetingAddress(): String? = text("meetingUri").takeIf {
    val url = Uri.parse(it)
    url.scheme == "https" && !url.host.isNullOrBlank() && url.userInfo == null && it.none(Char::isISOControl)
}

@Composable
internal fun conversationCallActions(
    session: PageSession, route: ConversationRoute, channel: JSONObject?, agentCall: Boolean, actions: PageActions,
): List<NessieMenuItem> {
    if (agentCall || channel == null || channel.text("systemChannelType") == "personal_assistant") return emptyList()
    val t = session.copy
    val links = LocalUriHandler.current
    val path = "${route.channelApi}/call"
    val read = readPage(path, actions.version) {
        coroutineScope {
            val members = async { session.page("${route.channelApi}/members").rows("data").size }
            val call = session.page(path).optJSONObject("data")?.takeIf {
                it.id.isNotEmpty() && it.text("status") in setOf("ringing", "active")
            }
            call to members.await()
        }
    }
    val current = read.value?.first
    val link = current?.meetingAddress()
    var started by remember(path) { mutableStateOf<String?>(null) }
    fun join(url: String) = actions.submit("join-call", t("Try again")) {
        if (session.active()) links.openUri(url)
    }
    val invitation = started
    NessieConfirm(invitation != null, t("Call started"), t("Join call"), t("Cancel"),
        { invitation?.let(::join) }, { started = null }, message = t("Your call is ready."), destructive = false)
    val available = !read.loading && !read.failed && actions.busy == null
    return buildList {
        if (link != null) add(NessieMenuItem(t("Join call"), NessieIconName.Phone, enabled = available) { join(link) })
        else {
            val eligible = current == null && (read.value?.second ?: 0) >= 2
            val name = when {
                actions.busy == "start-call" -> "Starting call…"
                eligible -> "Start a call"
                else -> "You can only start a call with humans for now"
            }
            add(NessieMenuItem(t(name), NessieIconName.Phone, enabled = available && eligible) {
                actions.submit("start-call", t("Try again")) {
                    started = session.post(path, JSONObject()).meetingAddress()
                    actions.refresh()
                }
            })
        }
        if (current != null && current.text("startedById") == session.route.user) {
            add(NessieMenuItem(t("End call"), destructive = true, enabled = available) {
                actions.submit("end-call", t("Try again")) {
                    if (current.text("status") == "ringing") {
                        session.post("/api/v1/messaging/calls/${segment(current.id)}/cancel", JSONObject())
                    } else session.exchange(path, "DELETE")
                    actions.refresh()
                }
            })
        }
    }
}
