package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The message a person is editing, deleting or reacting to, wherever messages are listed. */
internal class ConversationMessageChanges {
    var editing by mutableStateOf<JSONObject?>(null)
    var editText by mutableStateOf("")
    var removing by mutableStateOf<JSONObject?>(null)
    var reacting by mutableStateOf<JSONObject?>(null)
}

@Composable
internal fun ConversationMessageSheets(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    state: ConversationTranscriptState,
    actions: PageActions,
    changes: ConversationMessageChanges,
) {
    if (!channel.optBoolean("viewerCanPost", true)) return
    val copy = session.copy
    fun path(message: JSONObject) = "${route.threadApi}/messages/${segment(message.id)}"
    changes.editing?.let { message ->
        NessieSheet(copy("Edit message"), true, { changes.editing = null },
            confirm = NessieSheetAction(copy("Save"), enabled = changes.editText.isNotBlank(),
                isLoading = actions.busy != null) {
                actions.submit(message.id, copy("Try again")) {
                    session.exchange(path(message), "PATCH", JSONObject().put("content", changes.editText))
                    changes.editing = null
                    state.refresh++
                }
            }) { NessieTextArea(changes.editText, { changes.editText = it }, copy("Message")) }
    }
    changes.removing?.let { message ->
        NessieConfirm(true, copy("Delete message?"), copy("Delete"), copy("Cancel"),
            onConfirm = {
                actions.submit(message.id, copy("Try again")) {
                    session.exchange(path(message), "DELETE")
                    changes.removing = null
                    state.refresh++
                }
            }, onDismiss = { changes.removing = null },
            message = when {
                message.optBoolean("requiresConfirmation") -> copy(
                    "Deleting this announcement cancels outstanding acknowledgements and reminders. " +
                        "This cannot be undone.")
                conversationTicketCanDelete(channel, message) -> copy("conversation.deleteTicketCard")
                else -> copy("This cannot be undone.")
            })
    }
    changes.reacting?.let { message ->
        ConversationEmojiPicker(copy, actions.busy != null, { changes.reacting = null }, reaction = true) { emoji ->
            actions.submit(message.id, copy("Try again")) {
                session.post("${path(message)}/reactions", JSONObject().put("emoji", emoji))
                changes.reacting = null
                state.refresh++
            }
        }
    }
}
