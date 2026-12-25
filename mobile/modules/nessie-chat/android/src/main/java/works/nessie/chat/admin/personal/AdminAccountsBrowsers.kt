package works.nessie.chat

import androidx.compose.runtime.*
import java.text.DateFormat
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_KELPIE_PATH = "/api/v1/integrations/kelpie"
private val adminActiveJobs = setOf("queued", "accepted", "progress")

/** The browsers tab: the person's own browsers, their recent activity, saved accounts and sign-ins. */
@Composable
internal fun AdminAccountsBrowsers(session: AdminSession, parentVersion: Int) {
    val actions = rememberActions()
    var disconnecting by remember { mutableStateOf<JSONObject?>(null) }

    fun control(path: String) {
        actions.adminSave(session, failure = session.adminText("kelpie.actionFailed")) {
            session.post(ADMIN_KELPIE_PATH + path)
        }
    }

    NessieSectionHeader(session.adminText("kelpie.browsers"))
    AdminPersonalHint(session.adminText("kelpie.nativeIntro"))
    AdminPersonalButtons {
        NessieButton(
            session.adminText("kelpie.openBrowser"), { session.openBrowser() },
            icon = NessieIconName.ExternalLink, variant = NessieButtonVariant.Primary)
    }
    AdminPersonalProblem(actions.error)
    AdminPersonalLoad(
        session, "admin-kelpie", parentVersion + actions.version,
        load = {
            adminPersonalList(session, "$ADMIN_KELPIE_PATH/devices") to
                adminPersonalList(session, "$ADMIN_KELPIE_PATH/jobs")
        },
        failure = session.adminText("kelpie.loadFailed"),
    ) { (devices, jobs) ->
        if (devices.isEmpty()) NessieEmptyState(session.adminText("kelpie.nativeEmpty"))
        devices.forEach { device ->
            key(device.id) {
                AdminKelpieDevice(
                    session, device,
                    allow = { control("/devices/${segment(device.id)}/allow") },
                    disconnect = { disconnecting = device })
            }
        }
        NessieSectionHeader(session.adminText("kelpie.activity"))
        if (jobs.isEmpty()) {
            NessieEmptyState(session.adminText("kelpie.noActivity"))
        } else {
            NessieSection {
                jobs.forEach { job ->
                    key(job.id) {
                        AdminKelpieJob(session, job, devices) {
                            actions.adminSave(session, failure = session.adminText("kelpie.actionFailed")) {
                                session.delete("$ADMIN_KELPIE_PATH/jobs/${segment(job.id)}")
                            }
                        }
                    }
                }
            }
        }
    }
    AdminBrowserAccounts(session, parentVersion)
    AdminBrowserLogins(session)
    NessieConfirm(
        disconnecting != null,
        session.adminText("kelpie.disconnectNamed", "name" to disconnecting?.text("label").orEmpty()),
        session.adminText("kelpie.disconnect"), session.adminText("kelpie.cancel"),
        onConfirm = {
            val device = disconnecting
            disconnecting = null
            if (device != null) control("/devices/${segment(device.id)}/revoke")
        },
        onDismiss = { disconnecting = null }, message = session.adminText("kelpie.disconnectBody"),
    )
}

@Composable
private fun AdminKelpieDevice(
    session: AdminSession, device: JSONObject, allow: () -> Unit, disconnect: () -> Unit,
) {
    val status = device.text("status")
    val model = when {
        device.optBoolean("modelReady") -> session.adminText("kelpie.aiReady")
        device.optBoolean("modelInstalled") -> session.adminText("kelpie.aiLoading")
        else -> session.adminText("kelpie.aiAbsent")
    }
    val platform = device.text("platform")
    val tone = when (status) {
        "ready" -> NessieTone.Success
        "revoked" -> NessieTone.Danger
        else -> NessieTone.Neutral
    }
    val label = device.text("label")
    NessieSection {
        NessieListRow(
            label, subtitle = session.adminText("kelpie.platform.${platform}") + " · " + model,
            accessory = NessieRowAccessory.Pill(session.adminText("kelpie.status.${status}"), tone),
            subtitleLines = 3)
        if (status == "revoked") {
            NessieListRow(
                session.adminText("kelpie.allowNamed", "name" to label),
                leading = NessieRowLeading.Icon(NessieIconName.Plus), titleLines = 2, onClick = allow)
        } else {
            NessieListRow(
                session.adminText("kelpie.disconnectNamed", "name" to label),
                leading = NessieRowLeading.Icon(NessieIconName.Close), destructive = true, titleLines = 2,
                onClick = disconnect)
        }
    }
}

@Composable
private fun AdminKelpieJob(
    session: AdminSession, job: JSONObject, devices: List<JSONObject>, stop: () -> Unit,
) {
    val state = job.text("state")
    val active = state in adminActiveJobs
    val cancelling = job.optBoolean("cancelling")
    val operation = job.text("operation")
    val name = session.adminText("kelpie.operation.${operation}")
    val device = devices.firstOrNull { it.id == job.text("deviceId") }
    NessieListRow(
        name, subtitle = device?.text("label") ?: session.adminText("kelpie.browser"),
        meta = if (active && cancelling) session.adminText("kelpie.stopping")
        else session.adminText("kelpie.jobState.${state}"))
    if (active && !cancelling) {
        NessieListRow(
            session.adminText("kelpie.stopNamed", "name" to name),
            leading = NessieRowLeading.Icon(NessieIconName.Close), destructive = true, onClick = stop)
    }
}

/** Saved browser accounts; with none, the platform browser and the person's home page instead. */
@Composable
private fun AdminBrowserAccounts(session: AdminSession, parentVersion: Int) {
    AdminPersonalLoad(
        session, "admin-browser-accounts", parentVersion,
        load = {
            session.get("$ADMIN_ACCOUNTS_PATH?scope=me").rows("accounts")
                .filter { it.text("purpose") == "browsers" }
        },
        failure = session.adminText("settingsConnections.page.accountListError"),
    ) { rows ->
        if (rows.isEmpty()) {
            AdminBrowserHome(session)
        } else {
            NessieSection {
                rows.forEach { account -> key(account.id) { AdminAccountRow(session, account) } }
            }
        }
    }
}

/** The services this person is signed in to inside Nessie's cloud browsers. */
@Composable
private fun AdminBrowserLogins(session: AdminSession) {
    AdminPersonalLoad(
        session, "admin-browser-logins", 0,
        load = { session.get("/api/v1/executors/browser-cloud/my-logins").rows("logins") },
        failure = session.adminText("browserCloud.cloud.accountsLoadFailed"),
    ) { rows ->
        if (rows.isNotEmpty()) {
            NessieSectionHeader(session.adminText("browserCloud.agent.lastState"))
            AdminPersonalHint(session.adminText("browserCloud.agent.loginsDescription"))
            val format = DateFormat.getDateInstance(DateFormat.MEDIUM, session.page.copy.locale)
            NessieSection {
                rows.forEach { row ->
                    key(row.id) {
                        NessieListRow(
                            row.text("serviceHint"),
                            subtitle = if (row.text("session") == "team") {
                                session.adminText("browserCloud.agent.loginTeam")
                            } else {
                                session.adminText("browserCloud.agent.loginPersonal")
                            },
                            meta = adminPersonalDate(row.text("createdAt"))?.let { format.format(it) })
                    }
                }
            }
        }
    }
}
