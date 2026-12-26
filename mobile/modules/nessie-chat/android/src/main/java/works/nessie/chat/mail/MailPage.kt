package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal fun clientsQuery(path: String, values: Map<String, String?>): String {
    val builder = Uri.parse(path).buildUpon()
    values.forEach { (key, value) ->
        if (!value.isNullOrEmpty()) builder.appendQueryParameter(key, value)
    }
    return builder.build().toString()
}

internal fun PageSession.clientsQueryValues() =
    uri.queryParameterNames.associateWith { uri.getQueryParameter(it) }

/** Says what an action made, over the screen it was started from. */
internal val LocalClientsToast = staticCompositionLocalOf<(NessieToast) -> Unit> { {} }

@Composable
internal fun ClientsNativeScreen(
    session: PageSession,
    title: String,
    actions: PageActions,
    read: Read<*>,
    failure: String,
    barActions: List<NessieBarAction> = emptyList(),
    subtitle: String? = null,
    width: NessieScreenWidth = NessieScreenWidth.Readable,
    onBack: () -> Unit = { session.emit("back") },
    content: @Composable () -> Unit,
) {
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    val say = remember { { said: NessieToast -> toast = said } }
    NessieScreen(topBar = {
        PageTopBar(title, subtitle = subtitle, actions = barActions, leading = NessieBarLeading.Back(onBack))
    }, width = width, toast = toast, onDismissToast = { toast = null }) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        when {
            read.failed && read.value == null -> NessieErrorState(failure, onRetry = actions::refresh)
            read.loading && read.value == null -> NessieSpinner(label = session.copy("Loading…"))
            else -> {
                if (read.failed) {
                    NessieErrorState(failure, layout = NessieStateLayout.Inline, onRetry = actions::refresh)
                }
                CompositionLocalProvider(LocalClientsToast provides say) { content() }
            }
        }
    }
}

internal const val MAIL_PROGRAMS_PATH = "/settings/security?tab=programs"
internal const val MAIL_API = "/api/v1/comms/mail"
internal fun PageSession.mail(key: String, vararg values: Any): String = copy("ClientsMail:$key", *values)
internal fun PageSession.mail(key: String): String = copy.text("ClientsMail", key)

internal data class AndroidMailAccount(val source: String, val id: String) {
    val valid get() = source in setOf("gmail", "microsoft", "mailbox") && segment(id).isNotEmpty()
    val endpoint get() = "$MAIL_API/accounts/$source/${segment(id)}"
    val path get() = "/channels/inbox/mail/$source/${segment(id)}"
}

internal fun JSONObject.androidMailAccount() = AndroidMailAccount(text("source"), id)

// Keep navigation and batch identities, never message bodies, during renewal or resize.
internal class MailPagination {
    val batch = MailBatch()
    var cursor by mutableStateOf<String?>(null)
    var previous by mutableStateOf<List<String?>>(emptyList())
}

@Composable
internal fun MailPage(session: PageSession) {
    val context = LocalContext.current
    val parts = session.uri.pathSegments
    val tail = when {
        parts.firstOrNull() == "mail" -> parts.drop(1)
        parts == listOf("channels", "inbox", "compose") -> listOf("compose")
        else -> parts.drop(3)
    }
    val account = AndroidMailAccount(tail.getOrElse(0) { "" }, tail.getOrElse(1) { "" })
    val composing = tail == listOf("compose") || tail.getOrNull(2) == "compose"
    HoldLaunchPush(session, composing)
    val query = session.clientsQueryValues()
    val folder = query["folder"]
    val actions = rememberActions()
    val grantRevision = LocalGrantRevision.current
    var accessEpoch by remember(session.route.owner) { mutableIntStateOf(0) }
    val composeGrant = grantRevision.takeIf { composing }
    val directoryKey = Triple(session.route.owner, accessEpoch, composeGrant)
    // A sign-in that ended marks the mailbox on the server: a list that failed reads the mailboxes again,
    // which is what lets the page say Reconnect instead of a bare failure.
    var recheck by remember(session.route.owner) { mutableIntStateOf(0) }
    val directory = readPageWithPolicy(directoryKey, actions.version + recheck, clearOnAccessLoss = true) {
        session.mailDirectory(context)
    }
    // A suspended stream can miss a change without disconnecting. Refresh the
    // directory and all visible list/reader panes through their shared version.
    RefreshVisiblePage(session, directory.loading || actions.busy != null, refresh = actions::refresh)
    val pagination = remember(session.route.owner, session.route.address, directory.denied) { MailPagination() }
    val readable = directory.value?.filter { it.optBoolean("canRead") }?.map { it.androidMailAccount() }?.toSet()
    val latestPagination by rememberUpdatedState(pagination)
    LaunchedEffect(pagination, readable) { readable?.let { pagination.batch.restrictTo(it) } }
    FollowMail(session, account.takeIf { it.valid }, actions, onMailboxes = { recheck++ }) { lost ->
        latestPagination.batch.remove(lost)
        accessEpoch++
        // What was written for the mailbox can quote mail that is no longer the person's to read.
        ClientDraftStore.forget(context, session.route.user) {
            it.optJSONObject("sender")?.androidMailAccount() == lost
        }
    }
    val home = parts == listOf("mail")
    val list = !home && tail.size <= 2 && tail != listOf("compose")
    var selection by remember(session.route.owner, accessEpoch, directory.denied) {
        mutableStateOf<MailSelectionId?>(null)
    }
    val mailboxes = directory.value.orEmpty()
    val permission = mailboxes.firstOrNull {
        it.androidMailAccount() == selection?.account && it.optBoolean("canRead")
    }
    val reading = selection?.takeIf { permission != null && list }
    LaunchedEffect(permission, selection) {
        if (permission == null && directory.value != null) selection = null
    }
    PageBackHandler(session, enabled = reading != null) { selection = null }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        // Even with a 40% navigation column, a 900 dp tablet has room
        // for a 227 dp message list and 313 dp reader.
        val split = list && maxWidth >= 540.dp
        Row(Modifier.fillMaxSize()) {
            if (split || reading == null) Box(Modifier.weight(if (reading == null) 1f else 0.42f)) {
                // Width changes the layout only. Pushing a new page here would retire the
                // owner of the cursor trail, selection and filter state on a phone.
                MailDestination(
                    session, actions, directory, tail, account, folder, pagination, reading, home, { recheck++ },
                ) { selection = it }
            }
            if (reading != null && permission != null) key(reading) {
                Box(Modifier.weight(0.58f)) {
                    ClientsNativeScreen(session, mailAccountTitle(permission), actions, directory,
                        session.mail("mail.accountsError"), onBack = { selection = null }) {
                        MailThread(session, reading.account, permission, mailboxes, reading.thread, reading.folder,
                            actions, { recheck++ }) {
                            pagination.batch.forget(setOf(reading))
                            if (selection == reading) selection = null
                            actions.refresh()
                        }
                        PageButton(session.mail("mail.refresh")) { actions.refresh() }
                    }
                }
            }
        }
    }
}

@Composable
private fun MailDestination(
    session: PageSession, actions: PageActions, directory: Read<List<JSONObject>>, tail: List<String>,
    account: AndroidMailAccount, folder: String?, pagination: MailPagination, reading: MailSelectionId?,
    home: Boolean, onFailed: () -> Unit, onRead: (MailSelectionId?) -> Unit,
) {
    ClientsNativeScreen(session, session.mail("mail.mail"), actions, directory, session.mail("mail.accountsError")) {
        val accounts = directory.value.orEmpty()
        val selected = accounts.firstOrNull { it.androidMailAccount() == account }
        when {
            home -> MailHome(session, accounts, actions)
            tail == listOf("compose") -> MailComposer(session, null, accounts, folder, actions)
            tail.size >= 2 && selected == null -> {
                PageNote(session.mail("mail.accountMissing"))
                PageButton(session.mail("mail.chooseAccount")) { session.open("/channels/inbox/all") }
            }
            selected != null && tail.getOrNull(2) == "compose" -> {
                if (selected.optBoolean("canCompose")) MailComposer(session, account, accounts, folder, actions)
                else MailAccessProblem(session, selected, composing = true)
            }
            selected != null && !selected.optBoolean("canRead") -> MailAccessProblem(session, selected)
            selected != null && tail.size == 4 && tail[2] == "threads" && segment(tail[3]).isNotEmpty() ->
                MailThread(session, account, selected, accounts, tail[3], folder, actions, onFailed)
            selected != null && tail.size == 3 && segment(tail[2]).isNotEmpty() ->
                MailThread(session, account, selected, accounts, tail[2], folder, actions, onFailed)
            else -> {
                MailList(session, selected, accounts, folder, actions, pagination, reading, onFailed, onRead)
            }
        }
        // A composing account owns its recovery controls. A directory refresh
        // cannot retry a draft read or check a send receipt.
        val composer = tail == listOf("compose") ||
            tail.getOrNull(2) == "compose" && selected?.optBoolean("canCompose") == true
        if (!composer) {
            PageButton(session.mail("mail.refresh")) { actions.refresh() }
        }
    }
}

internal fun mailThreadBody(thread: String, action: String, folder: String?, target: String? = null) =
    mailThreadBody(listOf(thread), action, folder, target)

internal fun mailThreadBody(threads: List<String>, action: String, folder: String?, target: String? = null) =
    JSONObject().put("threadIds", JSONArray(threads)).put("action", action).apply {
        folder?.let { put("folder", it) }
        target?.let { put("targetFolder", it) }
    }
