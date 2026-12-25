package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The conversation something is made from: its mailbox, its folder and itself. */
internal class MailBridgeSource(
    private val session: PageSession, account: AndroidMailAccount, thread: String, val folder: String?,
) {
    val base = account.endpoint + "/threads/" + segment(thread)

    fun path(address: String) = clientsQuery(address, mapOf("folder" to folder))

    suspend fun post(bridge: String, fields: JSONObject): JSONObject {
        if (!folder.isNullOrEmpty()) fields.put("folder", folder)
        return session.post("$base/$bridge", fields)
    }
}

/** What was made from an email, and where it opens. */
internal class MailMade(title: String, name: String, private val action: String, private val path: String) {
    private val sentence = if (name.isBlank()) title else "$title: $name"

    fun toast(session: PageSession) = if (path.isEmpty()) NessieToast(sentence)
        else NessieToast(sentence, action, { session.open(path) }, seconds = 8)
}

/** The keys of one bridge: its name, the question before something personal is shared, and why it was refused. */
internal class MailBridgeWords(
    val title: String, val confirmCode: String, val confirmTitle: String, val confirmBody: String,
    val confirmAction: String, val failure: String, val refusals: Map<String, String> = emptyMap(),
) {
    fun refusal(session: PageSession, error: Exception): String =
        refusals[error.mailCode]?.let { session.copy.text("ClientsMail", it) } ?: session.mailFailure(error, failure)
}

/**
 * The form every bridge is: its fields, then the request. The server asks before it shares what comes from a
 * personal mailbox, and the same request is sent again only when the person agrees.
 */
@Composable
internal fun MailBridgeForm(
    session: PageSession, words: MailBridgeWords, submit: String, ready: Boolean, close: () -> Unit,
    made: (MailMade) -> Unit, send: suspend (confirmed: Boolean) -> MailMade, fields: @Composable () -> Unit,
) {
    val table = session.copy
    val actions = rememberActions()
    val busy = actions.busy != null
    var asking by remember { mutableStateOf(false) }
    HoldLaunchPush(session, true)
    fun request(confirmed: Boolean) = actions.submitRecovering("bridge", { words.refusal(session, it) }) sending@{
        val result = try {
            send(confirmed)
        } catch (failure: PageFailure) {
            if (confirmed || failure.mailCode != words.confirmCode) throw failure
            asking = true
            return@sending
        }
        made(result)
        close()
    }
    NessieSheet(table.text("ClientsMail", words.title), true, { if (!busy) close() }, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(submit, enabled = ready && !busy, isLoading = busy) { request(false) }) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        fields()
    }
    NessieConfirm(asking, table.text("ClientsMail", words.confirmTitle), table.text("ClientsMail", words.confirmAction),
        table("Cancel"), { request(true) }, { asking = false },
        message = table.text("ClientsMail", words.confirmBody), destructive = false)
}

/** A choice that has to be read first: while it loads, when it could not be read, and when there is nothing. */
@Composable
internal fun <T> MailBridgeChoice(
    session: PageSession, label: String, read: Read<List<NessieOption<T>>>, value: T?, choose: (T) -> Unit,
    failure: String, empty: String, retry: () -> Unit,
) {
    val options = read.value
    when {
        options == null && read.failed -> NessieErrorState(failure, layout = NessieStateLayout.Inline, onRetry = retry)
        options == null -> NessieSpinner(label = session.copy("Loading…"))
        options.isEmpty() -> NessiePageMargin { NessieNotice(empty, tone = NessieTone.Warning) }
        else -> NessiePageMargin {
            NessieFormField(label) { NessieSelect(label, value, choose, options) }
        }
    }
}

/** What the person chose while it is still offered, else the first thing offered. */
internal fun <T> Read<List<NessieOption<T>>>.chosen(value: T?): T? =
    this.value.orEmpty().let { options -> options.firstOrNull { it.value == value } ?: options.firstOrNull() }?.value
