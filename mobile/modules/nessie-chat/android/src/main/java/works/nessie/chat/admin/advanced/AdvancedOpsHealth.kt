package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val HEALTH_MILLIS = 10_000L
private const val REDRAW = "/api/v1/agents/super/agent-portraits/redraw"

/** How the parts that work behind Nessie are doing. The numbers are read again every ten seconds. */
@Composable
internal fun AdvancedOpsHealthScreen(session: AdminSession) {
    val actions = rememberAdvancedActions(session)
    AdminScreen(session.page, session.adminText("operations.health.title"), onRefresh = { actions.refresh() }) {
        AdvancedText(session.adminText("operations.health.description"))
        AdvancedButton(
            session.adminText("operations.health.refresh"), icon = NessieIconName.Refresh,
        ) { actions.refresh() }
        AdvancedRead(
            session, "health", session.adminText("operations.health.loadFailed"), version = actions.version,
            every = HEALTH_MILLIS, load = { session.get("/api/v1/billing-platform/ops/health") },
        ) { health ->
            Worker(session, health.obj("worker"))
            Queue(session, health.obj("queue"))
            FailedJobs(session, health.rows("deadJobs"))
            FailedMessages(session, health.obj("deadLetters"))
            Limits(session, health.obj("rateLimit"))
        }
        Portraits(session, actions.version)
    }
}

private fun count(session: AdminSession, value: JSONObject, name: String): String =
    AdvancedCopy(session).number(value.advancedNumber(name) ?: 0)

@Composable
private fun Worker(session: AdminSession, worker: JSONObject) {
    val copy = rememberAdvancedCopy(session)
    NessieSection(title = session.adminText("operations.health.worker")) {
        NessieListRow(
            session.adminText("operations.health.status"),
            accessory = when (worker.text("status")) {
                "up" -> NessieRowAccessory.Pill(
                    session.adminText("operations.health.workerStatus.up"), NessieTone.Success,
                )
                "stale" -> NessieRowAccessory.Pill(
                    session.adminText("operations.health.workerStatus.stale"), NessieTone.Warning,
                )
                else -> NessieRowAccessory.Pill(
                    session.adminText("operations.health.workerStatus.down"), NessieTone.Danger,
                )
            },
        )
        NessieValueRow(
            session.adminText("operations.health.activeRunners"), count(session, worker, "activeRunners"),
        )
        NessieValueRow(
            session.adminText("operations.health.lastHeartbeat"),
            worker.advancedNumber("heartbeatAgeSeconds")?.let {
                session.adminText("operations.health.seconds", "count" to copy.number(it))
            } ?: "—",
        )
    }
}

@Composable
private fun Queue(session: AdminSession, queue: JSONObject) {
    NessieSection(title = session.adminText("operations.health.queue")) {
        NessieValueRow(session.adminText("operations.health.pending"), count(session, queue, "pending"))
        NessieValueRow(session.adminText("operations.health.processing"), count(session, queue, "processing"))
        NessieValueRow(session.adminText("operations.health.done"), count(session, queue, "done"))
        NessieValueRow(session.adminText("operations.health.dead"), count(session, queue, "dead"))
    }
}

@Composable
private fun FailedJobs(session: AdminSession, jobs: List<JSONObject>) {
    val copy = rememberAdvancedCopy(session)
    NessieSection(title = session.adminText("operations.health.deadJobs", "count" to copy.number(jobs.size))) {
        if (jobs.isEmpty()) NessieListRow(session.adminText("operations.health.noDeadJobs"))
        jobs.forEach { job ->
            key(job.id) {
                val attempt = session.adminText(
                    "operations.health.attempt", "attempt" to count(session, job, "attempt"),
                    "max" to count(session, job, "maxAttempts"),
                )
                NessieListRow(
                    job.text("topic"), subtitleLines = 8,
                    subtitle = listOf(attempt, copy.dateTime(job.text("enqueuedAt")), job.text("errorMessage"))
                        .filter { it.isNotEmpty() }.joinToString("\n"),
                )
            }
        }
    }
}

@Composable
private fun FailedMessages(session: AdminSession, letters: JSONObject) {
    val copy = rememberAdvancedCopy(session)
    val recent = letters.rows("recent")
    NessieSection(
        title = session.adminText("operations.health.deadMessages", "count" to count(session, letters, "count")),
    ) {
        if (recent.isEmpty()) NessieListRow(session.adminText("operations.health.noDeadMessages"))
        recent.forEach { message ->
            key(message.id) {
                NessieListRow(
                    message.text("subject").ifEmpty { session.adminText("operations.health.noSubject") },
                    subtitle = session.adminText(
                        "operations.health.attempts", "count" to count(session, message, "attempts"),
                    ) + " · " + copy.dateTime(message.text("createdAt")),
                )
            }
        }
    }
}

@Composable
private fun Limits(session: AdminSession, limits: JSONObject) {
    val everywhere = limits.obj("deploymentWide")
    val available = everywhere.optBoolean("available")
    val buckets = if (available) everywhere.rows("buckets") else emptyList()
    val here = limits.obj("thisInstance")
    NessieSection(
        title = session.adminText("operations.health.rateLimitDeployment"),
        footer = session.adminText("operations.health.rateLimitDeploymentDescription"),
    ) {
        if (!available) NessieListRow(session.adminText("operations.health.rateLimitUnavailable"), titleLines = 4)
        else if (buckets.isEmpty()) NessieListRow(session.adminText("operations.health.noLimiter"), titleLines = 4)
        buckets.forEach { bucket ->
            key(bucket.text("bucket")) {
                NessieListRow(bucket.text("bucket"), subtitle = window(session, bucket), subtitleLines = 4)
            }
        }
    }
    NessieSection(
        title = session.adminText("operations.health.rateLimitInstance"),
        footer = session.adminText("operations.health.rateLimitInstanceDescription"),
    ) {
        NessieValueRow(session.adminText("operations.health.checks"), count(session, here, "checks"))
        NessieValueRow(session.adminText("operations.health.limited"), count(session, here, "limited"))
        NessieValueRow(session.adminText("operations.health.storeErrors"), count(session, here, "storeErrors"))
    }
}

private fun window(session: AdminSession, bucket: JSONObject): String {
    val open = session.adminText(
        "operations.health.limiterWindow", "identities" to count(session, bucket, "identities"),
        "busiest" to count(session, bucket, "maxCount"), "limit" to count(session, bucket, "limit"),
    )
    if (bucket.advancedCount("limitedIdentities") < 1) return open
    return open + "\n" +
        session.adminText("operations.health.lockedOut", "count" to count(session, bucket, "limitedIdentities"))
}

/** Draws every agent's portrait again, once, after saying how many and who pays. */
@Composable
private fun Portraits(session: AdminSession, refresh: Int) {
    val actions = rememberAdvancedActions(session)
    NessieSectionHeader(session.adminText("operations.health.portraits.title"))
    AdvancedText(session.adminText("operations.health.portraits.description"))
    AdvancedOutcome(actions)
    AdvancedRead(
        session, "portraits", session.adminText("operations.health.loadFailed"),
        version = refresh to actions.version, load = { session.get(REDRAW) },
    ) { plan ->
        var confirming by remember { mutableStateOf(false) }
        NessieSection {
            NessieValueRow(
                session.adminText("operations.health.portraits.agents"), count(session, plan, "agents"),
            )
            NessieValueRow(
                session.adminText("operations.health.portraits.listings"), count(session, plan, "listingPortraits"),
            )
            NessieValueRow(session.adminText("operations.health.portraits.kept"), count(session, plan, "kept"))
        }
        AdvancedButton(
            session.adminText("operations.health.portraits.redraw"), loading = actions.busy != null,
            enabled = plan.advancedCount("agents") + plan.advancedCount("listingPortraits") > 0,
        ) { confirming = true }
        NessieConfirm(
            isPresented = confirming, title = session.adminText("operations.health.portraits.confirmTitle"),
            confirmTitle = session.adminText("operations.health.portraits.redraw"),
            cancelTitle = session.adminText("common.cancel"),
            onConfirm = {
                confirming = false
                actions.run("redraw", session.adminText("operations.health.portraits.failed"), exactly = true) {
                    session.post(REDRAW)
                    actions.notice = session.adminText("operations.health.portraits.started")
                    actions.refresh()
                }
            },
            onDismiss = { confirming = false },
            message = session.adminText(
                "operations.health.portraits.confirmBody", "agents" to count(session, plan, "agents"),
                "listings" to count(session, plan, "listingPortraits"),
            ),
            destructive = false,
        )
    }
}
