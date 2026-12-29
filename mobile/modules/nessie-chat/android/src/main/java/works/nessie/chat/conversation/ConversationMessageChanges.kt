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

    fun writableTarget(message: JSONObject?, state: ConversationTranscriptState, canPost: Boolean): JSONObject? {
        if (!canPost || message == null || state.withdrawn) return null
        val current = state.parent?.takeIf { it.id == message.id } ?: state.rows.find { it.id == message.id }
        return current?.takeUnless { it.optBoolean("restricted") || it.text("deletedAt").isNotEmpty() }
    }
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
    val copy = session.copy
    val canPost = channel.optBoolean("viewerCanPost", true)
    val removal = changes.writableTarget(changes.removing, state, canPost)
    val reaction = changes.writableTarget(changes.reacting, state, canPost)
    // A confirmation or picker hidden on revocation must not pop back up on rejoining.
    if (removal == null && changes.removing != null) SideEffect { changes.removing = null }
    if (reaction == null && changes.reacting != null) SideEffect { changes.reacting = null }
    fun path(message: JSONObject) = "${route.threadApi}/messages/${segment(message.id)}"
    changes.editing?.let { message ->
        val editable = changes.writableTarget(message, state, canPost)?.optBoolean("requiresConfirmation") == false
        NessieSheet(copy("Edit message"), true, { changes.editing = null },
            confirm = NessieSheetAction(copy("Save"), enabled = editable && changes.editText.isNotBlank(),
                isLoading = actions.busy != null) {
                if (!editable || changes.editing !== message) return@NessieSheetAction
                val submitted = changes.editText
                actions.submit(message.id, copy("Try again")) {
                    session.exchange(path(message), "PATCH", JSONObject().put("content", submitted))
                    if (changes.editing === message && changes.editText == submitted) changes.editing = null
                    state.refresh++
                }
            }) { NessieTextArea(changes.editText, { changes.editText = it }, copy("Message")) }
    }
    removal?.let { message ->
        NessieConfirm(true, copy("Delete message?"), copy("Delete"), copy("Cancel"),
            onConfirm = {
                if (changes.removing?.id != message.id) return@NessieConfirm
                actions.submit(message.id, copy("Try again")) {
                    session.exchange(path(message), "DELETE")
                    if (changes.removing?.id == message.id) changes.removing = null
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
    reaction?.let { message ->
        ConversationEmojiPicker(copy, actions.busy != null, { changes.reacting = null }, reaction = true) { emoji ->
            if (changes.reacting?.id != message.id) return@ConversationEmojiPicker
            actions.submit(message.id, copy("Try again")) {
                session.post("${path(message)}/reactions", JSONObject().put("emoji", emoji))
                if (changes.reacting?.id == message.id) changes.reacting = null
                state.refresh++
            }
        }
    }
}
