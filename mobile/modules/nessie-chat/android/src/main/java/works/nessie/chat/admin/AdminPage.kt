package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*

/**
 * Top-level native Admin & Settings host on Android. Enforces super-admin gating and dispatches to the matching
 * native domain router. It opens on what `/api/auth/me` last said and asks again behind the page: a screen waits for
 * that answer, or fails with it, only when there is none yet.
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
    val generation = session.route.generation
    // Kept while a renewed sign-in asks again, or what is typed on the page would go with it.
    var viewer by remember(session.route.owner) { mutableStateOf(PageReadCache.adminViewer(generation)) }
    var loadError by remember(session.route.owner) { mutableStateOf<String?>(null) }
    var attempt by remember(session.route.owner) { mutableIntStateOf(0) }

    LaunchedEffect(session.route.owner, LocalGrantRevision.current, attempt) {
        loadError = null
        try {
            val next = AdminViewer.of(session.get("/api/auth/me"))
            PageReadCache.remember(next, generation)
            if (viewer?.saysTheSame(next) != true) viewer = next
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
        // The page's own title comes with its screen, which needs the answer first.
        currentViewer == null -> AdminScreen(
            session,
            if (route.pathname.startsWith("/settings")) session.copy("Your settings")
            else session.adminText("shell.navigation.admin"),
        ) {
            val failure = loadError
            if (failure == null) NessieSpinner() else NessieErrorState(failure, onRetry = { attempt++ })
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
