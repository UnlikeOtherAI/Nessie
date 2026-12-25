package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal const val DEEP_TEST_EXAMPLE = "/dev/deeptest/example"

/**
 * The example report: a finished review of made-up software, so somebody can see what DeepTest tells them
 * before verifying anything. It reads nothing from the server and offers no actions. [findingId] is the
 * finding the address names, or "" for the report.
 */
@Composable
internal fun DevDeepTestExample(session: PageSession, findingId: String) {
    var tab by remember { mutableStateOf("findings") }
    val report = remember { JSONObject(session.deep("example.data")) }
    val actions = rememberActions()
    DevScreen(session, session.deep("welcome.example.title"), actions) {
        NessiePageMargin { NessieNotice(session.deep("example.notice")) }
        val finding = report.rows("findings").firstOrNull { it.id == findingId }
        if (finding != null) {
            SecurityFinding(session, finding, report.obj("project").obj("review").text("commit"))
        } else {
            SecurityReview(session, report, tab, { tab = it }) {
                session.open("$DEEP_TEST_EXAMPLE/findings/${segment(it)}")
            }
        }
    }
}
