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

/** `/settings/apps/:appId`: one app a person was asked to connect, for themselves only. */
@Composable
internal fun ConnectAppPage(session: AdminSession, slug: String) {
    var app by remember { mutableStateOf<JSONObject?>(null) }
    var failed by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    LaunchedEffect(slug, turn) {
        failed = false
        try {
            app = session.get("/api/v1/integrations/apps/${segment(slug)}")
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failed = true
        }
    }
    val shown = app
    AdminScreen(session.page, shown?.appsText("displayName") ?: session.adminText("apps.detail.app")) {
        if (shown != null) {
            ConnectAppContent(session, shown)
        } else if (failed) {
            NessieErrorState(
                session.adminText("apps.mandatory.loadError"), layout = NessieStateLayout.Inline,
                onRetry = { turn++ },
            )
        } else {
            NessieSpinner()
        }
    }
}

@Composable
private fun ConnectAppContent(session: AdminSession, app: JSONObject) {
    val action = AppsCard.action(session, app)
    val kind = action?.kind
    val builtin = app.text("distribution") == "builtin"
    val closed = app.appsBool("availableForNewConnections") == false
    val reason = AppsCard.unavailableReason(session, app)
    if (kind is AppsCardKind.Open && (app.appsText("integrationPath") != null || builtin)) {
        AppsAction(action.label, variant = NessieButtonVariant.Primary) { session.open(kind.target) }
    } else if (kind is AppsCardKind.Disabled) {
        NessiePageMargin { NessieNotice(kind.reason) }
    } else if (reason != null || closed || builtin) {
        NessiePageMargin {
            NessieNotice(reason ?: session.adminText("apps.catalog.unavailableForNewConnections"))
        }
    } else {
        AppConnectFlow(session, app, personalOnly = true) { session.back() }
    }
}
