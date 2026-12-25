package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** The list a connected account was opened from. */
internal enum class ConnectedAccountSurface(val listPath: String) {
    Company("/admin/connections"),
    Email("/admin/email-addresses"),
}

/** The parts of an account that open in their own sheet. */
private enum class AccountPart { Agents, Check, Automation, Sync, Signature, Transfer }

private fun partTitle(session: AdminSession, part: AccountPart): String = when (part) {
    AccountPart.Agents -> session.adminText("settingsConnections.accountPage.agents")
    AccountPart.Check -> session.adminText("settingsConnections.accountPage.checkAccess")
    AccountPart.Automation -> session.adminText("settingsConnections.mailAutomation.title")
    AccountPart.Sync -> session.adminText("settingsConnections.mailSync.title")
    AccountPart.Signature -> session.adminText("emailSignatures.mailbox.title")
    AccountPart.Transfer -> session.adminText("settingsConnections.mailboxTransfer.open")
}

private val JSONObject.accountKind: String get() = text("kind")
private val JSONObject.accountConnectionId: String get() = id.substringAfter(':', "")
private val JSONObject.accountIsGoogle: Boolean get() = accountKind == "comms" && text("service") == "google"
private val JSONObject.accountReadsMail: Boolean get() = "open_mail" in appsStrings("actions")

/** One connected account: its state, who may use it, what depends on it and its own controls. */
@Composable
internal fun ConnectedAccountPage(session: AdminSession, accountId: String, surface: ConnectedAccountSurface) {
    val id = remember(accountId) { Uri.decode(accountId) }
    var detail by remember(id) { mutableStateOf<JSONObject?>(null) }
    var missing by remember(id) { mutableStateOf(false) }
    var failure by remember(id) { mutableStateOf<String?>(null) }
    var canCheck by remember(id) { mutableStateOf(false) }
    var part by remember(id) { mutableStateOf<AccountPart?>(null) }
    var permissions by remember(id) { mutableStateOf(false) }
    var turn by remember(id) { mutableIntStateOf(0) }

    LaunchedEffect(id, turn) {
        failure = null
        if (':' !in id) {
            missing = true
            return@LaunchedEffect
        }
        try {
            val answer = session.get("/api/v1/identity/accounts/${segment(id)}")
            val account = answer.obj("account")
            val owner = account.obj("owner")
            val otherTeam = owner.text("kind") == "team" && owner.text("teamId") != session.viewer.teamId
            missing = account.id != id || otherTeam
            detail = if (missing) null else answer
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            if ((error as? PageFailure)?.code == "HTTP_404") {
                missing = true
            } else {
                failure = session.adminText("settingsConnections.accountPage.loadError")
            }
            return@LaunchedEffect
        }
        canCheck = try {
            session.get("/api/v1/identity/accounts/access-check-capability").optBoolean("allowed")
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            false
        }
    }

    val account = detail?.obj("account") ?: JSONObject()
    AdminScreen(
        session.page,
        account.appsText("label") ?: session.adminText("settingsConnections.accountPage.title"),
        onRefresh = { turn++ },
    ) {
        val message = failure
        val loaded = detail
        if (message != null) {
            NessieErrorState(message, layout = NessieStateLayout.Inline, onRetry = { turn++ })
        } else if (missing) {
            NessieEmptyState(
                session.adminText("settingsConnections.accountPage.notFound"), icon = NessieIconName.Connections,
            )
        } else if (loaded != null) {
            AccountHeader(session, account)
            AccountParts(session, account, canCheck) { part = it }
            AccountUsedInList(session, loaded.obj("usedIn"))
            val canShare = account.text("scope") == "person" &&
                (account.accountIsGoogle || (account.accountKind == "mailbox" && account.accountReadsMail))
            if (canShare) {
                AccountShareBlock(
                    session, account.accountConnectionId, if (account.accountIsGoogle) "gmail" else "mailbox",
                    onPermissions = { permissions = true },
                )
            }
            AccountControls(
                session, account, permissions, onPermissions = { permissions = it },
                onGone = { session.open(surface.listPath) },
            )
        } else {
            NessieSpinner()
        }
    }

    val open = part
    NessieSheet(
        open?.let { partTitle(session, it) }.orEmpty(), open != null, { part = null },
        size = NessieSheetSize.Large,
    ) {
        if (open != null) {
            AccountPartContent(session, open, id, account) { part = null }
        }
    }
}

@Composable
private fun AccountHeader(session: AdminSession, account: JSONObject) {
    val status = account.obj("status")
    val word = status.text("word")
    val line = appsJoin(account.appsText("detail"), AccountCopy.ownerLine(session, account))
    NessieSection {
        NessieListRow(
            account.text("serviceName"), subtitle = line.ifEmpty { null },
            accessory = NessieRowAccessory.Pill(AccountCopy.statusLabel(session, word), AccountCopy.tone(word)),
            subtitleLines = 4,
        )
    }
    if (word != "connected") {
        NessiePageMargin { NessieNotice(status.text("sentence"), tone = NessieTone.Warning) }
    }
}

@Composable
private fun AccountParts(
    session: AdminSession, account: JSONObject, canCheck: Boolean, onOpen: (AccountPart) -> Unit,
) {
    val kind = account.accountKind
    val google = account.accountIsGoogle
    val reader = account.accountReadsMail
    val isMail = account.text("purpose") == "mail" && (kind == "comms" || kind == "mailbox")
    NessieSection {
        if (isMail) {
            AccountPartRow(
                session, AccountPart.Automation, session.adminText("settingsConnections.mailAutomation.description"),
                onOpen,
            )
            AccountPartRow(
                session, AccountPart.Sync, session.adminText("settingsConnections.mailSync.description"), onOpen,
            )
            AccountPartRow(session, AccountPart.Signature, null, onOpen)
        }
        if (google && reader) AccountPartRow(session, AccountPart.Transfer, null, onOpen)
        if (reader && (google || kind == "mailbox")) {
            NessieListRow(
                session.adminText("settings.pairedAgents.mailDoorway.title"),
                subtitle = session.adminText("settings.pairedAgents.mailDoorway.mailbox"),
                accessory = NessieRowAccessory.Chevron, subtitleLines = 4,
                onClick = { session.open("/settings/security?tab=programs") },
            )
            NessieListRow(
                session.adminText("common.helpRail.guide"), accessory = NessieRowAccessory.Chevron,
                onClick = { session.openExternal("https://nessie.works/docs/connect") },
            )
        }
        AccountPartRow(session, AccountPart.Agents, AccountCopy.agentsSummary(session, account), onOpen)
        if (canCheck && account.obj("agents").text("rule") != "not_used") {
            AccountPartRow(
                session, AccountPart.Check,
                session.adminText("settingsConnections.accountPage.checkAccessDescription"), onOpen,
            )
        }
    }
}

@Composable
private fun AccountPartRow(
    session: AdminSession, part: AccountPart, detail: String?, onOpen: (AccountPart) -> Unit,
) {
    NessieListRow(
        partTitle(session, part), subtitle = detail, accessory = NessieRowAccessory.Chevron, subtitleLines = 4,
        onClick = { onOpen(part) },
    )
}

@Composable
private fun AccountPartContent(
    session: AdminSession, part: AccountPart, id: String, account: JSONObject, onClose: () -> Unit,
) {
    val source = account.accountConnectionId
    val address = account.text("label")
    when (part) {
        AccountPart.Agents -> AccountAgentsBlock(session, id)
        AccountPart.Check -> AccountCheckBlock(session, id)
        AccountPart.Automation -> AccountMailAutomation(session, id)
        AccountPart.Sync -> AccountMailSync(session, id)
        AccountPart.Signature -> AccountSignatureBlock(session, id, address) {
            onClose()
            session.open("/admin/email-addresses?tab=signature")
        }
        AccountPart.Transfer -> AccountGoogleTransfers(session, source, address)
    }
}

@Composable
private fun AccountControls(
    session: AdminSession, account: JSONObject, permissions: Boolean, onPermissions: (Boolean) -> Unit,
    onGone: () -> Unit,
) {
    val connectionId = account.accountConnectionId
    when (account.accountKind) {
        "comms" -> CommsAccountBlock(session, connectionId, permissions, onPermissions)
        "tickets" -> TicketsAccountBlock(session, connectionId, onGone)
        "ai-plan" -> AiPlanAccountBlock(session, connectionId, onGone)
        "mailbox" -> MailboxSettingsBlock(
            session, connectionId, account.obj("agents").optBoolean("canManage"), onGone,
        )
        "browser" -> AppsBrowserHome(session, listOf(accountBrowserLevel(account)))
        "app" -> NessieSection {
            NessieListRow(
                session.adminText(
                    "settingsConnections.accountPage.open", "name" to account.text("serviceName"),
                ),
                subtitle = session.adminText("settingsConnections.accountPage.connectedPersonal"),
                accessory = NessieRowAccessory.Chevron, subtitleLines = 4,
                onClick = { session.open("/admin/apps/${segment(account.text("service"))}?tab=accounts") },
            )
        }
    }
}

private fun accountBrowserLevel(account: JSONObject): AppsBrowserLevel {
    val scope = account.text("scope")
    val owner = account.obj("owner")
    return AppsBrowserLevel(
        scope = when (scope) {
            "person" -> "user"
            "team" -> "team"
            else -> "organization"
        },
        teamId = if (owner.text("kind") == "team") owner.text("teamId") else null,
    )
}
