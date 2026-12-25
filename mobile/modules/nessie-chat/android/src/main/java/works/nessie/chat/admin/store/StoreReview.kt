package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private fun AdminSession.storeDecisionLabel(decision: String): String = when (decision) {
    "approve" -> adminText("agentStore.review.decisionApprove")
    "reject" -> adminText("agentStore.review.decisionReject")
    else -> adminText("agentStore.review.decisionChanges")
}

/** `/admin/advanced/agent-store-review`: what is waiting for a reviewer and what has been decided. */
@Composable
internal fun StoreReviewScreen(session: AdminSession) {
    var status by remember {
        mutableStateOf(if (session.query["status"] == "decided") "decided" else "waiting")
    }
    var waiting by remember { mutableIntStateOf(0) }

    AdminScreen(session.page, session.adminText("agentStore.review.title")) {
        NessieTabStrip(
            status, { status = it },
            listOf(
                NessieTab("waiting", session.adminText("agentStore.review.waiting"), count = waiting),
                NessieTab("decided", session.adminText("agentStore.review.decided")),
            ),
        )
        key(status) {
            StoreLoad(
                status,
                {
                    session.get("/api/v1/agents/agent-store/review?status=$status")
                        .also { waiting = it.optInt("waiting") }
                },
                { session.storeRefusal(it, session.adminText("agentStore.review.loadError")) },
            ) { data ->
                val rows = data.rows("submissions")
                if (rows.isEmpty()) {
                    val empty = if (status == "waiting") session.adminText("agentStore.review.empty")
                    else session.adminText("agentStore.review.emptyDecided")
                    NessieEmptyState(empty)
                } else {
                    NessieSection {
                        for (row in rows) key(row.text("versionId")) { StoreReviewRow(session, row, status) }
                    }
                    if (data.optInt("total") > rows.size) {
                        StoreNote(session.adminText("agentStore.store.truncated", "shown" to rows.size))
                    }
                }
            }
        }
    }
}

@Composable
private fun StoreReviewRow(session: AdminSession, row: JSONObject, status: String) {
    val who = storeJoined(listOf(row.text("role"), row.text("organizationName"), row.text("publisherName")))
    val last = if (status == "waiting") {
        val kept = row.optInt("keptFindings")
        session.adminText("agentStore.review.columnKept") + " " + if (kept > 0) kept.toString() else "—"
    } else {
        session.storeDecisionLabel(row.text("decision"))
    }
    val facts = storeJoined(
        listOf(
            storeRelative(row.text("submittedAt")),
            session.adminText("agentStore.review.columnVersion") + " " + row.optInt("number"), last,
        ),
    )
    StorePortraitRow(
        row.text("name"), row.text("avatarUrl"), subtitle = storeJoined(listOf(who, facts), "\n"),
        accessory = NessieRowAccessory.Chevron,
        onClick = { session.open("/admin/advanced/agent-store-review/" + segment(row.text("versionId"))) },
    )
}
