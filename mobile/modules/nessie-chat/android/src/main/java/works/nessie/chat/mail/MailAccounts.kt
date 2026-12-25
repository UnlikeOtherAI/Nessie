package works.nessie.chat

import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

internal fun AndroidMailAccount.settingsPath(shared: Boolean): String {
    val mailbox = source == "mailbox"
    val root = if (mailbox && shared) "/admin/connections/" else "/settings/accounts/"
    return root + (if (mailbox) "mailbox:" else "comms:") + segment(id)
}

internal fun JSONObject.mailSettingsPath() = androidMailAccount().settingsPath(text("scope") == "shared")

internal fun mailAccountTitle(row: JSONObject) = row.text("label").ifEmpty { row.text("address") }

/** Why a mailbox cannot be read, as the web's `mailboxProblem`. */
internal enum class MailProblem(val status: String, val sentence: String, val action: String) {
    Reconnect("mail.statusReconnect", "mail.needReconnect", "mail.reconnect"),
    Off("mail.statusDisabled", "mail.accessOff", "mail.checkMailboxSettings"),
    NoAccess("mail.statusNoAccess", "mail.unavailable", "mail.checkMailboxSettings"),
}

internal fun JSONObject.mailProblem(): MailProblem? = if (optBoolean("canRead")) null else when (text("status")) {
    "needs_reauthorization" -> MailProblem.Reconnect
    "disabled" -> MailProblem.Off
    else -> MailProblem.NoAccess
}

/** Reading may be asked again when only the mail provider failed, twice, as on the web. */
internal suspend fun PageSession.readMail(path: String): JSONObject {
    repeat(2) { attempt ->
        try {
            return get(path)
        } catch (error: PageFailure) {
            if (error.code != "HTTP_502" || error.mailCode != "PROVIDER_FAILED") throw error
            kotlinx.coroutines.delay(500L * (attempt + 1))
        }
    }
    return get(path)
}

/** Every mailbox the person may see, in their order, with what waits unread in it. */
internal suspend fun PageSession.mailDirectory(context: Context): List<JSONObject> = coroutineScope {
    val counts = async {
        try {
            get("$MAIL_API/accounts/summary").rows("accounts")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            emptyList()
        }
    }
    val rows = MailboxOrder.apply(route, context, page("$MAIL_API/accounts").rows("data"))
    val unread = counts.await().associate {
        AndroidMailAccount(it.text("source"), it.text("accountId")) to it.optInt("unreadCount")
    }
    rows.onEach { it.put("unreadCount", unread[it.androidMailAccount()] ?: 0) }
}

/** What stands where the mail would be while it cannot be read or written, with the way to put it right. */
@Composable
internal fun MailAccessProblem(session: PageSession, row: JSONObject, composing: Boolean = false) {
    val problem = row.mailProblem()
    val sentence = if (composing || problem == null) "mail.draftUnavailable" else problem.sentence
    NessieEmptyState(session.mail(sentence), icon = NessieIconName.Warning) {
        if (row.androidMailAccount().valid) {
            NessieButton(session.mail(problem?.action ?: "mail.openSettings"), {
                session.open(row.mailSettingsPath())
            }, variant = NessieButtonVariant.Primary)
        }
    }
}

/** The other mailboxes. One that cannot be read says why, and its row opens the settings that put it right. */
@Composable
internal fun MailAccountRows(session: PageSession, accounts: List<JSONObject>, current: AndroidMailAccount?) {
    for (row in accounts) {
        val ref = row.androidMailAccount()
        if (ref == current || !ref.valid) continue
        val problem = row.mailProblem()
        val context = listOfNotNull(
            row.text("address").takeIf { it.isNotEmpty() && it != mailAccountTitle(row) },
            session.mail(if (row.text("scope") == "shared") "mail.scopeShared" else "mail.scopePersonal"),
        )
        val unread = row.optInt("unreadCount")
        NessieListRow(
            mailAccountTitle(row),
            subtitle = context.joinToString(" · "),
            leading = NessieRowLeading.Mark(mailProviderMark(row.text("source"), row.text("address"))),
            accessory = when {
                problem != null -> NessieRowAccessory.Pill(session.mail(problem.status), NessieTone.Warning)
                unread > 0 -> NessieRowAccessory.Badge(unread)
                else -> NessieRowAccessory.Chevron
            },
            isEmphasized = unread > 0,
            onClick = { session.open(if (problem == null) ref.path else row.mailSettingsPath()) },
        )
    }
}

/** Connecting a mailbox: Gmail and Microsoft sign in here, any other address on the accounts page. */
@Composable
internal fun MailConnect(session: PageSession, actions: PageActions) {
    var asking by remember { mutableStateOf(false) }
    var provider by remember { mutableStateOf<String?>(null) }
    val accounts: () -> Unit = { session.open("/settings/accounts?tab=mail") }
    NessiePageMargin {
        NessieButton(session.mail("mail.connectOwn"), { asking = true }, icon = NessieIconName.Plus)
    }
    NessieSheet(session.mail("mail.connectOwn"), asking, { asking = false }, session.mail("connect.question")) {
        @Composable
        fun choice(title: String, hint: String?, mark: NessieMarkName, choose: () -> Unit) = NessieListRow(
            title, subtitle = hint,
            leading = NessieRowLeading.Mark(mark), accessory = NessieRowAccessory.Chevron,
            subtitleLines = 3, onClick = {
                asking = false
                choose()
            })
        choice(session.mail("mail.provider.gmail"), session.mail("connect.gmailHint"), NessieMarkName.Gmail) {
            provider = "google"
        }
        choice(session.copy.text("Connections", "microsoftPage.connect"), null, NessieMarkName.Outlook) {
            provider = "microsoft"
        }
        choice(session.mail("mail.provider.icloud"), session.mail("setup.icloudNotice"), NessieMarkName.Icloud, accounts)
        choice(session.mail("connect.other"), session.mail("connect.otherHint"), NessieMarkName.Envelope, accounts)
    }
    provider?.let { chosen ->
        AccountCapabilityPicker(session, chosen, actions = actions, onFinished = {
            provider = null
            actions.refresh()
        }, onClose = { provider = null })
    }
}

/** Every mailbox the person may read, each opening onto its mail, and the ways to add to them. */
@Composable
internal fun MailHome(session: PageSession, accounts: List<JSONObject>, actions: PageActions) {
    if (accounts.isEmpty()) {
        MailNoAccounts(session, actions)
        return
    }
    if (accounts.count { it.optBoolean("canRead") } > 1) {
        val unread = accounts.sumOf { it.optInt("unreadCount") }
        NessieListRow(session.mail("inbox.allInboxes"), leading = NessieRowLeading.Icon(NessieIconName.Mailboxes),
            accessory = if (unread > 0) NessieRowAccessory.Badge(unread) else NessieRowAccessory.Chevron,
            onClick = { session.open("/channels/inbox/all") })
    }
    NessieSection(title = session.mail("mail.mailboxes")) { MailAccountRows(session, accounts, null) }
    MailConnect(session, actions)
    NessieSection(title = session.mail("mail.aiAppsTitle"), footer = session.mail("mail.aiAppsHint")) {
        NessieListRow(session.mail("mail.aiApps"), leading = NessieRowLeading.Icon(NessieIconName.Apps),
            accessory = NessieRowAccessory.Chevron, onClick = { session.open(MAIL_PROGRAMS_PATH) })
    }
    NessiePageMargin {
        val browser = LocalUriHandler.current
        NessieLink(session.mail("mail.guide"), {
            if (session.active()) runCatching { browser.openUri("https://nessie.works/docs/connect") }
        })
    }
}

@Composable
internal fun MailNoAccounts(session: PageSession, actions: PageActions) {
    NessieEmptyState(
        session.mail("mail.emptyTitle"), message = session.mail("mail.noAccounts"), icon = NessieIconName.Mailboxes,
    ) { MailConnect(session, actions) }
}
