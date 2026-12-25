package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** A linked AI plan: its models, re-linking and disconnecting. */
@Composable
internal fun AdminAccountPlan(session: AdminSession, subscriptionId: String, gone: () -> Unit) {
    val actions = rememberActions()
    AdminPersonalLoad(
        session, "admin-plan-$subscriptionId", actions.version,
        load = {
            val subscriptions = adminPersonalList(session, ADMIN_SUBSCRIPTION_PATH)
            val providers = try {
                session.get("$ADMIN_SUBSCRIPTION_PATH/providers").rows("providers")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                emptyList()
            }
            subscriptions to providers
        },
        failure = session.adminText("settingsConnections.accountPage.loadError"),
    ) { (subscriptions, providers) ->
        val subscription = subscriptions.firstOrNull { it.id == subscriptionId }
        if (subscription != null) {
            val provider = providers.firstOrNull { it.text("key") == subscription.text("provider") }
            AdminPlanModels(session, subscription)
            AdminPlanControls(session, subscription, provider, actions, gone)
        }
    }
    AdminPersonalProblem(actions.error)
}

@Composable
private fun AdminPlanControls(
    session: AdminSession, subscription: JSONObject, provider: JSONObject?, actions: PageActions,
    gone: () -> Unit,
) {
    var linking by remember { mutableStateOf(false) }
    var disconnecting by remember { mutableStateOf(false) }
    val path = "$ADMIN_SUBSCRIPTION_PATH/${segment(subscription.id)}"

    AdminPersonalButtons {
        NessieButton(
            session.adminText("settingsConnections.subscription.refreshModels"),
            { actions.adminSave(session) { session.post("$path/models/refresh") } },
            icon = NessieIconName.Refresh, isLoading = actions.busy != null,
            enabled = subscription.text("status") == "active")
        if (provider != null) {
            NessieButton(
                session.adminText("settingsConnections.subscription.link"), { linking = true },
                icon = NessieIconName.Key)
        }
        NessieButton(
            session.adminText("settingsConnections.subscription.disconnect"), { disconnecting = true },
            destructive = true)
    }
    NessieConfirm(
        disconnecting,
        session.adminText(
            "settingsConnections.subscription.disconnectTitle",
            "provider" to subscription.text("displayName")),
        session.adminText("settingsConnections.subscription.disconnect"), session.adminText("common.cancel"),
        onConfirm = {
            disconnecting = false
            actions.adminSave(session, reload = false) {
                session.delete(path)
                gone()
            }
        },
        onDismiss = { disconnecting = false },
        message = session.adminText("settingsConnections.subscription.disconnectBody"),
    )
    NessieSheet(
        session.adminText(
            "settingsConnections.subscription.linkTitle",
            "provider" to provider?.text("displayName").orEmpty()),
        linking, { linking = false }, size = NessieSheetSize.Large,
    ) {
        if (provider != null) {
            AdminPlanLink(session, provider, subscription.id) {
                linking = false
                actions.refresh()
            }
        }
    }
}

@Composable
private fun AdminPlanModels(session: AdminSession, subscription: JSONObject) {
    val models = subscription.rows("models")
    val error = subscription.text("error")
    NessieSectionHeader(session.adminText("settingsConnections.subscription.models"))
    AdminPersonalHint(session.adminText("settingsConnections.subscription.listingNotice"))
    if (error.isNotEmpty()) {
        NessiePageMargin { NessieNotice(error, tone = NessieTone.Danger) }
    } else if (models.isEmpty()) {
        NessieEmptyState(session.adminText("settingsConnections.subscription.noModels"))
    }
    if (models.isNotEmpty()) {
        NessieSection {
            models.forEach { model ->
                val availability = when (model.text("availability")) {
                    "listed" -> session.adminText("settingsConnections.subscription.modelListed")
                    "unavailable" -> session.adminText("settingsConnections.subscription.modelUnavailable")
                    else -> session.adminText("settingsConnections.subscription.modelUnverified")
                }
                val detail = listOf(
                    model.text("model"), availability, model.text("description"), model.text("accessReason"),
                ).filter { it.isNotEmpty() }.joinToString("\n")
                NessieListRow(model.text("displayName"), subtitle = detail, subtitleLines = 8)
            }
        }
    }
}
