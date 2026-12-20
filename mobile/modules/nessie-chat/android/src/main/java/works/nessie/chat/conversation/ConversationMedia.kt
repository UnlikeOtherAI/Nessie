package works.nessie.chat

import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.io.File
import works.nessie.ui.*

@Composable
internal fun ConversationMedia(session: PageSession, route: ConversationRoute, search: Boolean) {
    val copy = session.copy
    val actions = rememberActions()
    var input by remember(route, search) { mutableStateOf("") }
    val query = input.trim()
    var extra by remember(route, query) { mutableStateOf(emptyList<JSONObject>()) }
    var next by remember(route, query) { mutableStateOf<String?>(null) }
    val base = route.channelApi + if (search) "/messages/search" else "/files"
    val result = readPage(base to query, actions.version) {
        if (search && query.isEmpty()) JSONObject()
        else {
            if (search) delay(250)
            session.page(conversationQuery(base, "query" to query))
        }
    }
    if (search) NessieSearchField(input, { input = it }, placeholder = copy("Search messages"))
    if (search && query.isEmpty()) return
    ConversationReadStatus(session, result, actions)
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    val rows = (result.value?.rows("data").orEmpty() + extra).distinctBy { it.id }
    rows.forEach { row ->
        if (search) NessieListRow(row.text("authorName"), subtitle = row.text("snippet"),
            accessory = NessieRowAccessory.Chevron, onClick = {
                actions.submit(row.id, copy("Could not load this message.")) {
                    val target = route.copy(thread = row.text("threadId"))
                    val message = session.get("${target.threadApi}/messages/${segment(row.id)}").obj("message")
                    session.open(target.messagePath(row.id, message.text("rootMessageId")))
                }
            })
        else ConversationFile(session, row)
    }
    if (result.value != null && !result.loading && rows.isEmpty()) {
        NessieEmptyState(copy(if (search) "No matching messages" else "No files yet"))
    }
    val cursor = next ?: conversationNext(result.value)
    if (cursor.isNotEmpty()) {
        NessieLoadMore(if (actions.busy == "more") NessiePagingState.Loading else NessiePagingState.More, {
            actions.submit("more", copy("Try again")) {
                val page = session.page(conversationQuery(base, "query" to query, "cursor" to cursor))
                extra = extra + page.rows("data")
                next = conversationNext(page)
            }
        })
    }
}

internal fun conversationNext(page: JSONObject?): String {
    val meta = page?.obj("meta") ?: return ""
    return if (meta.optBoolean("hasMore")) meta.text("nextCursor") else ""
}

@Composable
internal fun ConversationFile(session: PageSession, file: JSONObject) {
    val context = LocalContext.current
    val actions = rememberActions()
    val copy = session.copy
    val name = file.text("filename").ifEmpty { file.conversationLabel().ifEmpty { copy("Files") } }
    val path = "/api/attachments/${segment(file.id)}"
    val mime = file.text("mime").ifEmpty { file.text("mimeType") }
    val thumbnail = if (segment(file.id).isNotEmpty() &&
        mime.lowercase() in setOf("image/png", "image/jpeg", "image/gif", "image/webp") &&
        file.optLong("size") <= 5L * 1024 * 1024) {
        val picture = readPage(path, 0) { session.avatar(path) }
        menuPicture(picture.value.orEmpty())?.let { NessieRowLeading.Avatar(name, image = it, shape = NessieAvatarShape.Tile) }
    } else null
    NessieListRow(name, leading = thumbnail, accessory = NessieRowAccessory.Chevron, onClick = {
        actions.submit(file.id, copy("Could not read the selected file.")) {
            val local = Uri.parse(session.download(path, name))
            val source = File(requireNotNull(local.path)).canonicalFile
            require(local.scheme == "file" && source.parentFile == context.cacheDir.canonicalFile)
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", source)
            val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime.ifEmpty { "application/octet-stream" })
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            context.startActivity(Intent.createChooser(view, name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    })
    if (actions.busy != null) NessieSpinner(label = copy("Loading…"))
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
}

@Composable
internal fun ConversationReadStatus(session: PageSession, read: Read<*>, actions: PageActions) {
    if (read.loading && read.value == null) NessieSpinner(label = session.copy("Loading…"))
    if (read.failed) NessieErrorState(session.copy("Try again"), onRetry = actions::refresh)
}

@Composable
internal fun ConversationThreads(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    agents: List<JSONObject>,
    home: Boolean,
    revision: Int,
) {
    val actions = rememberActions()
    val copy = session.copy
    val bound = if (home) agents else agents.filter { it.conversationServes(route.channel) }
    var selected by remember(route.channel, bound.firstOrNull()?.id) {
        mutableStateOf(bound.firstOrNull()?.id.orEmpty())
    }
    bound.forEach { agent ->
        if (bound.size > 1) NessieListRow(agent.conversationLabel(), isSelected = selected == agent.id,
            onClick = { selected = agent.id })
    }
    if (selected.isNotEmpty() && channel.optBoolean("viewerCanPost", true)) {
        NessieButton(copy("New conversation"), {
            actions.submit("create", copy("Could not start a conversation. Please try again.")) {
                val thread = conversationCreateThread(session, route.channel, selected)
                session.open(route.copy(thread = thread).threadPath)
            }
        }, enabled = actions.busy == null, variant = NessieButtonVariant.Primary)
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    if (selected.isEmpty()) {
        NessieEmptyState(copy("No conversations yet"))
        return
    }
    if (home) ConversationSummaryList(session, route, selected, revision, "conversation.ongoing",
        listOf("bound" to "only"), display = 5)
    ConversationSummaryList(session, route, selected, revision, "conversation.chats",
        if (home) listOf("bound" to "exclude") else emptyList(), emptyKey = "No conversations yet")
}
