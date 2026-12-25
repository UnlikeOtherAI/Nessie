package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

private const val HOME_REFRESH_MS = 2 * 60_000L

/** The signed-in person for the visit: the day and the greeting do not move under their thumb. */
internal class FamilyHomeReader(val viewer: FamilyViewer, val account: JSONObject)

/** What several Home cards read: who is in the family's chats and which helpers were hired. */
internal class FamilyHomePeople(val chats: List<FamilyChat>, val helpers: List<FamilyHelper>)

/** The family's lists, or none while the family has no project. */
internal class FamilyHomeLists(private val lists: List<FamilyList>) {
    fun list(kind: FamilyListKind): FamilyList? = lists.firstOrNull { it.kind == kind }
}

private suspend fun PageSession.familyHomeReader(): FamilyHomeReader {
    val account = projObj("/api/auth/me")
    val team = route.teams.firstOrNull { it.id == route.team }?.directoryName.orEmpty()
    val viewer = FamilyViewer(
        userId = account.obj("user").id,
        parent = account.obj("user").strings("roleIds").any { it == "owner" || it == "admin" },
        supervised = account.obj("context").optBoolean("supervised"),
        ageBand = account.obj("context").text("ageBand"),
        teamName = team,
    )
    return FamilyHomeReader(viewer, account)
}

private suspend fun PageSession.familyHomePeople(viewer: String): FamilyHomePeople = coroutineScope {
    val channels = async { projRows("/api/v1/messaging/channels") }
    val users = async { projRows("/api/v1/identity/users") }
    val agents = async { projRows("/api/v1/agents?scope=all") }
    val recruits = async { projObj("/api/v1/agents/recruits").rows("recruits") }
    val assistant = async { projObj("/api/v1/messaging/personal-assistant").obj("channel").id }
    val roster = agents.await()
    FamilyHomePeople(
        FamilyChats.build(channels.await(), users.await(), roster, viewer, assistant.await()),
        FamilyHelper.all(roster, recruits.await()),
    )
}

private suspend fun PageSession.familyHomeLists(): FamilyHomeLists {
    val project = familyProjectId() ?: return FamilyHomeLists(emptyList())
    return FamilyHomeLists(FamilyLists.ordered(projRows("/api/v1/tasks/projects/${segment(project)}/boards")))
}

/**
 * `/family` — what needs the person, then what is happening today, in their presentation's order
 * (`admin/src/family/home/FamilyHomePage.tsx`). Every card places another section's own reads and
 * loads and fails by itself.
 */
@Composable
internal fun FamilyHomePage(session: PageSession) {
    val actions = rememberActions()
    val now = remember(session.route.owner) { Date() }
    val reader = readPage("${session.route.owner}:reader", actions.version) { session.familyHomeReader() }
    val viewerId = reader.value?.viewer?.userId
    val people = readPage("${session.route.owner}:people:$viewerId", actions.version) {
        viewerId?.let { session.familyHomePeople(it) }
    }
    val lists = readPage("${session.route.owner}:lists", actions.version) { session.familyHomeLists() }
    InboxLive(session, "family-home", HOME_REFRESH_MS, reader.loading) { actions.refresh() }
    val found = reader.value
    val title = found?.let {
        val name = it.account.obj("user").text("displayName").trim().split(Regex("\\s+")).first()
        FamilyHomeRules.greeting(
            session, name.ifEmpty { null }, it.viewer.presentation == FamilyPresentation.GrownUp, now)
    } ?: session.famHome("home.title")

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        width = familyScreenWidth(),
        onRefresh = { actions.refresh() },
        topBar = {
            NessieTopBar(title, actions = listOf(
                // The person's picture is their way to Me; a young child has no other.
                NessieBarAction(NessieIconName.Contacts, session.famHome("home.me")) {
                    session.open(FamilyPaths.ME)
                },
            ))
        },
    ) {
        when {
            found == null && reader.failed ->
                NessieErrorState(session.famHome("home.card.failed"), onRetry = actions::refresh)
            found == null -> NessieSkeleton(variant = NessieSkeletonVariant.Cards)
            else -> {
                val viewer = found.viewer
                val date = FamilyDay.longDay(now, session.copy.locale)
                val named = viewer.presentation == FamilyPresentation.GrownUp && viewer.teamName.isNotEmpty()
                NessiePageMargin {
                    NessieText(
                        if (named) session.famHome("home.subtitle", "date" to date, "family" to viewer.teamName)
                        else date,
                        role = NessieTextRole.Label, color = NessieColorRole.InkMuted,
                    )
                }
                val layout = FamilyHomeLayout(viewer)
                val card: @Composable (FamilyHomeCardId) -> Unit = { id ->
                    key(id) { FamilyHomeCardFor(session, id, found, now, people, lists, actions) }
                }
                layout.top.forEach { card(it) }
                FamilyColumns(
                    left = { layout.left.forEach { card(it) } },
                    right = { layout.right.forEach { card(it) } },
                )
            }
        }
    }
}

@Composable
private fun FamilyHomeCardFor(
    session: PageSession, id: FamilyHomeCardId, reader: FamilyHomeReader, now: Date,
    people: Read<FamilyHomePeople?>, lists: Read<FamilyHomeLists>, actions: PageActions,
) {
    val viewer = reader.viewer
    val rows = FamilyHomeRules.rowLimit(viewer.presentation)
    val version = actions.version
    when (id) {
        FamilyHomeCardId.Ask -> FamilyHomeAsk(session)
        FamilyHomeCardId.ForYou ->
            FamilyHomeForYou(session, reader.account, people.value?.chats.orEmpty(), rows, version)
        FamilyHomeCardId.ChildHelpers -> {
            val found = people.value
            if (found == null) {
                FamilyHomeWaiting(session, session.famHome("home.childHelpers.title"), people.failed, actions::refresh)
            } else {
                FamilyHomeChildHelpers(session, found, viewer.presentation == FamilyPresentation.Young)
            }
        }
        FamilyHomeCardId.HelperReplies ->
            people.value?.let { FamilyHomeReplies(session, it, viewer.parent, now, version) }
        FamilyHomeCardId.Jobs -> FamilyHomeListCard(session, "home.jobs.title", FamilyListKind.ToDo, lists, actions) {
            FamilyHomeJobs(session, it, rows, now, version)
        }
        FamilyHomeCardId.Shopping ->
            FamilyHomeListCard(session, "home.lists.shopping", FamilyListKind.Shopping, lists, actions) {
                FamilyHomeListPreview(session, it, now, version)
            }
        FamilyHomeCardId.ToDo -> FamilyHomeListCard(session, "home.lists.toDo", FamilyListKind.ToDo, lists, actions) {
            FamilyHomeListPreview(session, it, now, version)
        }
        FamilyHomeCardId.AddShopping ->
            lists.value?.list(FamilyListKind.Shopping)?.let { FamilyHomeAddShopping(session, it) }
        FamilyHomeCardId.Today -> FamilyHomeToday(
            session, viewer, now, rows.takeIf { viewer.presentation != FamilyPresentation.GrownUp }, version)
        FamilyHomeCardId.Children -> FamilyHomeChildren(session, lists.value, now, version)
    }
}

/** A family without the list has no card. */
@Composable
private fun FamilyHomeListCard(
    session: PageSession, title: String, kind: FamilyListKind, lists: Read<FamilyHomeLists>,
    actions: PageActions, content: @Composable (FamilyList) -> Unit,
) {
    val found = lists.value
    if (found == null) FamilyHomeWaiting(session, session.famHome(title), lists.failed, actions::refresh)
    else found.list(kind)?.let { content(it) }
}

/** One Home card: a heading with what it opens, and rows. */
@Composable
internal fun FamilyHomeCard(
    title: String, trailing: (@Composable () -> Unit)? = null, content: @Composable () -> Unit,
) {
    Column(
        Modifier.fillMaxWidth().semantics { contentDescription = title },
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
    ) {
        NessieSectionHeader(title, trailing = trailing)
        NessieSection { content() }
    }
}

/** A card that loads and fails by itself, so one refused read never blanks Home. */
@Composable
internal fun FamilyHomeWaiting(session: PageSession, title: String, failed: Boolean, retry: () -> Unit) {
    FamilyHomeCard(title) {
        if (failed) {
            NessieErrorState(
                session.famHome("home.card.failed"), layout = NessieStateLayout.Inline, onRetry = retry)
        } else {
            NessieSpinner(label = session.famHome("home.card.loading"))
        }
    }
}
