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

/** A personal AI plan: the models it lists, linking it again and disconnecting it. */
@Composable
internal fun AiPlanAccountBlock(session: AdminSession, subscriptionId: String, onGone: () -> Unit) {
    var providers by remember { mutableStateOf(emptyList<JSONObject>()) }
    var turn by remember { mutableIntStateOf(0) }

    LaunchedEffect(Unit) {
        providers = try {
            session.get("/api/v1/inference/model-subscriptions/providers").rows("providers")
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            emptyList()
        }
    }
    AppsRead(
        session, "plan-$subscriptionId-$turn",
        { session.envelope("/api/v1/inference/model-subscriptions").rows("data") },
        session.adminText("settingsConnections.accountPage.loadError"),
    ) { rows, _ ->
        rows.firstOrNull { it.id == subscriptionId }?.let { row ->
            val provider = providers.firstOrNull { it.text("key") == row.text("provider") }
            AiPlanControls(session, subscriptionId, row, provider, onGone) { turn++ }
        }
    }
}

private fun aiPlanAvailability(session: AdminSession, word: String): String = when (word) {
    "listed" -> session.adminText("settingsConnections.subscription.modelListed")
    "unavailable" -> session.adminText("settingsConnections.subscription.modelUnavailable")
    else -> session.adminText("settingsConnections.subscription.modelUnverified")
}

@Composable
private fun AiPlanControls(
    session: AdminSession, subscriptionId: String, row: JSONObject, provider: JSONObject?, onGone: () -> Unit,
    onChanged: () -> Unit,
) {
    var linking by remember { mutableStateOf(false) }
    var disconnecting by remember { mutableStateOf(false) }
    val write = rememberAppsWrite(session)
    val path = "/api/v1/inference/model-subscriptions/${segment(subscriptionId)}"
    val disconnect = session.adminText("settingsConnections.subscription.disconnect")
    val oauth = provider?.text("authStrategy") == "oauth_device"

    AppsStack {
        AiPlanModels(session, row)
        AppsFailure(write.failure)
        AppsAction(
            if (write.busy) session.adminText("settingsConnections.subscription.refreshingModels")
            else session.adminText("settingsConnections.subscription.refreshModels"),
            disabled = write.busy || row.text("status") != "active",
        ) {
            write.run(session.adminText("common.forms.actionFailed")) {
                session.post("$path/models/refresh")
                onChanged()
            }
        }
        if (provider != null) {
            AppsAction(
                session.adminText("settingsConnections.subscription.link"), variant = NessieButtonVariant.Primary,
            ) { linking = true }
        }
        AppsAction(disconnect, destructive = true, disabled = write.busy) { disconnecting = true }
    }
    NessieConfirm(
        disconnecting,
        session.adminText(
            "settingsConnections.subscription.disconnectTitle", "provider" to row.text("displayName"),
        ),
        confirmTitle = disconnect,
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = {
            write.run(session.adminText("common.forms.actionFailed")) {
                session.delete(path)
                onGone()
            }
        },
        onDismiss = { disconnecting = false },
        message = session.adminText("settingsConnections.subscription.disconnectBody"),
    )
    val name = provider?.text("displayName").orEmpty()
    NessieSheet(
        if (oauth) session.adminText("settingsConnections.device.title", "provider" to name)
        else session.adminText("settingsConnections.subscription.linkTitle", "provider" to name),
        linking && provider != null, { linking = false },
    ) {
        if (provider != null) {
            val finished = {
                linking = false
                onChanged()
            }
            if (oauth) {
                AiPlanDeviceSignIn(session, provider, subscriptionId, finished)
            } else {
                AiPlanKeyForm(session, provider, subscriptionId, finished)
            }
        }
    }
}

@Composable
private fun AiPlanModels(session: AdminSession, row: JSONObject) {
    val models = row.rows("models")
    val error = row.appsText("error")
    NessieSectionHeader(session.adminText("settingsConnections.subscription.models"))
    AppsProse(session.adminText("settingsConnections.subscription.listingNotice"))
    if (error != null) {
        NessiePageMargin { NessieNotice(error, tone = NessieTone.Danger) }
    } else if (models.isEmpty()) {
        AppsProse(session.adminText("settingsConnections.subscription.noModels"))
    }
    if (models.isNotEmpty()) {
        NessieSection {
            models.forEachIndexed { index, model ->
                key(index) {
                    val lines = listOf(
                        model.text("model"), aiPlanAvailability(session, model.text("availability")),
                        model.text("description"), model.text("accessReason"),
                    )
                    NessieListRow(
                        model.text("displayName"),
                        subtitle = lines.filter { it.isNotEmpty() }.joinToString("\n"), subtitleLines = 8,
                    )
                }
            }
        }
    }
}
