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

/** `/admin/apps/integrations/:slug`: one service, how to sign in to it and every way to connect it. */
@Composable
internal fun IntegrationDetailPage(session: AdminSession, slug: String) {
    var turn by remember { mutableIntStateOf(0) }
    val integration = AppsIntegration.find(slug)
    AdminScreen(
        session.page,
        integration?.name(session) ?: session.adminText("settingsConnections.integrations.integration"),
        onRefresh = { turn++ },
    ) {
        if (integration != null) {
            key(turn) { IntegrationDetail(session, integration) }
        } else {
            NessieEmptyState(
                session.adminText("settingsConnections.integrations.notFound"),
                message = session.adminText("settingsConnections.integrations.renamed"), icon = NessieIconName.Search,
            )
            AppsAction(
                session.adminText("settingsConnections.integrations.browseApps"),
                variant = NessieButtonVariant.Primary,
            ) { session.open("/admin/apps") }
        }
    }
}

/** The body of a known integration. */
@Composable
private fun IntegrationDetail(session: AdminSession, integration: AppsIntegration) {
    var accounts by remember { mutableStateOf(emptyList<JSONObject>()) }
    var accountsRead by remember { mutableStateOf(false) }
    var accountsFailed by remember { mutableStateOf(false) }
    var slackPosting by remember { mutableStateOf(false) }
    var addingAnother by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    val slug = integration.slug
    val connected = accounts.any { it.text("kind") == "comms" && it.text("service") == "microsoft" }
    LaunchedEffect(turn) {
        if (slug == "slack") {
            try {
                slackPosting = session.get("/api/v1/comms/providers").optBoolean("slackPosting")
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                slackPosting = false
            }
        }
        if (!integration.hasAccounts) return@LaunchedEffect
        accountsFailed = false
        try {
            var list = session.get("/api/v1/identity/accounts?scope=me").rows("accounts")
            // The company's own cloud browser account is an owner's or admin's to see.
            if (slug == "cloud-browser" && session.viewer.isOwnerOrAdmin) {
                list = list + session.get("/api/v1/identity/accounts?scope=organisation").rows("accounts")
            }
            accounts = list.filter { it.text("integration") == slug }
            accountsRead = true
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            accountsFailed = true
        }
    }
    AppsStack {
        NessieSection {
            NessieListRow(
                session.adminText("settingsConnections.integrations.purpose.${integration.purpose}"),
                subtitle = integration.about(session, slackPosting), subtitleLines = 10,
            )
        }
        when {
            slug == "google-workspace" -> AppsAction(
                session.adminText("settingsConnections.googlePage.manage"), variant = NessieButtonVariant.Primary,
            ) { session.open("/admin/personal/google") }
            slug == "microsoft-365" -> {
                NessieSection {
                    NessieListRow(
                        session.adminText("settingsConnections.integrations.signInMicrosoft"),
                        subtitle = if (connected && !addingAnother) {
                            session.adminText("settingsConnections.microsoftPage.manageBelow")
                        } else {
                            session.adminText("settingsConnections.microsoftPage.description")
                        },
                        subtitleLines = 8,
                    )
                }
                if (connected && !addingAnother) {
                    AppsAction(session.adminText("settingsConnections.microsoftPage.connectAnother")) {
                        addingAnother = true
                    }
                }
            }
            slug == "slack" -> IntegrationSlackSignIn(session)
            integration.tickets -> IntegrationTicketSignIn(session, slug, integration.name(session))
        }
        if (integration.hasAccounts) {
            if (accountsFailed) {
                NessieErrorState(
                    session.adminText("settingsConnections.page.accountListError"),
                    layout = NessieStateLayout.Inline, onRetry = { turn++ },
                )
            } else if (!accountsRead) {
                NessieSpinner()
            } else if (accounts.isEmpty()) {
                NessieEmptyState(
                    session.adminText(
                        "settingsConnections.integrations.noAccounts", "service" to integration.name(session),
                    ),
                    icon = NessieIconName.Connections,
                )
            } else {
                NessieSectionHeader(session.adminText("settingsConnections.integrations.accounts"))
                AccountRows(session, accounts)
            }
        }
        NessieSection(title = session.adminText("settingsConnections.integrations.waysTitle")) {
            integration.ways.forEach { way ->
                val path = way.path
                val open: (() -> Unit)? = if (path == null) null else ({ session.open(path) })
                NessieListRow(
                    session.adminText("settingsConnections.integrations.for.${way.scope}"),
                    subtitle = integration.sentence(session, way.scope),
                    accessory = if (path == null) null else NessieRowAccessory.Chevron, subtitleLines = 8,
                    onClick = open,
                )
            }
        }
        integration.communityNote(session)?.let { NessiePageMargin { NessieNotice(it) } }
        when (slug) {
            "microsoft-365" -> if (addingAnother || (!connected && accountsRead)) {
                AppsConsentPicker(session, "microsoft")
            }
            "local-ai" -> AppsLocalModels(session)
            "deep-water" -> {
                NessieSectionHeader(session.adminText("settingsConnections.integrations.enableForTeam"))
                AppResearchBlock(session)
            }
            "memory" -> IntegrationMemory(session)
            "cloud-browser" -> if (accountsRead && accounts.none { it.text("scope") == "person" }) {
                AppsBrowserHome(session, listOf(AppsBrowserLevel("user", session.viewer.teamId)))
            }
        }
    }
}
