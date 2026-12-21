package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private const val DEEP = "/api/v1/integrations/deeptest"

private fun JSONObject.grantsProjects() = obj("identity").text("state") == "verified" &&
    obj("agreement").text("state") == "signed"

/** Compliance and remediation information requires a live check. Never write it to DevSnapshots. */
@Composable
internal fun DevDeepTest(session: PageSession, agreement: Boolean) {
    val actions = rememberActions()
    val read = readPageWithPolicy(session.route.owner, actions.version, true) {
        val result = session.get("$DEEP/access")
        val access = result.obj("access")
        if (!agreement && access.grantsProjects()) {
            val projects = session.get("$DEEP/projects")
            if (!projects.getBoolean("locked")) result.put("directory", projects)
        }
        result
    }
    LaunchedEffect(read.loading, actions.version) {
        if (!read.loading) {
            delay(30_000L)
            if (session.active()) actions.refresh()
        }
    }
    DevScreen(session, session.dev(if (agreement) "deepTest.agreement.title" else "nav.deepTest"), actions) {
        if (read.failed) {
            NessieErrorState(session.fleet("error"), onRetry = actions::refresh, layout = NessieStateLayout.Inline)
        } else DevReadResult(session, read, actions, "native.fleet.error") { result ->
            val access = result.obj("access")
            if (agreement) {
                val document = result.obj("document")
                NessieListRow(access.text("organisation"), subtitle = document.text("version"))
                if (document.optBoolean("draft")) NessieNotice(session.dev("deepTest.agreement.draft"))
                document.rows("sections").forEach { section ->
                    NessieListRow(section.text("title"))
                    val paragraphs = section.optJSONArray("paragraphs")
                    for (index in 0 until (paragraphs?.length() ?: 0)) NessieText(paragraphs?.optString(index).orEmpty())
                }
            } else {
                DeepAccess(session, access)
                val directory = result.optJSONObject("directory")
                if (directory != null) DeepProjects(session, directory, actions)
                else if (access.grantsProjects()) NessieNotice(session.fleet("error"))
            }
        }
    }
}

@Composable
private fun DeepAccess(session: PageSession, access: JSONObject) {
    val identity = access.obj("identity")
    val agreement = access.obj("agreement")
    val signed = agreement.text("state") == "signed"
    NessieListRow(session.dev("deepTest.access.agreement.organisation"), subtitle = access.text("organisation"))
    val status = when (identity.text("state")) {
        "verified", "checking", "refused" -> session.devWord("deepTest.access.people.state", identity.text("state"))
        else -> session.dev("deepTest.access.you.notVerified")
    }
    NessieListRow(session.dev("deepTest.access.you.title"), subtitle = devDetails(identity.text("name"), status))
    NessieListRow(session.dev("deepTest.agreement.title"),
        subtitle = devDetails(session.dev(if (signed) "deepTest.agreement.stateSigned" else "deepTest.agreement.stateUnsigned"),
            agreement.text("by"), agreement.text("askedName")), accessory = NessieRowAccessory.Chevron,
        onClick = { session.open("/dev/deeptest/agreement") })
    if (!access.grantsProjects()) {
        access.rows("waiting").forEach { NessieListRow(it.text("name"), subtitle = it.text("addedBy")) }
        NessieButton(session.fleet("access"), onClick = { session.open("/dev/deeptest?access=identity") })
    }
}

@Composable
private fun DeepProjects(session: PageSession, directory: JSONObject, actions: PageActions) {
    var selected by remember { mutableStateOf("") }
    val projects = directory.rows("projects")
    if (projects.isEmpty()) NessieNotice(session.dev("deepTest.projects.empty.title"))
    projects.forEach { project ->
        val review = project.obj("review")
        val state = session.devWord("deepTest.reviewState", review.text("state").ifBlank { "none" })
        NessieListRow(project.text("name"), subtitle = devDetails(project.obj("repository").text("label"), state),
            accessory = NessieRowAccessory.Chevron,
            onClick = { selected = if (selected == project.id) "" else project.id })
        if (selected.isNotBlank() && selected == project.id) key(selected) {
            val totals = listOf("critical", "high", "medium", "low").mapNotNull { level ->
                val count = project.obj("open").optInt(level)
                if (count == 0) null else session.devWord("deepTest.severity", level) + " " + count
            }
            NessieListRow(session.dev("deepTest.projects.open"),
                subtitle = totals.joinToString(" · ").ifEmpty { session.dev("deepTest.projects.nothingOpen") })
            val detail = readPageWithPolicy(selected, actions.version, true) {
                val data = session.get("$DEEP/projects/" + segment(project.id))
                require(data.obj("project").id == project.id)
                data.rows("findings").mapNotNull { it.optJSONObject("ticket") }.distinctBy { it.text("key") }
            }
            if (detail.loading) NessieSpinner(label = session.copy("Loading…"))
            if (detail.failed) NessieErrorState(session.fleet("error"), onRetry = actions::refresh,
                layout = NessieStateLayout.Inline)
            else detail.value?.forEach { ticket ->
                NessieListRow(ticket.text("key"), meta = session.devWord("deepTest.ticket", ticket.text("progress")),
                    onClick = if (ticket.id.isEmpty()) null else ({ session.open(cardQuery("/projects/" + segment(project.id) + "/board", "task" to ticket.id)) }))
            }
        }
    }
    if (directory.rows("people").isNotEmpty()) NessieListRow(session.dev("deepTest.access.people.title"))
    directory.rows("people").forEach {
        NessieListRow(it.text("name"), subtitle = session.devWord("deepTest.access.people.state", it.text("state")))
    }
}
