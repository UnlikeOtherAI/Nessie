package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal const val DEEP_TEST_EXAMPLE = "/dev/deeptest/example"

/**
 * The catalogue writes the example without what follows from it; the rest is derived here, as the web's
 * example does.
 */
private fun exampleReport(session: PageSession): JSONObject {
    val report = JSONObject(session.deep("example.data"))
    report.obj("project").put("security", true).put("canEdit", false)
    report.rows("findings").forEach { finding ->
        finding.put("area", finding.text("where").substringBeforeLast('/', ""))
        finding.put("decision", if (finding.optJSONObject("ticket") != null) "ticket" else "new")
        (finding.opt("rule") as? String)?.let {
            finding.put("rule", JSONObject().put("key", it).put("title", it))
        }
    }
    return report
}

/**
 * The example report: a finished review of made-up software, so somebody can see what DeepTest tells them
 * before verifying anything. It reads nothing from the server and offers no actions. [findingId] is the
 * finding the address names, or "" for the report.
 */
@Composable
internal fun DevDeepTestExample(session: PageSession, findingId: String) {
    val report = remember { exampleReport(session) }
    val view = remember(session.route.address) { ReviewView(session.uri) }
    val findings = remember(report) { report.rows("findings").map(FindingSummary::of) }
    val picture = remember(findings, view.query) { FindingsPicture(findings, canDecide = false, view.query) }
    val actions = rememberActions()
    DevScreen(session, session.deep("welcome.example.title"), actions) {
        NessiePageMargin { NessieNotice(session.deep("example.notice")) }
        val finding = report.rows("findings").firstOrNull { it.id == findingId }
        if (finding != null) {
            val commit = report.obj("project").obj("review").text("commit")
            SecurityFinding(session, finding, commit, security = true, example = true)
        } else {
            SecurityReview(
                session, report, view, picture,
                ReviewCommands(openFinding = { session.open("$DEEP_TEST_EXAMPLE/findings/${segment(it)}") }),
            )
        }
    }
}
