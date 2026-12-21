package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ConversationWebhooks(session: PageSession, route: ConversationRoute, archived: Boolean) {
    val t = session.copy
    val context = LocalContext.current
    val actions = rememberActions()
    val path = "${route.channelApi}/webhooks"
    val read = readPage(path, actions.version) { session.page(path).rows("data") }
    var name by remember(path) { mutableStateOf("") }
    var editing by remember(path) { mutableStateOf<String?>(null) }
    var removing by remember(path) { mutableStateOf("") }
    var rotating by remember(path) { mutableStateOf("") }
    var revealed by remember(path) { mutableStateOf("") }
    var copied by remember(revealed) { mutableStateOf("") }
    ConversationReadStatus(session, read, actions)
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    val hooks = read.value.orEmpty()
    when {
        archived -> PageNote(t("This channel is archived. Restore it to add webhooks."))
        hooks.size >= 10 -> PageNote(t("This channel has 10 webhooks, the most it can have. Delete one to add another."))
        read.value != null -> NessieButton(t("Create webhook"), { name = ""; editing = "" }, enabled = actions.busy == null)
    }
    if (read.value != null && hooks.isEmpty()) PageNote(t("No webhooks yet."))
    hooks.forEach { hook ->
        NessieSection(title = hook.conversationLabel()) {
            val hint = hook.text("tokenHint").takeIf(String::isNotEmpty)?.let { "…$it · " }.orEmpty()
            val last = t.date(hook.text("lastUsedAt"))
            val usage = if (last.isEmpty()) t("No messages yet") else t("Last message %@", last)
            val creator = hook.obj("createdBy").text("name")
            NessieListRow(hint + usage, subtitle = creator.takeIf(String::isNotBlank)?.let { t("Added by %@", it) })
            NessieListRow(t("Rename"), onClick = {
                name = hook.conversationLabel()
                editing = hook.id
            })
            if (!archived) NessieListRow(t("New address"), onClick = { rotating = hook.id })
            NessieListRow(t("Delete"), destructive = true, onClick = { removing = hook.id })
        }
    }
    val target = editing
    NessieSheet(t(if (target.isNullOrEmpty()) "Create webhook" else "Rename"), target != null, { editing = null },
        confirm = NessieSheetAction(t("Save"), enabled = name.isNotBlank(), isLoading = actions.busy != null) {
            actions.submit("webhook", t("Try again")) {
                val body = JSONObject().put("name", name.trim().take(80))
                if (target.isNullOrEmpty()) {
                    revealed = session.post(path, body).text("url")
                } else {
                    session.exchange("$path/${segment(target)}", "PATCH", body)
                }
                editing = null
                actions.refresh()
            }
        }) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        NessieFormField(t("Name")) { NessieTextField(name, { name = it }, t("Name")) }
    }
    val remove = removing
    NessieConfirm(remove.isNotEmpty(), t("Delete"), t("Delete"), t("Cancel"), onConfirm = {
        actions.submit(remove, t("Try again")) {
            session.exchange("$path/${segment(remove)}", "DELETE")
            actions.refresh()
        }
    }, onDismiss = { removing = "" })
    val rotate = rotating
    NessieConfirm(rotate.isNotEmpty(), t("Give this webhook a new address?"), t("New address"), t("Cancel"),
        message = t("The current webhook URL will stop working immediately."), onConfirm = {
            actions.submit(rotate, t("Try again")) {
                revealed = session.post("$path/${segment(rotate)}/new-url", JSONObject()).text("url")
                actions.refresh()
            }
        }, onDismiss = { rotating = "" })
    NessieSheet(t("Webhook URL"), revealed.isNotEmpty(), { revealed = "" }) {
        NessieText(revealed, selectable = true)
        fun copy(label: String, content: String) {
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clip = ClipData.newPlainText(t(label), content)
            clip.description.extras = PersistableBundle().apply {
                putBoolean("android.content.extra.IS_SENSITIVE", true)
            }
            clipboard.setPrimaryClip(clip)
            copied = label
        }
        fun title(label: String) = t(if (copied == label) "Copied" else label)
        NessieButton(title("Copy URL"), { copy("Copy URL", revealed) })
        NessieButton(title("Copy test command"), { copy("Copy test command", webhookTestCommand(revealed)) })
    }
}

/** A one-time URL is data even when pasted into a shell. */
internal fun webhookTestCommand(url: String): String {
    val quoted = url.replace("'", "'\"'\"'")
    return """curl -X POST '$quoted' -H 'Content-Type: application/json' -d '{"content":"Hello"}'"""
}
