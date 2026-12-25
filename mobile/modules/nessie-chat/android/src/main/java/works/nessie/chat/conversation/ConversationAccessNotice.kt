package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal val channelAccessEvents = setOf("requested", "requestClosed", "granted")

/**
 * The line a private channel writes when an agent or a person asks for access to it, and when it is given.
 * Any member of a protected channel can give it, as on the web.
 */
@Composable
internal fun ConversationAccessNotice(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    message: JSONObject,
    onRefresh: () -> Unit,
) {
    val copy = session.copy
    val actions = rememberActions()
    var done by remember(message.id) { mutableStateOf(false) }
    val event = message.obj("metadata").text("channelAccess")
    val actor = message.obj("author").text("displayName").ifEmpty { copy("Member") }
    val line = when (event) {
        "granted" -> copy(
            "%1\$@ granted %2\$@ access to this channel.", actor,
            message.obj("metadata").text("requesterName").ifEmpty { copy("Member") },
        )
        "requested" -> copy("%@ requested access to this channel. Any channel member can grant access.", actor)
        else -> copy("%@ requested access to this channel.", actor)
    }
    NessieListRow(line, titleLines = Int.MAX_VALUE)
    val canGrant = channel.optBoolean("viewerIsMember") && channel.text("visibility") == "protected" &&
        channel.text("archivedAt").isEmpty()
    if (event == "requested" && canGrant) {
        NessieButton(
            copy("Grant access"),
            {
                actions.submit(message.id, copy("Something went wrong. Try again.")) {
                    session.post(
                        "${route.channelApi}/access-requests/${segment(message.id)}/grant", JSONObject(),
                    )
                    done = true
                    onRefresh()
                }
            },
            size = NessieButtonSize.Compact, enabled = !done, isLoading = actions.busy == message.id,
        )
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
}
