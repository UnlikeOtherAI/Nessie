package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private val adminAccountTabs = listOf("mail", "chat", "tickets", "browsers", "ai", "apps")

private fun adminAccountTabName(session: AdminSession, tab: String): String = when (tab) {
    "chat" -> session.adminText("settingsConnections.page.chatTab")
    "tickets" -> session.adminText("settingsConnections.page.toolsTab")
    "browsers" -> session.adminText("settingsConnections.page.browsersTab")
    "ai" -> session.adminText("settingsConnections.page.inferenceTab")
    "apps" -> session.adminText("settingsConnections.page.appsTab")
    else -> session.adminText("settingsConnections.page.emailTab")
}

private fun adminAccountTabHint(session: AdminSession, tab: String): String = when (tab) {
    "chat" -> session.adminText("settingsConnections.page.chatDescription")
    "tickets" -> session.adminText("settingsConnections.page.ticketsDescription")
    "browsers" -> session.adminText("settingsConnections.page.browsersDescription")
    "ai" -> session.adminText("settingsConnections.page.inferenceDescription")
    "apps" -> session.adminText("settingsConnections.page.appsDescription")
    else -> session.adminText("settingsConnections.page.emailDescription")
}

/** `/settings/accounts`: everything the person connected for themselves, one tab per purpose. */
@Composable
internal fun AdminAccountsScreen(session: AdminSession) {
    val actions = rememberActions()
    var chosenTab by remember { mutableStateOf<String?>(null) }
    val wanted = chosenTab ?: session.query["tab"] ?: "mail"
    val tab = if (wanted in adminAccountTabs) wanted else "mail"

    if (session.query["connected"] == "google" || session.query["provider"] == "google") {
        LaunchedEffect(session.route.path) {
            session.open(adminPersonalPath(session, "google?connected=google"))
        }
    }
    AdminScreen(
        session.page, session.adminText("settingsConnections.page.title"), onRefresh = { actions.refresh() },
    ) {
        NessieTabStrip(
            tab, { chosenTab = it },
            adminAccountTabs.map { NessieTab(it, adminAccountTabName(session, it)) })
        AdminPersonalHint(adminAccountTabHint(session, tab))
        when (tab) {
            "tickets" -> AdminAccountsTickets(session, actions)
            "browsers" -> AdminAccountsBrowsers(session, actions.version)
            "ai" -> AdminAccountsPlans(session, actions)
            "chat" -> AdminAccountsChat(session, actions)
            "apps" -> {
                AdminAccountsList(session, actions.version, "apps")
                NessieSection {
                    NessieListRow(
                        session.adminText("settingsConnections.page.browseApps"),
                        subtitle = session.adminText("settingsConnections.page.browseAppsText"),
                        accessory = NessieRowAccessory.Chevron, onClick = { session.open("/admin/apps") })
                }
            }
            else -> AdminAccountsMail(session, actions)
        }
    }
}

private fun adminPurposeAccounts(data: JSONObject, purpose: String): List<JSONObject> =
    data.rows("accounts").filter {
        it.text("purpose") == purpose && !(it.text("kind") == "comms" && it.text("service") == "google")
    }

/** The accounts of one purpose, as the shared account rows, a page at a time. */
@Composable
internal fun AdminAccountsList(session: AdminSession, parentVersion: Int, purpose: String) {
    var page by remember(purpose) { mutableIntStateOf(1) }
    AdminPersonalLoad(
        session, "admin-accounts-$purpose", parentVersion,
        load = { adminPurposeAccounts(session.get("$ADMIN_ACCOUNTS_PATH?scope=me"), purpose) },
        failure = session.adminText("settingsConnections.page.accountListError"),
    ) { rows ->
        if (rows.isEmpty()) {
            NessieEmptyState(
                when (purpose) {
                    "chat" -> session.adminText("settingsConnections.page.slackEmpty")
                    "apps" -> session.adminText("settingsConnections.page.appsEmpty")
                    "tickets" -> session.adminText("settingsConnections.projectTools.emptyTitle")
                    "ai" -> session.adminText("settingsConnections.subscription.noneTitle")
                    else -> session.adminText("settingsConnections.page.emailEmpty")
                },
                message = when (purpose) {
                    "tickets" -> session.adminText("settingsConnections.projectTools.emptyBody")
                    "ai" -> session.adminText("settingsConnections.subscription.noneBody")
                    else -> null
                })
        } else {
            NessieSection {
                adminPersonalSlice(rows, page).forEach { account ->
                    key(account.id) { AdminAccountRow(session, account) }
                }
            }
            AdminPager(session, page, adminPersonalPages(rows.size), onPage = { page = it })
        }
    }
}

/** The chat tab: Slack accounts, and the sign-in that adds one. */
@Composable
private fun AdminAccountsChat(session: AdminSession, parent: PageActions) {
    val actions = rememberActions()
    val host = LocalClientsAccountAuthorization.current
    AdminPersonalButtons {
        NessieButton(
            session.adminText("settingsConnections.page.connectSlackAction"),
            {
                if (host != null) {
                    actions.adminSave(
                        session, failure = session.adminText("settingsConnections.page.slackConnectFailed"),
                        reload = false,
                    ) {
                        if (adminAuthorizeConsent(session, host, "slack", emptyList())) parent.refresh()
                    }
                }
            },
            variant = NessieButtonVariant.Primary, isLoading = actions.busy != null)
    }
    AdminPersonalProblem(actions.error)
    AdminAccountsList(session, parent.version, "chat")
}

/** The mail tab: mailboxes, connecting one, and what the team sees of the person's calendar. */
@Composable
private fun AdminAccountsMail(session: AdminSession, parent: PageActions) {
    var connecting by remember { mutableStateOf(false) }
    AdminGmailTransfers(session) { parent.refresh() }
    AdminPersonalButtons {
        NessieButton(
            session.adminText("settingsConnections.page.connectMailboxAction"), { connecting = true },
            icon = NessieIconName.Plus, variant = NessieButtonVariant.Primary)
        NessieButton(session.adminText("settingsConnections.googlePage.manage"), {
            session.open(adminPersonalPath(session, "google"))
        })
    }
    AdminAccountsList(session, parent.version, "mail")
    AdminAccountsCalendarAccess(session)
    AdminAccountsCalendar(session)
    NessieSheet(
        session.adminText("settingsConnections.page.connectMailboxAction"), connecting, { connecting = false },
        size = NessieSheetSize.Large,
    ) {
        MailboxConnectForm(session.page, connected = { record ->
            connecting = false
            parent.refresh()
            session.open(adminPersonalPath(session, "accounts/" + segment("mailbox:" + record.id)))
        })
    }
}
