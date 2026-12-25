package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Which list an account's page was opened from, so removing it goes back there. */
internal enum class AdminAccountHome { Google, Personal }

/** The parts of an account's page that open in their own sheet. */
internal enum class AdminAccountPart {
    Automation, Sync, Signature, Transfer, Agents, Check;

    fun title(session: AdminSession): String = when (this) {
        Automation -> session.adminText("settingsConnections.mailAutomation.title")
        Sync -> session.adminText("settingsConnections.mailSync.title")
        Signature -> session.adminText("emailSignatures.mailbox.title")
        Transfer -> session.adminText("settingsConnections.mailboxTransfer.open")
        Agents -> session.adminText("settingsConnections.accountPage.agents")
        Check -> session.adminText("settingsConnections.accountPage.checkAccess")
    }
}

/** What an account's own fields say about which parts its page has. */
internal class AdminAccountFacts(val account: JSONObject) {
    val id: String get() = account.id
    val recordId: String get() = adminAccountRawId(account.id)
    val kind: String get() = account.text("kind")
    val address: String get() = account.text("label")
    val google: Boolean get() = kind == "comms" && account.text("service") == "google"
    val mail: Boolean get() = account.text("purpose") == "mail" && (kind == "comms" || kind == "mailbox")
    val reader: Boolean get() {
        val actions = account.optJSONArray("actions") ?: return false
        return (0 until actions.length()).any { actions.optString(it) == "open_mail" }
    }
    val transfer: Boolean get() = google && reader
    val shareable: Boolean get() =
        account.text("scope") == "person" && (google || (kind == "mailbox" && reader))
}

private class AdminAccountOpened(val part: AdminAccountPart, val facts: AdminAccountFacts)

/** One connected account: its state, what uses it, which agents may, and its own controls. */
@Composable
internal fun AdminAccountDetailScreen(session: AdminSession, accountId: String, home: AdminAccountHome) {
    val actions = rememberActions()
    var opened by remember { mutableStateOf<AdminAccountOpened?>(null) }

    AdminScreen(
        session.page, session.adminText("settingsConnections.accountPage.title"),
        onRefresh = { actions.refresh() },
    ) {
        AdminPersonalLoad(
            session, "admin-account-$accountId", actions.version,
            load = {
                val detail = session.get("$ADMIN_ACCOUNTS_PATH/${segment(accountId)}")
                val check = try {
                    session.get("$ADMIN_ACCOUNTS_PATH/access-check-capability").optBoolean("allowed")
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    false
                }
                detail to check
            },
            failure = session.adminText("settingsConnections.accountPage.loadError"),
        ) { (detail, canCheck) ->
            val account = detail.obj("account")
            val facts = AdminAccountFacts(account)
            val owner = account.obj("owner")
            val visible = account.id == accountId &&
                (owner.text("kind") != "team" || owner.text("teamId") == session.viewer.teamId)
            if (!visible) {
                NessieEmptyState(session.adminText("settingsConnections.accountPage.notFound"))
            } else if (home == AdminAccountHome.Personal && facts.google) {
                NessieSpinner()
                LaunchedEffect(account.id) {
                    session.open(adminPersonalPath(session, "google/" + segment(account.id)))
                }
            } else {
                AdminAccountHeader(session, account)
                key(actions.version) { AdminAccountControls(session, facts, home) }
                AdminAccountParts(
                    session, facts,
                    canCheck = canCheck && account.obj("agents").text("rule") != "not_used",
                ) { opened = AdminAccountOpened(it, facts) }
                AdminAccountUsedIn(session, detail.obj("usedIn"))
            }
        }
    }
    NessieSheet(
        opened?.part?.title(session).orEmpty(), opened != null,
        {
            opened = null
            actions.refresh()
        },
        size = NessieSheetSize.Large,
    ) {
        opened?.let { current ->
            AdminAccountPartSheet(session, current.part, current.facts) {
                opened = null
                actions.refresh()
            }
        }
    }
}

@Composable
private fun AdminAccountHeader(session: AdminSession, account: JSONObject) {
    val status = account.obj("status")
    NessieSectionHeader(account.text("label"))
    NessieSection {
        NessieListRow(
            account.text("serviceName"),
            subtitle = listOf(account.text("detail"), adminAccountOwner(session, account))
                .filter { it.isNotEmpty() }.joinToString(" · "),
            meta = adminAccountStatusWord(session, status.text("word")), subtitleLines = 4)
    }
    if (status.text("word") != "connected" && status.text("sentence").isNotEmpty()) {
        NessiePageMargin { NessieNotice(status.text("sentence"), tone = NessieTone.Warning) }
    }
}
