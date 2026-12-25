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

/** Whether DeepCRM is the team's CRM and its tools have been read, with the one step that fixes it. */
@Composable
internal fun AppCrmReadiness(session: AdminSession, onChooseTools: () -> Unit) {
    var crm by remember { mutableStateOf(JSONObject()) }
    var unread by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    val write = rememberAppsWrite(session)
    LaunchedEffect(turn) {
        try {
            val products = session.envelope("/api/v1/integrations/products").rows("data")
            crm = products.firstOrNull { it.text("slug") == "deep-crm" }?.obj("crm") ?: JSONObject()
            unread = false
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            unread = true
        }
    }
    fun sync(adopt: Boolean) {
        write.run(session.adminText("deepCrm.sync.failed")) {
            try {
                session.post("/api/v1/integrations/products/deep-crm/sync", appsBody("adoptIdentity" to adopt))
                turn++
            } catch (error: PageFailure) {
                write.failure = appCrmSyncMessage(session, error)
            }
        }
    }
    AppsStack {
        if (unread) {
            NessieErrorState(
                session.adminText("deepCrm.team.unread"), layout = NessieStateLayout.Inline,
                onRetry = { turn++ },
            )
        } else {
            AppCrmState(session, crm, write.busy, ::sync, onChooseTools)
        }
        AppsFailure(write.failure)
    }
}

private fun appCrmSyncMessage(session: AdminSession, failure: PageFailure): String = when (failure.appsCode) {
    "DEEP_CRM_NOT_TEAM_CRM" -> session.adminText("deepCrm.sync.notTeamCrm")
    "DEEPCRM_SIGN_IN_REQUIRED" -> session.adminText("deepCrm.sync.signInRequired")
    "DEEP_CRM_SYNC_FORBIDDEN" -> session.adminText("deepCrm.sync.forbidden")
    "DEEP_CRM_UNAVAILABLE" -> {
        val reason = failure.details?.text("reason").orEmpty()
        if (reason == "not_configured" || reason == "deployment_fault") {
            session.adminText("deepCrm.sync.notConfigured")
        } else {
            session.adminText("deepCrm.sync.unreachable")
        }
    }
    else -> session.adminText("deepCrm.sync.failed")
}

@Composable
private fun AppCrmState(
    session: AdminSession, crm: JSONObject, busy: Boolean, sync: (Boolean) -> Unit, onChooseTools: () -> Unit,
) {
    val canConfigure = crm.obj("viewer").optBoolean("canConfigure")
    val team = session.viewer.teamName.ifEmpty { session.adminText("deepCrm.team.thisTeam") }
    fun time(value: String?) = value?.takeIf { it.isNotEmpty() }?.let { session.appsDateTime(it) }
    val notice: @Composable (String, String, NessieTone) -> Unit = { title, detail, tone ->
        NessiePageMargin { NessieNotice(detail, title = title, tone = tone) }
    }
    val syncButton: @Composable (String, Boolean) -> Unit = { title, adopt ->
        AppsAction(title, loading = busy) { sync(adopt) }
    }
    when (crm.text("state")) {
        "ready" -> {
            val tools = session.adminPlural(
                "deepCrm.readiness.toolCount", crm.optInt("toolCount"), "groups" to crm.optInt("groupCount"),
            )
            val synced = time(crm.text("lastSyncedAt"))
                ?.let { session.adminText("deepCrm.readiness.syncedAt", "when" to it) }
            notice(
                session.adminText("deepCrm.readiness.onFor", "team" to team), appsJoin(tools, synced),
                NessieTone.Success,
            )
            if (canConfigure) syncButton(session.adminText("deepCrm.team.refresh"), false)
            NessiePageMargin { NessieLink(session.adminText("deepCrm.readiness.chooseTools"), onChooseTools) }
        }
        "not_selected" -> {
            notice(
                session.adminText("deepCrm.readiness.notSelected"),
                session.adminText("deepCrm.readiness.notSelectedDetail", "team" to team), NessieTone.Warning,
            )
            if (canConfigure) {
                AppsAction(session.adminText("deepCrm.readiness.chooseInSettings")) {
                    session.open("/comms/customers")
                }
            } else {
                AppsProse(session.adminText("deepCrm.readiness.askAdminToChoose"))
            }
        }
        "not_synced" -> {
            NessiePageMargin {
                NessieNotice(
                    session.adminText("deepCrm.readiness.notSynced", "team" to team), tone = NessieTone.Warning,
                )
            }
            syncButton(session.adminText("deepCrm.team.syncAsMe"), true)
            AppsProse(
                if (canConfigure) session.adminText("deepCrm.readiness.syncAsMeNote")
                else session.adminText("deepCrm.readiness.askAdminToSync"),
            )
        }
        "needs_reauthorization" -> {
            val since = time(crm.obj("health").text("at"))
            notice(
                session.adminText("deepCrm.readiness.needsReauthorization"),
                since?.let { session.adminText("deepCrm.readiness.needsReauthorizationSince", "when" to it) }
                    ?: session.adminText("deepCrm.readiness.needsReauthorizationDetail"),
                NessieTone.Warning,
            )
            syncButton(session.adminText("deepCrm.team.syncAsMe"), true)
        }
        "unavailable" -> {
            val reason = crm.obj("health").text("reason")
            if (reason == "not_configured" || reason == "deployment_fault") {
                notice(
                    session.adminText("deepCrm.readiness.notConfigured"),
                    session.adminText("deepCrm.readiness.notConfiguredDetail"), NessieTone.Danger,
                )
            } else {
                val at = time(crm.obj("health").text("at"))
                notice(
                    session.adminText("deepCrm.readiness.unreachable"),
                    at?.let { session.adminText("deepCrm.readiness.unreachableAt", "when" to it) }
                        ?: session.adminText("deepCrm.readiness.unreachableDetail"),
                    NessieTone.Danger,
                )
                if (canConfigure) syncButton(session.adminText("deepCrm.team.refresh"), false)
            }
        }
    }
}

/** DeepCRM's tools counted by group, with how many stay off until somebody grants them. */
@Composable
internal fun AppCrmGroups(session: AdminSession) {
    AppsRead(
        session, "crm-groups", { session.get("/api/v1/integrations/products/deep-crm/tool-groups") },
        session.adminText("deepCrm.about.unread"),
    ) { answer, _ ->
        val team = answer.obj("team")
        val groups = team.rows("groups")
        AppsStack {
            if (groups.isEmpty()) {
                AppsProse(session.adminText("deepCrm.about.none"))
            } else {
                NessieSection(
                    title = session.adminPlural(
                        "deepCrm.readiness.toolCount", team.obj("counts").optInt("tools"),
                        "groups" to groups.size,
                    ),
                ) {
                    groups.forEach { group ->
                        val counts = group.obj("counts")
                        val explicit = counts.optInt("explicit")
                        NessieListRow(
                            group.text("label"),
                            subtitle = appsJoin(
                                session.adminPlural("deepCrm.about.groupTools", counts.optInt("tools")),
                                if (explicit > 0) {
                                    session.adminPlural("deepCrm.about.groupExplicit", explicit)
                                } else {
                                    null
                                },
                            ),
                        )
                    }
                }
                if (groups.any { it.obj("counts").optInt("explicit") > 0 }) {
                    AppsProse(session.adminText("deepCrm.about.explicitNote"))
                }
            }
        }
    }
}
