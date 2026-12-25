package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The AI tab: personal plans linked with a key or a sign-in, then the plans and models a person's own
 * computers serve.
 */
@Composable
internal fun AdminAccountsPlans(session: AdminSession, parent: PageActions) {
    var linking by remember { mutableStateOf<JSONObject?>(null) }
    NessieSectionHeader(session.adminText("settingsConnections.subscription.title"))
    AdminPersonalHint(session.adminText("settingsConnections.subscription.description"))
    AdminPersonalLoad(
        session, "admin-plan-providers", 0,
        load = { session.get("$ADMIN_SUBSCRIPTION_PATH/providers") },
        failure = session.adminText("settingsConnections.subscription.loadError"),
    ) { data ->
        if (data.optBoolean("available")) {
            NessieSection {
                data.rows("providers").forEach { provider ->
                    key(provider.text("key")) {
                        NessieListRow(
                            session.adminText(
                                "settingsConnections.subscription.linkProvider",
                                "provider" to provider.text("displayName")),
                            leading = NessieRowLeading.Icon(NessieIconName.Plus),
                            onClick = { linking = provider })
                    }
                }
            }
        } else {
            NessieEmptyState(
                session.adminText("settingsConnections.subscription.notAvailable"),
                message = session.adminText("settingsConnections.subscription.vaultNotice"))
        }
    }
    AdminAccountsList(session, parent.version, "ai")
    AdminInferenceHosts(session, "chatgpt")
    AdminInferenceHosts(session, "local_weights")
    NessieSheet(
        session.adminText(
            "settingsConnections.subscription.linkTitle",
            "provider" to linking?.text("displayName").orEmpty()),
        linking != null, { linking = null }, size = NessieSheetSize.Large,
    ) {
        linking?.let { provider ->
            AdminPlanLink(session, provider) {
                linking = null
                parent.refresh()
            }
        }
    }
}
