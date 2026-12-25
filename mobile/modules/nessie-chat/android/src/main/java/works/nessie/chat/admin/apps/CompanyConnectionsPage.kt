package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private data class CompanyAccounts(val organisation: List<JSONObject>, val team: List<JSONObject>)

/** What the company has connected for its agents: accounts, shared mailboxes and locked apps. */
@Composable
internal fun CompanyConnectionsPage(session: AdminSession) {
    var turn by remember { mutableIntStateOf(0) }
    var connecting by remember { mutableStateOf(false) }
    var connected by remember { mutableStateOf(false) }
    val teamId = session.viewer.teamId
    AdminScreen(
        session.page, session.adminText("operations.adminPages.companyConnections"), onRefresh = { turn++ },
    ) {
        if (!session.viewer.isOwnerOrAdmin) {
            CompanyAdminsOnly(session)
            return@AdminScreen
        }
        if (connected) {
            NessiePageMargin {
                NessieNotice(
                    session.adminText("settingsConnections.accountPage.mailboxConnectedNotice"),
                    tone = NessieTone.Success,
                )
            }
        }
        NessieSectionHeader(session.adminText("settingsConnections.accountPage.accountsTitle"))
        if (teamId.isNotEmpty()) {
            AppsProse(
                session.adminText(
                    "settingsConnections.accountPage.companySubtitle", "team" to session.viewer.teamName,
                ),
            )
        }
        AppsRead(
            session, "company-$turn",
            {
                val organisation = session.get("/api/v1/identity/accounts?scope=organisation").rows("accounts")
                val team = if (teamId.isEmpty()) {
                    emptyList()
                } else {
                    session.get("/api/v1/identity/accounts?scope=team:${adminQuery(teamId)}").rows("accounts")
                }
                CompanyAccounts(organisation, team)
            },
            session.adminText("settingsConnections.accountPage.accountsLoadError"),
        ) { data, _ ->
            CompanyAccountsContent(session, data) {
                connected = false
                connecting = true
            }
        }
        CompanyLockedApps(session, turn) { turn++ }
    }
    NessieSheet(
        session.adminText("mailConnections.setup.connectEmail"), connecting, { connecting = false },
        size = NessieSheetSize.Large,
    ) {
        ConnectMailboxFlow(
            session, scope = "team", teamId = teamId, onCancel = { connecting = false },
            onConnected = {
                connected = true
                turn++
            },
        )
    }
}

/** Who to ask, named only from the people of the selected team. */
@Composable
private fun CompanyAdminsOnly(session: AdminSession) {
    var contact by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        val people = try {
            session.envelope("/api/v1/identity/users").rows("data")
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            emptyList()
        }
        val names = people.filter {
            it.id != session.viewer.userId && it.isNull("deactivatedAt") && it.text("role") in listOf("owner", "admin")
        }.map { it.appsText("displayName") ?: it.text("email") }.filter { it.isNotEmpty() }.take(3)
        contact = if (names.isEmpty()) {
            session.adminText("settings.adminContact.askAnyone")
        } else {
            session.adminText("settings.adminContact.askNamed", "names" to names.joinToString(", "))
        }
    }
    NessiePageMargin {
        NessieNotice(
            listOfNotNull(
                session.adminText("settingsConnections.accountPage.companyConnectionsOnlyAdmins"), contact,
            ).joinToString(" "),
        )
    }
}

@Composable
private fun CompanyAccountsContent(session: AdminSession, data: CompanyAccounts, onConnect: () -> Unit) {
    val teamId = session.viewer.teamId
    AppsStack {
        if (data.team.isEmpty() && data.organisation.isEmpty()) {
            NessieEmptyState(
                session.adminText("settingsConnections.accountPage.companyEmpty"),
                icon = NessieIconName.Connections,
            )
        } else {
            AccountRows(session, data.team + data.organisation)
        }
        if (teamId.isNotEmpty()) {
            NessieSection {
                NessieListRow(
                    session.adminText(
                        "settingsConnections.accountPage.sharedMailboxesFor", "team" to session.viewer.teamName,
                    ),
                    subtitle = session.adminText("settingsConnections.accountPage.sharedMailboxDescription"),
                    titleLines = 2, subtitleLines = 8,
                )
            }
            AppsAction(session.adminText("mailConnections.setup.connectEmail"), onClick = onConnect)
        }
        // A level without its own browser account still sets its home page here.
        val levels = mutableListOf<AppsBrowserLevel>()
        if (data.organisation.none { it.text("kind") == "browser" }) {
            levels.add(
                AppsBrowserLevel(
                    "organization",
                    label = session.adminText("settingsConnections.accountPage.homepageOrganisation"),
                ),
            )
        }
        if (teamId.isNotEmpty() && data.team.none { it.text("kind") == "browser" }) {
            levels.add(
                AppsBrowserLevel(
                    "team", teamId,
                    session.adminText(
                        "settingsConnections.accountPage.homepageTeam", "team" to session.viewer.teamName,
                    ),
                ),
            )
        }
        if (levels.isNotEmpty()) AppsBrowserHome(session, levels)
    }
}

/** Every app held by a lock, with the locks the viewer may lift. */
@Composable
private fun CompanyLockedApps(session: AdminSession, turn: Int, onChanged: () -> Unit) {
    var names by remember { mutableStateOf(emptyMap<String, String>()) }
    val write = rememberAppsWrite(session)
    LaunchedEffect(Unit) { names = AppLockCopy.names(session) }
    NessieSectionHeader(session.adminText("apps.locks.list.title"))
    AppsProse(session.adminText("apps.locks.list.description"))
    AppsFailure(write.failure)
    AppsRead(
        session, "locked-$turn", { session.get("/api/v1/integrations/apps?locked=true") },
        session.adminText("apps.locks.list.loadError"),
    ) { data, _ ->
        val apps = data.rows("apps")
        AppsStack {
            if (apps.isEmpty()) {
                NessieSection {
                    NessieListRow(
                        session.adminText("apps.catalogue.browseAll"),
                        subtitle = session.adminText("apps.locks.list.empty"),
                        accessory = NessieRowAccessory.Chevron, subtitleLines = 4,
                        onClick = { session.open("/admin/apps?tier=all") },
                    )
                }
            }
            apps.forEach { app ->
                key(app.id) {
                    val count = app.optInt("connectionCount")
                    val lines = app.rows("locks").map { AppLockCopy.sentence(session, it, names) } +
                        if (count > 0) {
                            listOf(session.adminPlural("apps.locks.accountsConnected", count))
                        } else {
                            emptyList()
                        }
                    NessieSection {
                        NessieListRow(
                            app.text("displayName"), subtitle = lines.joinToString("\n"),
                            accessory = NessieRowAccessory.Chevron, subtitleLines = 10,
                            onClick = { session.open(AppsCard.path(app)) },
                        )
                    }
                    AppLockCopy.heldScopes(app).forEach { scope ->
                        NessiePageMargin {
                            NessieNotice(
                                AppLockCopy.held(session, app, scope),
                                title = AppLockCopy.action(session, scope, true),
                            )
                        }
                    }
                    AppLockCopy.scopes(app).filter { AppLockCopy.locked(app, it) }.forEach { scope ->
                        AppsAction(AppLockCopy.action(session, scope, true), disabled = write.busy) {
                            val failed = session.adminText(
                                "apps.locks.unlockError", "name" to app.text("displayName"),
                            )
                            write.run(failed) {
                                session.post(
                                    "/api/v1/integrations/mcp/catalog/${segment(app.id)}/unlock",
                                    appsBody("scope" to scope),
                                )
                                onChanged()
                            }
                        }
                    }
                }
            }
        }
    }
}
