package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

/** Slack's sign-in, offered only where this deployment has it set up. */
@Composable
internal fun IntegrationSlackSignIn(session: AdminSession) {
    val write = rememberAppsWrite(session)
    AppsRead(
        session, "slack-provider", { session.get("/api/v1/comms/providers") },
        session.adminText("settingsConnections.page.accountListError"),
    ) { data, _ ->
        val available = data.rows("providers")
            .any { it.text("provider") == "slack" && it.optBoolean("available") }
        if (available) {
            AppsAction(
                session.adminText("settingsConnections.integrations.connectSlack"),
                variant = NessieButtonVariant.Primary, disabled = write.busy, loading = write.busy,
            ) {
                val failed = session.adminText(
                    "settingsConnections.integrations.connectFailed", "service" to "Slack",
                )
                write.run(failed) {
                    val answer = session.post("/api/v1/comms/connections/slack/start")
                    session.openExternal(answer.text("authorizeUrl"))
                }
            }
            AppsFailure(write.failure)
        } else {
            NessiePageMargin {
                NessieNotice(
                    session.adminText("settingsConnections.integrations.notConfigured", "service" to "Slack"),
                )
            }
        }
    }
}

/** A ticket or code service's sign-in; one that takes only a key is entered in project settings. */
@Composable
internal fun IntegrationTicketSignIn(session: AdminSession, provider: String, service: String) {
    val write = rememberAppsWrite(session)
    AppsRead(
        session, "ticket-providers-$provider",
        { session.envelope("/api/v1/tasks/board-sources/providers") },
        session.adminText("settingsConnections.page.accountListError"),
    ) { data, _ ->
        val entry = data.rows("data").firstOrNull { it.text("provider") == provider }
        val named = "service" to service
        if (entry != null && "oauth" in entry.appsStrings("methods")) {
            AppsAction(
                session.adminText("settingsConnections.integrations.connectService", named),
                variant = NessieButtonVariant.Primary, disabled = write.busy, loading = write.busy,
            ) {
                write.run(session.adminText("settingsConnections.integrations.connectFailed", named)) {
                    val answer = session.post(
                        "/api/v1/tasks/board-sources/connections/${segment(provider)}/start",
                        appsBody(
                            "externalBrowser" to true, "returnPath" to "/admin/apps/integrations/$provider",
                        ),
                    )
                    session.openExternal(answer.text("authorizeUrl"))
                }
            }
            AppsFailure(write.failure)
        } else {
            NessiePageMargin {
                NessieNotice(
                    if (entry == null) {
                        session.adminText("settingsConnections.integrations.notConfigured", named)
                    } else {
                        session.adminText("settingsConnections.integrations.keyConnection", named)
                    },
                )
            }
        }
    }
}

/** The memory service this Nessie keeps agents' memories in, with a live check of both directions. */
@Composable
internal fun IntegrationMemory(session: AdminSession) {
    var result by remember { mutableStateOf<JSONObject?>(null) }
    val write = rememberAppsWrite(session)
    AppsRead(
        session, "memory-connection", { session.get("/api/v1/agents/memory/connection") },
        session.adminText("settingsConnections.integrations.memory.checkFailed"),
    ) { status, _ ->
        val configured = status.optBoolean("configured")
        AppsStack {
            NessieSection {
                NessieListRow(
                    session.adminText("settingsConnections.integrations.memory.title"),
                    subtitle = if (configured) {
                        session.adminText(
                            "settingsConnections.integrations.memory.service", "service" to status.text("service"),
                        )
                    } else {
                        session.adminText("settingsConnections.integrations.memory.notConfigured")
                    },
                    subtitleLines = 6,
                )
            }
            if (configured && !status.optBoolean("identityReady")) {
                NessiePageMargin {
                    NessieNotice(
                        session.adminText("settingsConnections.integrations.memory.identityRequired"),
                        tone = NessieTone.Warning,
                    )
                }
            }
            AppsAction(
                if (write.busy) session.adminText("settingsConnections.integrations.memory.checking")
                else session.adminText("settingsConnections.integrations.memory.check"),
                variant = NessieButtonVariant.Primary, disabled = !configured || write.busy, loading = write.busy,
            ) {
                write.run(session.adminText("settingsConnections.integrations.memory.checkFailed")) {
                    result = session.post("/api/v1/agents/memory/connection/check")
                }
            }
            AppsFailure(write.failure)
            result?.let { IntegrationMemoryLegs(session, it) }
        }
    }
}

private fun memoryFailure(session: AdminSession, code: String): String = when (code) {
    "not_configured" -> session.adminText("settingsConnections.integrations.memory.failures.not_configured")
    "identity_required" -> session.adminText("settingsConnections.integrations.memory.failures.identity_required")
    "not_paired" -> session.adminText("settingsConnections.integrations.memory.failures.not_paired")
    "refused" -> session.adminText("settingsConnections.integrations.memory.failures.refused")
    else -> session.adminText("settingsConnections.integrations.memory.failures.unavailable")
}

@Composable
private fun IntegrationMemoryLegs(session: AdminSession, result: JSONObject) {
    val said = { leg: JSONObject ->
        if (leg.optBoolean("ok")) session.adminText("settingsConnections.integrations.memory.works")
        else memoryFailure(session, leg.text("failure"))
    }
    NessieSection {
        NessieListRow(
            session.adminText("settingsConnections.integrations.memory.read"),
            subtitle = said(result.obj("read")), subtitleLines = 4,
        )
        NessieListRow(
            session.adminText("settingsConnections.integrations.memory.write"),
            subtitle = said(result.obj("write")), subtitleLines = 4,
        )
    }
    AppsProse(
        session.adminText(
            "settingsConnections.integrations.memory.checkedAt",
            "time" to session.appsDateTime(result.text("checkedAt")),
        ),
    )
}
