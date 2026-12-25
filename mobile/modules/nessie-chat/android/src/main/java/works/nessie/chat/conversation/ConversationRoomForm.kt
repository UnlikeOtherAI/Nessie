package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** `toChannelNameInput` of `@nessie/schemas`: every rule that holds for a half-typed name. */
internal fun channelNameInput(value: String): String = value.lowercase()
    .replace(Regex("[^a-z0-9\\s-]"), "")
    .replace(Regex("\\s+"), "-")
    .replace(Regex("^-+"), "")

/** `toChannelSlug` of `@nessie/schemas`: the name as it is saved. */
internal fun channelSlug(value: String): String = value.lowercase().trim()
    .replace(Regex("[^a-z0-9\\s-]"), "")
    .replace(Regex("\\s+"), "-")
    .replace(Regex("-+"), "-")
    .trim('-')

/** What the room is, on one line, and why its form cannot be changed. */
@Composable
internal fun ConversationKindLine(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    agentCount: Int,
    actions: PageActions,
) {
    val copy = session.copy
    val room = channel.text("type") == "standard" && channel.text("systemChannelType").isEmpty()
    val path = "${route.channelApi}/members"
    val members = readPage(path, actions.version) { session.page(path).rows("data").size }
    val parts = mutableListOf(
        copy(
            when {
                !room -> if (channel.optBoolean("isGroupDm")) "Group conversation" else "Direct message"
                channel.text("visibility") == "protected" -> "Protected channel"
                else -> "Public channel"
            },
        ),
    )
    val project = channel.text("projectName")
    if (room && channel.text("scope") != "standalone" && project.isNotEmpty()) parts += copy("in %@", project)
    members.value?.let { parts += copy("%lld people", it) }
    if (room && agentCount > 0) parts += copy("%lld agents", agentCount)
    NessieText(parts.joinToString(" · "), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    if (room && !channel.optBoolean("viewerCanManage")) {
        NessieText(
            copy("Only members of this channel, or an organisation owner or admin, can change it."),
            role = NessieTextRole.Footnote,
            color = NessieColorRole.InkMuted,
        )
    }
}

/** The room's name, topic and description, with the name's rules and its refusals. */
@Composable
internal fun ConversationRoomSheet(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    shown: Boolean,
    actions: PageActions,
    dismiss: () -> Unit,
) {
    val copy = session.copy
    // What the person started from: a refresh while they type changes nothing they did not touch.
    val opened = remember(route, shown) { channel }
    var name by remember(route, shown) { mutableStateOf(opened.conversationLabel()) }
    var topic by remember(route, shown) { mutableStateOf(opened.text("topic")) }
    var description by remember(route, shown) { mutableStateOf(opened.text("description")) }
    var nameTaken by remember(route, shown) { mutableStateOf(false) }
    var failure by remember(route, shown) { mutableStateOf<String?>(null) }
    val slug = channelSlug(name)
    NessieSheet(copy("conversation.editChannel"), shown, dismiss,
        confirm = NessieSheetAction(copy("Save"), enabled = slug.isNotEmpty(), isLoading = actions.busy != null) {
            nameTaken = false
            failure = null
            actions.submitRecovering("details", { error ->
                val code = (error as? PageFailure)?.detail?.text("code")
                nameTaken = code == "CHANNEL_SLUG_CONFLICT"
                val message = if (nameTaken) copy("details.nameTaken")
                else copy.formRefusal(error, "details.saveFailed")
                failure = message.takeUnless { nameTaken }
                message
            }) {
                // Only what changed, so another person's edit of the rest is not overwritten.
                val changes = JSONObject()
                if (slug != opened.conversationLabel()) changes.put("label", slug)
                if (topic.trim() != opened.text("topic")) {
                    changes.put("topic", topic.trim().ifEmpty { JSONObject.NULL })
                }
                if (description.trim() != opened.text("description")) {
                    changes.put("description", description.trim().ifEmpty { JSONObject.NULL })
                }
                if (changes.length() > 0) session.exchange(route.channelApi, "PATCH", changes)
                dismiss()
                actions.refresh()
            }
        }) {
        failure?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        NessieFormField(
            copy("Name"),
            isRequired = true,
            help = copy("details.nameRules"),
            error = when {
                nameTaken -> copy("details.nameTaken")
                slug.isEmpty() -> copy("A channel needs a name.")
                else -> null
            },
        ) {
            NessieTextField(name, { name = channelNameInput(it); nameTaken = false }, copy("Name"))
        }
        NessieFormField(copy("Topic")) {
            NessieTextField(topic, { topic = it }, copy("details.channelAbout"), maxLength = 500)
        }
        NessieFormField(copy("Description")) {
            NessieTextArea(description, { description = it.take(2000) }, copy("details.longDescription"))
        }
    }
}
