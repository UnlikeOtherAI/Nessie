package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.family.ui.FamPersonColour
import works.nessie.family.ui.FamSpace
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieLoadPhase
import works.nessie.ui.NessiePressable
import works.nessie.ui.NessieTheme

/**
 * What Home shows, and in which order (`homeLayout` in `admin/src/family/home/home-model.ts`): what
 * needs the person, then what is happening today. A grown-up: Ask, For you, the day and the
 * children, then the lists and what helpers said. A child: their helpers, their jobs and their
 * day. A young child: helpers, jobs and the day, and nothing else.
 */
internal enum class FamilyHomeCard {
    Ask, ForYou, ChildHelpers, Jobs, Today, HelperReplies, Shopping, ToDo, Children, AddShopping
}

/** The cards above both columns of a wide screen, then each column. A phone takes them in turn. */
internal class FamilyHomeLayout(
    val top: List<FamilyHomeCard>, val left: List<FamilyHomeCard>, val right: List<FamilyHomeCard>,
) {
    val all: List<FamilyHomeCard> get() = top + left + right
}

internal object FamilyHome {
    /** The notice a person dismisses once (`MEMBER_GUIDANCE_NOTICE`, kept in `person.dismissedNotices`). */
    const val RULES_NOTICE = "member-guidance"

    fun layout(viewer: FamilyViewer): FamilyHomeLayout = when (viewer.presentation) {
        FamilyPresentation.Young -> FamilyHomeLayout(
            top = listOf(FamilyHomeCard.ChildHelpers), left = listOf(FamilyHomeCard.Jobs),
            right = listOf(FamilyHomeCard.Today))
        FamilyPresentation.Child -> FamilyHomeLayout(
            top = listOf(FamilyHomeCard.ChildHelpers), left = listOf(FamilyHomeCard.Jobs, FamilyHomeCard.Today),
            right = listOf(FamilyHomeCard.ForYou, FamilyHomeCard.AddShopping))
        FamilyPresentation.GrownUp -> FamilyHomeLayout(
            top = listOf(FamilyHomeCard.Ask, FamilyHomeCard.ForYou),
            left = listOfNotNull(
                FamilyHomeCard.Today, FamilyHomeCard.Children.takeIf { viewer.parent && !viewer.supervised }),
            right = listOf(FamilyHomeCard.Shopping, FamilyHomeCard.ToDo, FamilyHomeCard.HelperReplies))
    }

    /** How many rows a card shows: fewer, and larger, the younger the reader. */
    fun rowLimit(presentation: FamilyPresentation): Int = when (presentation) {
        FamilyPresentation.Young -> 3
        FamilyPresentation.Child -> 4
        FamilyPresentation.GrownUp -> 5
    }

    /** Morning until noon, afternoon until six, evening after; a child is simply greeted. */
    fun greeting(session: PageSession, name: String, presentation: FamilyPresentation, now: Date): String {
        val hour = FamilyDay.calendar(now).get(Calendar.HOUR_OF_DAY)
        val part = when {
            presentation != FamilyPresentation.GrownUp -> "child"
            hour in 5..11 -> "morning"
            hour in 12..17 -> "afternoon"
            else -> "evening"
        }
        val first = FamilyWeek.firstName(name)
        return if (first.isEmpty()) session.fam("home.greetingAlone.$part")
            else session.fam("home.greeting.$part", "name" to first)
    }
}

/** What Home has read. Each card reads and fails on its own, so one slow answer holds up nothing. */
internal class FamilyHomeState(var session: PageSession, private val scope: CoroutineScope) {
    class Base(
        val viewer: FamilyViewer, val name: String, val lists: List<FamilyList>,
        /** Everybody's colour, by user id. */
        val colours: Map<String, FamPersonColour>,
    )
    class Day(val week: JSONObject, val days: List<FamilyWeekDay>, val faces: Map<String, FamilyFace>)
    class Door(val helper: FamilyHelper, val channel: String?)
    class Reply(val channel: String, val helper: FamilyHelper, val text: String)
    class Child(val member: FamilyMember, val line: String)

    var phase by mutableStateOf<NessieLoadPhase<Base>>(NessieLoadPhase.Loading)
        private set
    var alerts by mutableStateOf<NessieLoadPhase<List<JSONObject>>>(NessieLoadPhase.Loading)
    var setupWaiting by mutableStateOf(false)
        private set
    var rulesNotice by mutableStateOf(false)
    var day by mutableStateOf<NessieLoadPhase<Day>>(NessieLoadPhase.Loading)
        private set
    var doors by mutableStateOf<NessieLoadPhase<List<Door>>>(NessieLoadPhase.Loading)
        private set
    var asleep by mutableStateOf<String?>(null)
        private set
    var replies by mutableStateOf<NessieLoadPhase<List<Reply>>>(NessieLoadPhase.Loading)
        private set

    /** The family has no helper yet: Home offers one instead of what helpers said. */
    var noHelpers by mutableStateOf(false)
        private set
    var children by mutableStateOf<NessieLoadPhase<List<Child>>>(NessieLoadPhase.Loading)
        private set
    var shopping by mutableStateOf<FamilyListState?>(null)
        private set
    var toDo by mutableStateOf<FamilyListState?>(null)
        private set

    private fun failed() = session.fam("home.card.failed")

    private fun list(kind: FamilyListKind, lists: List<FamilyList>, kept: FamilyListState?): FamilyListState? {
        val board = lists.firstOrNull { it.kind == kind } ?: return null
        return kept?.takeIf { it.boardId == board.id } ?: FamilyListState(session, scope, board.id)
    }

    suspend fun load() {
        try {
            coroutineScope {
                val project = async { session.familyProjectId() }
                val users = async { familyOptional { session.familyUsers() }.orEmpty() }
                val account = session.projObj("/api/auth/me")
                val viewer = session.familyViewer(account)
                val lists = project.await()?.let {
                    FamilyLists.ordered(session.projRows("/api/v1/tasks/projects/${segment(it)}/boards"))
                }.orEmpty()
                shopping = list(FamilyListKind.Shopping, lists, shopping)
                toDo = list(FamilyListKind.ToDo, lists, toDo)
                phase = NessieLoadPhase.Loaded(
                    Base(viewer, account.obj("user").text("displayName"), lists, FamilyColours.of(users.await())))
                val cards = FamilyHome.layout(viewer).all
                if (FamilyHomeCard.ForYou in cards) launch { readForYou(viewer) }
                if (FamilyHomeCard.Today in cards) launch { readDay() }
                if (FamilyHomeCard.ChildHelpers in cards) launch { readDoors() }
                if (FamilyHomeCard.HelperReplies in cards) launch { readReplies() }
                if (FamilyHomeCard.Children in cards) launch { readChildren() }
                shopping?.let { launch { it.load() } }
                toDo?.let { launch { it.load() } }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            if (phase !is NessieLoadPhase.Loaded) phase = NessieLoadPhase.Failed(failed())
        }
    }

    suspend fun readForYou(viewer: FamilyViewer) = coroutineScope {
        val settings = async { familyOptional { session.familySettings("person.firstRun", "person.dismissedNotices") } }
        alerts = familyOptional { session.page("/api/v1/messaging/alerts?limit=20&unread=true").rows("data") }
            ?.let { NessieLoadPhase.Loaded(it) } ?: NessieLoadPhase.Failed(failed())
        val read = settings.await().orEmpty()
        setupWaiting = !FamilySetup.finished(read["person.firstRun"] ?: JSONObject(), viewer)
        val dismissed = FamilyHome.RULES_NOTICE in (read["person.dismissedNotices"] ?: JSONObject()).strings("notices")
        rulesNotice = !dismissed && !viewer.parent && hasRules()
    }

    /**
     * Whether a parent wrote rules a helper follows for this person. Their chats with helpers say
     * so (`guidanceForYou`), and only that the rules exist, never what they say.
     */
    private suspend fun hasRules(): Boolean {
        val rooms = familyOptional { session.projRows("/api/v1/messaging/channels") } ?: return false
        val agents = familyOptional { session.projRows("/api/v1/agents?scope=all") } ?: return false
        val chats = FamilyChats.build(rooms, emptyList(), agents, session.route.user, "")
            .filter { it.kind == FamilyChatKind.Helper }
        return chats.take(8).any { chat ->
            familyOptional { session.projObj("/api/v1/identity/channels/${segment(chat.id)}/supervision") }
                ?.optBoolean("guidanceForYou") == true
        }
    }

    suspend fun readDay() {
        val start = FamilyDay.startOfDay(Date())
        val query = "?from=" + Uri.encode(FamilyDay.iso(start)) + "&to=" +
            Uri.encode(FamilyDay.iso(FamilyDay.adding(2, start)))
        val week = familyOptional { session.projObj("/api/v1/comms/calendar/team-week$query") }
        day = if (week == null) NessieLoadPhase.Failed(failed()) else NessieLoadPhase.Loaded(
            Day(week, FamilyWeek.layout(week, start, 2), session.familyFaces(week).associateBy { it.id }))
    }

    /**
     * The helpers a child can open: each with the chat they already have with it, or none when the
     * server would start one. A helper they could neither open nor start is left out.
     */
    suspend fun readDoors() {
        val read = familyOptional {
            coroutineScope {
                val rooms = async { session.projRows("/api/v1/messaging/channels") }
                val hours = async { familyOptional { session.projObj("/api/v1/identity/me/agent-hours") } }
                val helpers = session.familyHelpers()
                val chats = FamilyChats.build(rooms.await(), emptyList(), helpers.map { it.agent }, session.route.user, "")
                val doors = helpers.mapNotNull { helper ->
                    val own = chats.firstOrNull {
                        it.kind == FamilyChatKind.Helper && !it.personalAssistant && it.helpers.size == 1 &&
                            it.helpers[0].id == helper.id
                    }
                    when {
                        own != null -> Door(helper, own.id)
                        helper.agent.optBoolean("memberConversations") || helper.agent.optBoolean("dmAddressable") ->
                            Door(helper, null)
                        else -> null
                    }
                }
                doors to hours.await()
            }
        }
        if (read == null) {
            doors = NessieLoadPhase.Failed(failed())
            return
        }
        doors = NessieLoadPhase.Loaded(read.first)
        asleep = read.second?.let(::asleepLine)
    }

    /**
     * "Your helpers are asleep until 07:00", while a child's helpers keep hours and are closed.
     * The server says when they answer again: in how many days, and at what time of day.
     */
    private fun asleepLine(hours: JSONObject): String? {
        val back = hours.optJSONObject("reopens") ?: return null
        if (hours.isNull("hours") || hours.optBoolean("open")) return null
        val locale = session.copy.locale
        val time = FamilyHours.said(back.text("start"), locale)
        return when (val days = back.optInt("dayOffset")) {
            0 -> session.fam("home.childHelpers.asleep.today", "time" to time)
            1 -> session.fam("home.childHelpers.asleep.tomorrow", "time" to time)
            else -> session.fam("home.childHelpers.asleep.later", "time" to time,
                "day" to SimpleDateFormat("EEEE", locale).format(FamilyDay.adding(days, Date())))
        }
    }

    /** The newest thing a helper said in each chat that moved in the last seven days, at most three. */
    suspend fun readReplies() {
        val read = familyOptional {
            coroutineScope {
                val rooms = async { session.projRows("/api/v1/messaging/channels") }
                val helpers = session.familyHelpers()
                val since = Date(System.currentTimeMillis() - 7 * FamilyDay.DAY_MS)
                val chats = FamilyChats.build(rooms.await(), emptyList(), helpers.map { it.agent }, session.route.user, "")
                    .filter { chat ->
                        chat.helpers.isNotEmpty() && FamilyDay.instant(chat.lastActivity)?.before(since) == false
                    }
                val found = chats.take(8).map { chat -> async { newestReply(chat, helpers, since) } }.awaitAll()
                helpers.isEmpty() to found.filterNotNull().sortedByDescending { it.first }.take(3).map { it.second }
            }
        }
        if (read == null) {
            replies = NessieLoadPhase.Failed(failed())
            return
        }
        noHelpers = read.first
        replies = NessieLoadPhase.Loaded(read.second)
    }

    private suspend fun newestReply(chat: FamilyChat, helpers: List<FamilyHelper>, since: Date): Pair<Date, Reply>? {
        val thread = chat.channel.text("defaultThreadId")
        if (runCatching { UUID.fromString(thread) }.isFailure) return null
        val messages = familyOptional { session.projRows("/api/v1/messaging/threads/${segment(thread)}/messages") }
            ?: return null
        for (message in messages.sortedByDescending { it.text("createdAt") }) {
            val said = FamilyDay.instant(message.text("createdAt")) ?: return null
            if (said.before(since)) return null
            val helper = helpers.firstOrNull { it.id == message.text("agentId") }
            if (message.text("role") == "system" || message.text("rootMessageId").isNotEmpty() ||
                message.text("deletedAt").isNotEmpty() || message.optBoolean("restricted") || helper == null) continue
            val text = FamilyChats.plainLine(session.copy.messageText(message))
            if (text.isNotEmpty()) return said to Reply(chat.id, helper, text)
        }
        return null
    }

    /** A row per child with how their chats with helpers went today, from what a parent may read. */
    suspend fun readChildren() {
        val people = familyOptional { session.familyPeople() }
        if (people == null) {
            children = NessieLoadPhase.Failed(failed())
            return
        }
        children = NessieLoadPhase.Loaded(people.children.filter { it.userId.isNotEmpty() }.map { child ->
            val chats = familyOptional {
                session.projObj("/api/v1/identity/people/${segment(child.userId)}/supervision/conversations").rows("items")
            }
            Child(child, childLine(chats))
        })
    }

    private fun childLine(chats: List<JSONObject>?): String {
        if (chats == null) return session.fam("home.children.failed")
        val newest = chats.maxByOrNull { it.text("lastMessageAt") } ?: return session.fam("home.children.none")
        val helpers = session.famList(newest.rows("agents").map { it.text("name") }.filter(String::isNotEmpty))
        val today = FamilyDay.startOfDay(Date())
        val count = chats.count { FamilyDay.instant(it.text("lastMessageAt"))?.before(today) == false }
        return if (count > 0) session.famCount("home.children.today", count, "helpers" to helpers)
            else session.fam("home.children.lastWith", "helpers" to helpers)
    }
}

/**
 * `/family` — Home. What is asked first, then the day, the lists and what helpers said, drawn for
 * who is looking.
 */
@Composable
internal fun FamilyHomePage(session: PageSession) {
    val scope = rememberCoroutineScope()
    val state = remember(session.route.owner) { FamilyHomeState(session, scope) }
    SideEffect {
        state.session = session
        state.shopping?.session = session
        state.toDo?.session = session
    }
    var revision by remember { mutableIntStateOf(0) }
    LaunchedEffect(state, revision, LocalGrantRevision.current) { state.load() }
    // Home is read again when the person comes back to it: a list, a chat or the day may have changed.
    RefreshVisiblePage(session, false) { revision++ }
    val phase = state.phase
    val base = (phase as? NessieLoadPhase.Loaded)?.value
    val now by familyClock()
    BoxWithConstraints(Modifier.fillMaxSize()) {
        // A tablet with room for them has two columns; a phone, and a tablet held upright, one.
        val isWide = maxWidth - NessieTheme.look.margin * 2 > TWO_COLUMNS_FROM
        FamilyScreen(
            session,
            base?.let { FamilyHome.greeting(session, it.name, it.viewer.presentation, now) }
                ?: session.fam("home.title"),
            eyebrow = session.homeEyebrow(now), isWide = isWide, onRefresh = { state.load() },
            mark = { FamilyToMe(session, base) },
        ) {
            FamilyStack {
                FamilyLoad(session, phase, rows = 5, retry = { revision++ }) {
                    FamilyHomeCards(session, state, it, isWide)
                }
            }
        }
    }
}

/** The day, and whose Home this is for somebody with more than one family. */
private fun PageSession.homeEyebrow(now: Date): String? = familyDetails(
    FamilyDay.longDay(now, copy.locale),
    route.teams.takeIf { it.size > 1 }?.firstOrNull { it.id == route.team }?.directoryName,
)

/** From here Home stands in two columns. */
private val TWO_COLUMNS_FROM = 760.dp
private val COLUMN_GAP = 64.dp
private const val LEFT_SHARE = 1.4f

/** The person's own picture is their way to Me; a young child has no other. */
@Composable
private fun FamilyToMe(session: PageSession, base: FamilyHomeState.Base?) = NessiePressable(
    { session.open(FamilyPaths.MYSELF) }, Modifier.testTag("family.home.me"), feedback = NessieFeedback.Fade,
    label = session.fam("home.me"),
) {
    if (base == null) NessieIcon(NessieIconName.Person)
    else FamilyDisc(session, base.viewer.userId, base.name, base.colours[base.viewer.userId])
}

@Composable
private fun FamilyHomeCards(session: PageSession, state: FamilyHomeState, base: FamilyHomeState.Base, isWide: Boolean) {
    val layout = FamilyHome.layout(base.viewer)

    @Composable
    fun cards(cards: List<FamilyHomeCard>, modifier: Modifier = Modifier) =
        Column(modifier, verticalArrangement = Arrangement.spacedBy(FamSpace.section)) {
            cards.forEach { card -> key(card) { FamilyHomeCardView(session, state, base, card) } }
        }
    if (!isWide) return cards(layout.all)
    Column(verticalArrangement = Arrangement.spacedBy(FamSpace.section)) {
        if (base.viewer.presentation == FamilyPresentation.GrownUp) {
            Row(horizontalArrangement = Arrangement.spacedBy(COLUMN_GAP)) {
                cards(layout.top, Modifier.weight(LEFT_SHARE))
                Spacer(Modifier.weight(1f))
            }
        } else {
            cards(layout.top)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(COLUMN_GAP)) {
            cards(layout.left, Modifier.weight(LEFT_SHARE))
            cards(layout.right, Modifier.weight(1f))
        }
    }
}
