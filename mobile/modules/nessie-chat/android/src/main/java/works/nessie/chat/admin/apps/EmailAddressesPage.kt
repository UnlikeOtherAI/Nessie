package works.nessie.chat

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

/** The team's email addresses, the viewer's own, and the company's signatures. */
@Composable
internal fun EmailAddressesPage(session: AdminSession) {
    var tab by remember {
        mutableStateOf(if (session.query["tab"] == "signature") "signature" else "addresses")
    }
    var catalogManagesTeam by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    var connecting by remember { mutableStateOf(false) }
    val admin = session.viewer.isOwnerOrAdmin
    val canManage = admin && session.viewer.teamId.isNotEmpty()
    val showsSignatures = admin || catalogManagesTeam

    LaunchedEffect(Unit) {
        catalogManagesTeam = try {
            session.get("/api/v1/comms/email-signature/catalog").optBoolean("canManageTeam")
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            false
        }
    }

    AdminScreen(
        session.page, session.adminText("settingsConnections.emailAddresses.title"), onRefresh = { turn++ },
    ) {
        if (canManage && session.viewer.teamName.isNotEmpty()) {
            AppsProse(
                session.adminText(
                    "settingsConnections.emailAddresses.subtitle", "team" to session.viewer.teamName,
                ),
            )
        }
        if (showsSignatures) {
            NessieTabStrip(
                tab, { tab = it },
                listOf(
                    NessieTab(
                        "addresses", session.adminText("settingsConnections.emailAddresses.tabs.addresses"),
                    ),
                    NessieTab(
                        "signature", session.adminText("settingsConnections.emailAddresses.tabs.signature"),
                    ),
                ),
            )
        }
        if (showsSignatures && tab == "signature") {
            CompanySignaturePanel(session)
        } else {
            EmailAddressList(session, canManage, turn) { connecting = true }
        }
    }

    NessieSheet(
        session.adminText("mailConnections.mail.connectOwn"), connecting, { connecting = false },
        size = NessieSheetSize.Large,
    ) {
        PersonalMailboxSheet(session) {
            connecting = false
            turn++
        }
    }
}

/** The team's mail accounts, when the viewer manages them, then their own. */
private suspend fun emailAccounts(session: AdminSession, canManage: Boolean): List<JSONObject> {
    val all = mutableListOf<JSONObject>()
    if (canManage) {
        val scope = adminQuery(session.viewer.teamId)
        all += session.get("/api/v1/identity/accounts?scope=team:$scope").rows("accounts")
    }
    all += session.get("/api/v1/identity/accounts?scope=me").rows("accounts")
    return all.filter { it.text("purpose") == "mail" && it.text("kind") in listOf("mailbox", "comms") }
}

@Composable
private fun EmailAddressList(
    session: AdminSession, canManage: Boolean, turn: Int, onConnectPersonal: () -> Unit,
) {
    if (canManage) {
        AppsAction(
            session.adminText("settingsConnections.emailAddresses.add"), variant = NessieButtonVariant.Primary,
        ) { session.open("/admin/email-addresses/new") }
    }
    AppsAction(
        session.adminText("settingsConnections.emailAddresses.connectPersonal"),
        variant = if (canManage) NessieButtonVariant.Secondary else NessieButtonVariant.Primary,
        onClick = onConnectPersonal,
    )
    AppsRead(
        session, "addresses-$turn", { emailAccounts(session, canManage) },
        session.adminText("settingsConnections.emailAddresses.loadError"),
    ) { accounts, _ ->
        if (accounts.isEmpty()) {
            NessieEmptyState(
                if (canManage) session.adminText("settingsConnections.emailAddresses.empty")
                else session.adminText("settingsConnections.page.emailEmpty"),
                icon = NessieIconName.Mail,
            )
        } else {
            AccountRows(session, accounts) { "/admin/email-addresses/${segment(it.id)}" }
        }
    }
}

/** Where the viewer's own mail lives, then the sign-in or settings that provider needs. */
@Composable
private fun PersonalMailboxSheet(session: AdminSession, onClose: () -> Unit) {
    var provider by remember { mutableStateOf("") }
    AppsStack {
        when (provider) {
            "gmail" -> {
                AppsProse(session.adminText("mailConnections.connect.gmailTitle"), muted = false)
                AppsConsentPicker(session, "google")
                AppsAction(session.adminText("mailConnections.setup.back")) { provider = "" }
            }
            "icloud" -> ConnectMailboxFlow(
                session, scope = "user", initialProvider = "icloud", onCancel = onClose, onConnected = {},
            )
            "other" -> ConnectMailboxFlow(session, scope = "user", onCancel = onClose, onConnected = {})
            else -> PersonalMailboxChoices(session, { provider = it }, onClose)
        }
    }
}

@Composable
private fun PersonalMailboxChoices(session: AdminSession, onChoose: (String) -> Unit, onClose: () -> Unit) {
    AppsProse(session.adminText("mailConnections.connect.question"), muted = false)
    NessieSection {
        NessieListRow(
            session.adminText("mailConnections.mail.provider.gmail"),
            subtitle = session.adminText("mailConnections.connect.gmailHint"),
            accessory = NessieRowAccessory.Chevron, subtitleLines = 4, onClick = { onChoose("gmail") },
        )
        NessieListRow(
            session.adminText("mailConnections.mail.provider.icloud"),
            subtitle = session.adminText("mailConnections.setup.icloudNotice"),
            accessory = NessieRowAccessory.Chevron, subtitleLines = 4, onClick = { onChoose("icloud") },
        )
        NessieListRow(
            session.adminText("mailConnections.connect.other"),
            subtitle = session.adminText("mailConnections.connect.otherHint"),
            accessory = NessieRowAccessory.Chevron, subtitleLines = 4, onClick = { onChoose("other") },
        )
    }
    AppsAction(session.adminText("mailConnections.setup.cancel"), onClick = onClose)
}
