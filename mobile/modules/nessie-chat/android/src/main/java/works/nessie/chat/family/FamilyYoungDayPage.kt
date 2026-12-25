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
import androidx.compose.ui.semantics.clearAndSetSemantics
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.util.Date
import java.util.Locale
import works.nessie.ui.*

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

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { actions.refresh() },
        topBar = { NessieTopBar(session.fam("calendar.myDay")) },
    ) {
        when {
            data == null && read.failed ->
                NessieErrorState(session.fam("calendar.weekError"), onRetry = actions::refresh)
            data == null -> NessieSkeleton(variant = NessieSkeletonVariant.Cards)
            else -> {
                val moments = FamilyWeek.youngMoments(data.today.entries, data.now)
                if (moments.isEmpty()) {
                    // An evening with the day behind it is not a day with nothing on.
                    val hadSomething = data.today.entries.any { it.kind != FamilyEntryKind.Item }
                    NessieEmptyState(
                        session.fam(if (hadSomething) "calendar.young.allDone" else "calendar.young.nothingToday"),
                        icon = if (hadSomething) NessieIconName.CheckCircle else NessieIconName.Sun,
                    )
                } else {
                    moments.forEach { moment ->
                        key(moment.entry.id) { FamilyYoungCard(session, moment, false, data.faces, voice::say) }
                    }
                }
                NessieDisclosure(session.fam("calendar.tomorrow"), showsTomorrow, { showsTomorrow = it }) {
                    FamilyYoungTomorrow(session, data, voice::say)
                }
                NessiePageMargin {
                    NessieButton(
                        session.fam("calendar.young.ask"), onClick = { session.open(data.chat) },
                        icon = NessieIconName.Message, variant = NessieButtonVariant.Primary, fullWidth = true,
                    )
                }
                if (data.others.isNotEmpty()) FamilySeenBy(session, data.others, voice::say)
            }
        }
    }
}

@Composable
private fun FamilyYoungTomorrow(session: PageSession, data: FamilyYoungData, say: (String) -> Unit) {
    val later = data.tomorrow.entries.filter { it.kind != FamilyEntryKind.Item }.map {
        FamilyYoungMoment(it, if (it.allDay) FamilyYoungMoment.Stage.AllDay else FamilyYoungMoment.Stage.Later)
    }
    if (later.isEmpty()) {
        NessiePageMargin {
            NessieText(session.fam("calendar.young.nothingTomorrow"), color = NessieColorRole.InkMuted)
        }
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
        later.forEach { moment ->
            key(moment.entry.id) { FamilyYoungCard(session, moment, true, data.faces, say) }
        }
    }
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
    NessiePageMargin {
        NessiePressable({ say(spoken) }, label = spoken) {
            // The press says the whole card, so its parts are not read a second time.
            NessieCard(Modifier.clearAndSetSemantics { }) {
                Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12), verticalAlignment = Alignment.Top) {
                    NessieIcon(
                        if (daylight) NessieIconName.Sun else NessieIconName.Moon, size = NessieIconSize.Xl,
                        color = if (daylight) NessieColorRole.Warning else NessieColorRole.Info,
                    )
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
                        if (label != null) {
                            val now = moment.stage == FamilyYoungMoment.Stage.Now
                            NessiePill(label, tone = if (now) NessieTone.Success else NessieTone.Accent)
                        }
                        NessieText(title, role = NessieTextRole.Title)
                        NessieText(words, color = NessieColorRole.InkMuted)
                        if (entry.location.isNotEmpty()) NessieText(entry.location, color = NessieColorRole.InkMuted)
                    }
                    FamilyColourDots(if (entry.named.isEmpty()) listOf(null) else people.map { it.colour })
                    if (people.isEmpty()) {
                        NessieAvatar(session.fam("calendar.wholeFamily"), icon = NessieIconName.Users)
                    } else {
                        NessieAvatarStack(people.map { it.name }, size = NessieAvatarSize.Md)
                    }
                }
            }
        }
    }
}

/** Who can see this day, by their faces; pressing it says so aloud. */
@Composable
private fun FamilySeenBy(session: PageSession, others: List<FamilyFace>, say: (String) -> Unit) {
    val seen = session.fam("calendar.young.seenBy", "names" to session.famList(others.map { it.said }))
    NessiePageMargin {
        NessiePressable({ say(seen) }, feedback = NessieFeedback.Fade, label = seen) {
            Row(
                Modifier.fillMaxWidth().clearAndSetSemantics { },
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                FamilyColourDots(others.map { it.colour })
                NessieAvatarStack(others.map { it.name }, limit = 5)
                NessieText(seen, Modifier.weight(1f), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            }
        }
    }
}
