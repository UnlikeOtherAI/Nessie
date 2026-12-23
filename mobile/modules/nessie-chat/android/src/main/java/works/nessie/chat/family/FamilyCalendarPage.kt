package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

/** What the entry sheet is open on: a new entry for a day, or one that is there. */
internal sealed interface FamilyEntryTarget {
    /** `person` is whose week the screen was showing; null leaves "who is it for" to be answered. */
    data class New(val day: Date, val person: String?) : FamilyEntryTarget
    data class Existing(val calendar: JSONObject, val event: JSONObject) : FamilyEntryTarget
}

/**
 * `/family/calendar`, as the person looking is shown it
 * (docs/plans/2026-12-22-family-redesign/calendar.md): a grown-up's seven days for everyone, a
 * child's "My week", and a young child's one screen of today. One address for all three; the
 * presentation changes what is drawn, never what the server lets the person read or change.
 */
@Composable
internal fun FamilyCalendarPage(session: PageSession) {
    val actions = rememberActions()
    val read = readPage(session.route.owner, actions.version) { session.familyViewer() }
    val viewer = read.value
    when {
        viewer == null -> NessieScreen(
            surface = NessieScreenSurface.Grouped, topBar = { NessieTopBar(session.fam("calendar.title"), leading = familyLeading(session)) },
        ) {
            if (read.failed) NessieErrorState(session.fam("calendar.weekError"), onRetry = actions::refresh)
            else NessieSkeleton()
        }
        viewer.presentation == FamilyPresentation.Young -> FamilyYoungDayPage(session, viewer)
        else -> FamilyWeekPage(session, viewer)
    }
}
