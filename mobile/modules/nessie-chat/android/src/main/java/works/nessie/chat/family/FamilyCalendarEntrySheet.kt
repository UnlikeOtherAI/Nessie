package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

internal const val FAMILY_CALENDARS = "/api/v1/comms/calendars"

/**
 * How the entry sheet ended: left alone, an entry changed or removed, or a new one written (the
 * event as the server holds it, so the page can show it and take it back).
 */
internal sealed interface FamilyEntryOutcome {
    object Cancelled : FamilyEntryOutcome
    object Changed : FamilyEntryOutcome
    class Added(val event: JSONObject) : FamilyEntryOutcome
}

/** The form as its parts read and change it. `change` does nothing while the form is closed. */
private class FamilyEntryForm(
    val session: PageSession,
    val draft: FamilyEntryDraft,
    val refused: FamilyEntryDraft.Problem?,
    val enabled: Boolean,
    val change: (FamilyEntryDraft) -> Unit,
)

/**
 * An entry of the family's calendar, in the order a family says it: what, when, who it is for,
 * where, and the rest behind More. The calendar is the team's own, kept in Nessie
 * (docs/standards/nessie-calendars.md): a new entry goes on the family's calendar, which the first
 * entry makes when the family has none. Who is never filled in silently: the form waits for an
 * answer, unless the page was showing one person's week or a child adds to their own. An entry the
 * reader may not change is shown with its fields closed. `people` is everybody in the family
 * (`userId`, `displayName`, `self`); `onClose` is called once.
 */
@Composable
internal fun FamilyCalendarEntrySheet(
    session: PageSession, target: FamilyEntryTarget, familyCalendar: JSONObject?, familyName: String,
    people: List<JSONObject>, child: Boolean, onClose: (FamilyEntryOutcome) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var draft by remember(target) {
        mutableStateOf(when (target) {
            is FamilyEntryTarget.New -> FamilyEntryDraft.new(target.day, target.person)
            is FamilyEntryTarget.Existing -> FamilyEntryDraft.of(target.event)
        })
    }
    var refused by remember(target) { mutableStateOf<FamilyEntryDraft.Problem?>(null) }
    var failed by remember(target) { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf(false) }
    // What is already filled in is never hidden.
    var showsMore by remember(target) { mutableStateOf(draft.hasLastDay || draft.notes.isNotEmpty()) }
    val existing = target as? FamilyEntryTarget.Existing
    val readOnly = existing != null && !existing.calendar.optBoolean("canChange")
    // A person's own calendar names nobody: its entries are that person's time.
    val personal = existing?.calendar?.text("kind") == "person"
    val enabled = !readOnly && !saving

    val form = FamilyEntryForm(session, draft, refused, enabled) { next ->
        if (enabled) {
            draft = next
            // An answer takes its own complaint away.
            if (refused == FamilyEntryDraft.Problem.Title && next.title.isNotBlank()) refused = null
            if (refused == FamilyEntryDraft.Problem.Who && next.whoChosen) refused = null
        }
    }

    fun finish(write: suspend () -> FamilyEntryOutcome) {
        saving = true
        failed = false
        scope.launch {
            val outcome = familyOptional(write)
            saving = false
            if (outcome != null) onClose(outcome) else failed = true
        }
    }

    fun save() {
        if (!enabled) return
        val written = draft.write(personal)
        val body = written.event
        if (body == null) {
            refused = written.problem
            if (written.problem == FamilyEntryDraft.Problem.LastDay) showsMore = true
            return
        }
        refused = null
        finish {
            if (existing != null) {
                session.exchange("$FAMILY_CALENDARS/events/${segment(existing.event.id)}", "PUT", body)
                FamilyEntryOutcome.Changed
            } else {
                val calendar = familyCalendar?.id.orEmpty().ifEmpty {
                    session.post(FAMILY_CALENDARS, JSONObject().put("kind", "team").put("name", familyName)).id
                }
                check(calendar.isNotEmpty())
                FamilyEntryOutcome.Added(session.post("$FAMILY_CALENDARS/${segment(calendar)}/events", body))
            }
        }
    }

    val title = when {
        readOnly -> draft.title.ifEmpty { session.fam("calendar.untitled") }
        existing == null -> session.fam("calendar.entry.newTitle")
        else -> session.fam("calendar.entry.editTitle")
    }
    NessieSheet(
        title,
        isPresented = true,
        onClose = { if (!saving) onClose(FamilyEntryOutcome.Cancelled) },
        size = NessieSheetSize.Large,
        confirm = if (readOnly) null else NessieSheetAction(
            session.fam(if (existing == null) "calendar.entry.add" else "calendar.entry.save"),
            enabled = !saving, isLoading = saving,
        ) { save() },
    ) {
        if (readOnly) NessiePageMargin { NessieNotice(session.fam("calendar.entry.readOnly")) }
        if (failed) FamilyRefusalLine(session.fam("calendar.entry.failed"))
        val untitled = refused == FamilyEntryDraft.Problem.Title
        NessiePageMargin {
            NessieFormField(
                session.fam("calendar.entry.what"), isRequired = true,
                error = if (untitled) session.fam("calendar.entry.titleRequired") else null,
            ) {
                NessieTextField(
                    draft.title, { form.change(draft.copy(title = it)) },
                    session.fam("calendar.entry.whatPlaceholder"), hasError = untitled, enabled = enabled,
                )
            }
        }
        FamilyEntryWhen(form)
        if (!personal) FamilyEntryWho(form, people, child, isNew = existing == null, readOnly = readOnly)
        NessiePageMargin {
            NessieFormField(session.fam("calendar.entry.where")) {
                NessieTextField(
                    draft.location, { form.change(draft.copy(location = it)) }, session.fam("calendar.entry.where"),
                    enabled = enabled,
                )
            }
        }
        FamilyEntryMore(form, showsMore) { showsMore = it }
        if (existing != null && !readOnly) NessiePageMargin {
            NessieButton(
                session.fam("calendar.entry.remove"), onClick = { confirmRemove = true }, icon = NessieIconName.Trash,
                variant = NessieButtonVariant.Plain, destructive = true, fullWidth = true, enabled = !saving,
            )
        }
    }
    NessieConfirm(
        isPresented = confirmRemove,
        title = session.fam("calendar.entry.removeAsk"),
        confirmTitle = session.fam("calendar.entry.remove"),
        cancelTitle = session.fam("calendar.entry.keep"),
        onConfirm = {
            confirmRemove = false
            if (existing != null && !readOnly) {
                finish {
                    session.exchange("$FAMILY_CALENDARS/events/${segment(existing.event.id)}", "DELETE")
                    FamilyEntryOutcome.Changed
                }
            }
        },
        onDismiss = { confirmRemove = false },
    )
}

/** Today, Tomorrow or a day; the whole day until a time is asked for, then a start and an end. */
@Composable
private fun FamilyEntryWhen(form: FamilyEntryForm) {
    val session = form.session
    val draft = form.draft
    val today = FamilyDay.startOfDay(Date())
    val tomorrow = FamilyDay.adding(1, today)
    // A last day never comes before the first.
    fun onDay(day: Date) =
        form.change(draft.copy(day = day, lastDay = if (draft.lastDay.before(day)) day else draft.lastDay))
    NessieSectionHeader(session.fam("calendar.entry.when"))
    NessieChipStrip {
        NessieChip(session.fam("calendar.today"), isSelected = draft.day == today, onClick = { onDay(today) })
        NessieChip(
            session.fam("calendar.tomorrow"), isSelected = draft.day == tomorrow, onClick = { onDay(tomorrow) })
    }
    if (form.refused == FamilyEntryDraft.Problem.Time) FamilyRefusalLine(session.fam("calendar.entry.timeInvalid"))
    NessieSection {
        NessiePageMargin {
            LocalDateTimeRow(
                session.copy, session.fam("calendar.entry.day"), draft.day, { onDay(FamilyDay.startOfDay(it)) })
        }
        NessieSwitchRow(
            session.fam("calendar.allDay"), !draft.timed, { form.change(draft.copy(timed = !it)) },
            icon = NessieIconName.Clock,
        )
        if (draft.timed) {
            NessiePageMargin {
                // The end keeps its distance from a start that moves, so it never lands before it unasked.
                LocalDateTimeRow(session.copy, session.fam("calendar.entry.from"), draft.start, { start ->
                    form.change(draft.copy(start = start, end = Date(draft.end.time + start.time - draft.start.time)))
                }, mode = NessieDateMode.Time)
            }
            NessiePageMargin {
                LocalDateTimeRow(
                    session.copy, session.fam("calendar.entry.until"), draft.end,
                    { form.change(draft.copy(end = it)) }, mode = NessieDateMode.Time,
                )
            }
        }
    }
}

/**
 * A child's entry is theirs, and says who will see it. Anybody else says who it is for: everyone,
 * or the people chosen. Nothing is chosen until somebody presses.
 */
@Composable
private fun FamilyEntryWho(
    form: FamilyEntryForm, people: List<JSONObject>, child: Boolean, isNew: Boolean, readOnly: Boolean,
) {
    val session = form.session
    val draft = form.draft
    if (child) {
        val others = people.filter { !it.optBoolean("self") }.map { FamilyWeek.firstName(it.text("displayName")) }
        if (others.isEmpty() || readOnly) return
        val seen = session.fam("calendar.entry.audience", "names" to session.famList(others))
        val yours = if (isNew) session.fam("calendar.entry.yours") else null
        NessiePageMargin { NessieNotice(listOfNotNull(yours, seen).joinToString(" ")) }
        return
    }
    if (form.refused == FamilyEntryDraft.Problem.Who) FamilyRefusalLine(session.fam("calendar.entry.whoRequired"))
    val colours = FamilyColour.byId(people)
    NessieSection(title = session.fam("calendar.entry.who")) {
        FamilyColourMarked(listOf(null)) {
            NessieChoiceRow(
                session.fam("calendar.entry.everyone"), draft.whoChosen && draft.people.isEmpty(),
                { form.change(draft.copy(people = emptySet(), whoChosen = true)) }, kind = NessieChoiceKind.Multiple,
            )
        }
        people.forEach { person ->
            val id = person.text("userId")
            key(id) {
                FamilyColourMarked(listOf(colours[id])) {
                    NessieChoiceRow(
                        if (person.optBoolean("self")) session.fam("calendar.people.you")
                        else FamilyWeek.firstName(person.text("displayName")),
                        id in draft.people,
                        {
                            val next = if (id in draft.people) draft.people - id else draft.people + id
                            // Taking the last person away leaves the question open again.
                            form.change(draft.copy(people = next, whoChosen = next.isNotEmpty()))
                        },
                        kind = NessieChoiceKind.Multiple,
                    )
                }
            }
        }
    }
}

/** What most entries never need: a last day and a note. */
@Composable
private fun FamilyEntryMore(form: FamilyEntryForm, isExpanded: Boolean, onToggle: (Boolean) -> Unit) {
    val session = form.session
    val draft = form.draft
    NessieDisclosure(session.fam("calendar.entry.more"), isExpanded, onToggle) {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
            if (form.refused == FamilyEntryDraft.Problem.LastDay) {
                FamilyRefusalLine(session.fam("calendar.entry.lastDayInvalid"))
            }
            NessieSection(footer = session.fam("calendar.entry.lastDayHelp")) {
                NessieSwitchRow(
                    session.fam("calendar.entry.lastDay"), draft.hasLastDay,
                    { form.change(draft.copy(hasLastDay = it)) },
                )
                if (draft.hasLastDay) NessiePageMargin {
                    LocalDateTimeRow(
                        session.copy, session.fam("calendar.entry.lastDay"), draft.lastDay,
                        { form.change(draft.copy(lastDay = FamilyDay.startOfDay(it))) }, min = draft.day,
                    )
                }
            }
            NessiePageMargin {
                NessieFormField(session.fam("calendar.entry.note")) {
                    NessieTextArea(
                        draft.notes, { form.change(draft.copy(notes = it)) }, session.fam("calendar.entry.note"),
                        minLines = 2, maxLines = 6, enabled = form.enabled,
                    )
                }
            }
        }
    }
}
