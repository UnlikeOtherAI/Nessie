package works.nessie.chat

import android.content.Context
import android.net.Uri
import android.speech.tts.TextToSpeech
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.util.Date
import java.util.Locale
import works.nessie.family.ui.*
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessiePressable

private const val KEEP_FRESH_MS = 5 * 60_000L

/**
 * Reads a sentence aloud in the reader's language with the device's own voice, for somebody who
 * cannot read yet. A new sentence stops the one before it, and leaving the screen stops it too.
 */
private class FamilyVoice(context: Context, private val locale: Locale) : TextToSpeech.OnInitListener {
    private var ready = false
    /** Asked for before the device's voice had started. */
    private var waiting: String? = null
    private val speech = TextToSpeech(context.applicationContext, this)

    override fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) return
        speech.setLanguage(locale)
        ready = true
        waiting?.let(::say)
        waiting = null
    }

    fun say(text: String) {
        if (ready) speech.speak(text, TextToSpeech.QUEUE_FLUSH, null, "family-day") else waiting = text
    }

    fun stop() {
        waiting = null
        if (ready) speech.stop()
    }

    fun close() {
        waiting = null
        speech.shutdown()
    }
}

private class FamilyYoungData(
    val today: FamilyWeekDay,
    val tomorrow: FamilyWeekDay,
    val faces: Map<String, FamilyFace>,
    /** Everybody else in the family: they can see this day. */
    val others: List<FamilyFace>,
    /** The family chat, where "Ask a grown-up" goes. */
    val chat: String,
    /** The moment the day was read: what is over by then is left out. */
    val now: Date,
)

private suspend fun PageSession.familyYoungDay(viewer: FamilyViewer): FamilyYoungData = coroutineScope {
    val now = Date()
    val start = FamilyDay.startOfDay(now)
    val rooms = async { familyOptional { projRows("/api/v1/messaging/channels") } }
    val week = projObj(
        "/api/v1/comms/calendar/team-week?from=" + Uri.encode(FamilyDay.iso(start)) +
            "&to=" + Uri.encode(FamilyDay.iso(FamilyDay.adding(2, start))))
    val people = familyFaces(week)
    val own = people.firstOrNull { it.isSelf }?.id ?: viewer.userId
    val days = FamilyWeek.layout(week, start, count = 2).map { it.shownFor(own) }
    val chat = rooms.await()?.let(::familyMainChat)?.let { FamilyPaths.conversation(it.id) }
    FamilyYoungData(
        days[0], days[1], people.associateBy { it.id }, people.filter { !it.isSelf }, chat ?: FamilyPaths.CHATS, now)
}

/**
 * A young child's calendar is one screen (docs/plans/2026-12-22-family-redesign/calendar.md →
 * Children): what is on now, what is next, and tomorrow behind a press. Large cards with the faces
 * of who is involved, a sun or a moon for the part of the day, and a press that reads the card
 * aloud. Nothing is added here: "Ask a grown-up" opens the family chat. The people who can see the
 * day are shown by their faces, and read aloud too.
 */
@Composable
internal fun FamilyYoungDayPage(session: PageSession, viewer: FamilyViewer) {
    val actions = rememberActions()
    val locale = session.copy.locale
    val context = LocalContext.current
    var showsTomorrow by remember { mutableStateOf(false) }
    val voice = remember(context, locale) { FamilyVoice(context, locale) }
    DisposableEffect(voice) { onDispose { voice.close() } }
    // Nothing goes on being read out behind another screen or another app.
    val visible = visibleReadKey()
    LaunchedEffect(visible) { if (visible == null) voice.stop() }

    val read = readPage(session.route.owner, actions.version) { session.familyYoungDay(viewer) }
    // The day is read again when the child comes back to it and every five minutes while it can
    // be seen, so "Now" and "Next" move on and a screen left open overnight shows the new day.
    RefreshVisiblePage(session, read.loading, KEEP_FRESH_MS) { actions.refresh() }
    val data = read.value

    FamilyScreen(
        session, session.fam("calendar.myDay"), spacing = FamSpace.page, onRefresh = { actions.refresh() },
    ) {
        FamilyStack(spacing = FamSpace.page) {
            FamilyLoad(session, read, session.fam("calendar.weekError"), retry = actions::refresh) { data ->
                FamilyYoungDay(session, data, showsTomorrow, { showsTomorrow = it }, voice::say)
            }
        }
    }
}

@Composable
private fun FamilyYoungDay(
    session: PageSession, data: FamilyYoungData, showsTomorrow: Boolean, showTomorrow: (Boolean) -> Unit,
    say: (String) -> Unit,
) {
    val moments = FamilyWeek.youngMoments(data.today.entries, data.now)
    if (moments.isEmpty()) {
        // An evening with the day behind it is not a day with nothing on.
        val hadSomething = data.today.entries.any { it.kind != FamilyEntryKind.Item }
        FamEmpty(
            session.fam(if (hadSomething) "calendar.young.allDone" else "calendar.young.nothingToday"),
            icon = if (hadSomething) NessieIconName.CheckCircle else NessieIconName.Sun,
        )
    } else {
        FamilyYoungCards(session, moments, false, data.faces, say)
    }
    FamButton(
        session.fam("calendar.tomorrow"), { showTomorrow(!showsTomorrow) },
        Modifier.testTag("family.young.tomorrow").semantics { selected = showsTomorrow },
        icon = if (showsTomorrow) NessieIconName.ChevronUp else NessieIconName.ChevronDown, tone = FamButtonTone.Quiet,
    )
    if (showsTomorrow) {
        val later = data.tomorrow.entries.filter { it.kind != FamilyEntryKind.Item }.map {
            FamilyYoungMoment(it, if (it.allDay) FamilyYoungMoment.Stage.AllDay else FamilyYoungMoment.Stage.Later)
        }
        if (later.isEmpty()) FamQuiet(session.fam("calendar.young.nothingTomorrow"))
        else FamilyYoungCards(session, later, true, data.faces, say)
    }
    FamButton(
        session.fam("calendar.young.ask"), { session.open(data.chat) }, Modifier.testTag("family.young.ask"))
    if (data.others.isNotEmpty()) FamilySeenBy(session, data.others, say)
}

@Composable
private fun FamilyYoungCards(
    session: PageSession, moments: List<FamilyYoungMoment>, tomorrow: Boolean, faces: Map<String, FamilyFace>,
    say: (String) -> Unit,
) = Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    moments.forEach { key(it.entry.id) { FamilyYoungCard(session, it, tomorrow, faces, say) } }
}

private fun PageSession.said(part: FamilyDayPart): String = fam(
    "calendar.young.part." + when (part) {
        FamilyDayPart.Morning -> "morning"
        FamilyDayPart.Afternoon -> "afternoon"
        FamilyDayPart.Evening -> "evening"
        FamilyDayPart.Night -> "night"
    },
)

/**
 * One thing in a young child's day: a sun or a moon for the part of the day, what it is, when in
 * words, where, and the faces of who is involved. Pressing it reads it aloud. Tomorrow's cards say
 * neither "Now" nor "Next".
 */
@Composable
private fun FamilyYoungCard(
    session: PageSession, moment: FamilyYoungMoment, tomorrow: Boolean, faces: Map<String, FamilyFace>,
    say: (String) -> Unit,
) {
    val entry = moment.entry
    val people = entry.named.mapNotNull { faces[it] }
    val title = if (entry.isBusy) session.fam("calendar.busy")
        else entry.title.orEmpty().ifEmpty { session.fam("calendar.untitled") }
    val label = when (moment.stage.takeIf { !tomorrow }) {
        FamilyYoungMoment.Stage.Now -> session.fam("calendar.young.now")
        FamilyYoungMoment.Stage.Next -> session.fam("calendar.young.next")
        else -> null
    }
    val words = if (entry.allDay) session.fam("calendar.allDay") else session.fam(
        "calendar.young.time", "part" to session.said(FamilyDayPart.of(entry.start)),
        "time" to FamilyDay.time(entry.start, session.copy.locale),
    )
    // Who else is in it, as a sentence: the whole family, or the others by name.
    val others = people.filter { !it.isSelf }.map { it.said }
    val company = when {
        entry.named.isEmpty() -> session.fam("calendar.young.withFamily")
        others.isEmpty() -> null
        else -> session.fam("calendar.young.with", "names" to session.famList(others))
    }
    val spoken = listOfNotNull(label, title, words, entry.location, company).filter { it.isNotEmpty() }
        .joinToString(". ")
    val daylight = entry.allDay || FamilyDayPart.of(entry.start).isDaylight
    FamMoment(
        title, words, spoken, icon = if (daylight) NessieIconName.Sun else NessieIconName.Moon,
        colour = people.singleOrNull()?.colour ?: FamPersonColour.Family,
        people = people.map { it.person }.ifEmpty { listOf(session.wholeFamily()) }, onClick = { say(spoken) },
        modifier = Modifier.testTag("family.young.card"), stage = label, place = entry.location,
        isNow = !tomorrow && moment.stage == FamilyYoungMoment.Stage.Now,
    )
}

/** Who can see this day, by their faces; pressing it says so aloud. */
@Composable
private fun FamilySeenBy(session: PageSession, others: List<FamilyFace>, say: (String) -> Unit) {
    val seen = session.fam("calendar.young.seenBy", "names" to session.famList(others.map { it.said }))
    NessiePressable({ say(seen) }, feedback = NessieFeedback.Fade, label = seen) {
        Row(
            Modifier.fillMaxWidth().clearAndSetSemantics { }, horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FamPeople(others.map { it.person }, most = 6)
            FamText(seen, FamType.Note, Modifier.weight(1f), colour = LocalFamPalette.current.inkMuted)
        }
    }
}
