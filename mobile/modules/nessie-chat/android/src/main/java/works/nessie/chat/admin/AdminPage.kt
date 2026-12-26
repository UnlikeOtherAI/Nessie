package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*

/**
 * Top-level native Admin & Settings host on Android. Loads `/api/auth/me` once per route/grant,
 * enforces super-admin gating, and dispatches to the matching native domain router.
 */
@Composable
internal fun AdminPage(session: PageSession) {
    val route = remember(session.route.address, session.route.intent) {
        AdminRoute.parse(session.route.intent ?: session.route.address)
    }
    if (route == null) {
        LaunchedEffect(session.route.owner) { session.emit("open-or-missing") }
        return
    }
    var viewer by remember(session.route.owner, LocalGrantRevision.current) { mutableStateOf<AdminViewer?>(null) }
    var loadError by remember(session.route.owner, LocalGrantRevision.current) { mutableStateOf<String?>(null) }
    var attempt by remember(session.route.owner) { mutableIntStateOf(0) }

    LaunchedEffect(session.route.owner, LocalGrantRevision.current, attempt) {
        loadError = null
        try {
            viewer = AdminViewer(session.get("/api/auth/me"))
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            val detail = (error as? PageFailure)?.detail?.text("message").orEmpty()
                .ifEmpty { (error as? PageFailure)?.detail?.obj("error")?.text("message").orEmpty() }
            loadError = detail.ifEmpty { session.adminText("common.forms.actionFailed") }
        }
    }

    val currentViewer = viewer
    when {
        loadError != null -> AdminScreen(session, session.adminText("common.loading")) {
            NessieErrorState(loadError.orEmpty(), onRetry = { attempt++ })
        }
        currentViewer == null -> AdminScreen(session, session.adminText("common.loading")) {
            NessieSpinner()
        }
        route.isSuperAdminOnly && !currentViewer.superAdmin -> {
            val copy = route.restrictedCopy
            AdminScreen(session, session.adminText(copy.titleKey)) {
                NessieEmptyState(
                    session.adminText(copy.messageKey),
                    message = copy.detailKey?.let { session.adminText(it) },
                )
            }
        }
        else -> {
            val admin = remember(session, route, currentViewer) { AdminSession(session, route, currentViewer) }
            when (route.domain) {
                AdminDomain.Personal -> AdminPersonalRouter(admin)
                AdminDomain.Agents -> AdminAgentsRouter(admin)
                AdminDomain.Store -> AdminStoreRouter(admin)
                AdminDomain.Apps -> AdminAppsRouter(admin)
                AdminDomain.Computers -> AdminComputersRouter(admin)
                AdminDomain.Automations -> AdminAutomationsRouter(admin)
                AdminDomain.Organisation -> AdminOrgRouter(admin)
                AdminDomain.Advanced -> AdminAdvancedRouter(admin)
            }
        }
    }
}
