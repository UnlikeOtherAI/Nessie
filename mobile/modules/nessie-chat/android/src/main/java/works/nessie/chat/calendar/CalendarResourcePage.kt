package works.nessie.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal const val PLAN_THINGS = "/api/v1/comms/calendar"
internal val planColours = listOf("orange", "blue", "green", "violet", "pink", "sun")
internal val bookableKinds = listOf("vehicle", "equipment", "room")

/**
 * A crew, a place or a van as it is being changed: what was typed or chosen
 * shows at once and saves by itself. A choice saves at once, what is typed
 * when the typing rests, one save after another.
 */
internal class PlanDraft(private val session: PageSession, private val path: String, private val saved: () -> Unit) {
    // Its own scope, and a session that outlives the page, held from the first change until it is saved:
    // a person may leave before the typing rests.
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var kept: KeptPage? = null
    private val turn = Mutex()
    private var rest: Job? = null
    private var waiting by mutableStateOf(emptyMap<String, Any>())
    private var shown by mutableStateOf(emptyMap<String, Any>())
    var state by mutableStateOf(NessieSaveState.Idle)
        private set

    fun of(row: JSONObject): JSONObject = JSONObject(row.toString()).also { shown.forEach { (key, value) -> it.put(key, value) } }

    fun set(vararg change: Pair<String, Any>, typed: Boolean = false) {
        shown = shown + change
        waiting = waiting + change
        if (kept == null) kept = session.keep()
        rest?.cancel()
        rest = scope.launch {
            if (typed) delay(700)
            save()
        }
    }

    /** What is waiting is saved now: the page is being left, or the person asked again. */
    fun save() {
        scope.launch {
            turn.withLock {
                val sending = waiting
                if (sending.isEmpty()) return@withLock
                if (kept == null) kept = session.keep()
                waiting = emptyMap()
                state = NessieSaveState.Saving
                try {
                    (kept?.session ?: session).exchange(path, "PATCH",
                        JSONObject().also { sending.forEach { (key, value) -> it.put(key, value) } })
                    saved()
                    if (waiting.isEmpty()) state = NessieSaveState.Saved
                } catch (failed: Exception) {
                    waiting = sending + waiting
                    state = NessieSaveState.Failed
                    if (failed is CancellationException) throw failed
                } finally {
                    if (state != NessieSaveState.Saving) {
                        kept?.release?.invoke()
                        kept = null
                    }
                }
            }
        }
    }

    /** Once the row says what was typed, the row is what is shown. */
    fun settle(row: JSONObject) {
        val left = shown.filter { (key, value) -> key in waiting || row.opt(key)?.toString() != value.toString() }
        if (left.size != shown.size) shown = left
    }
}

/** One crew, place or bookable thing (`/calendar/{crews,places,bookables}/:id`): what it is, and everything planned for it. */
@Composable
internal fun CalendarResourcePage(session: PageSession, kind: String, id: String) {
    val actions = rememberActions()
    // Removing is at the end of a long page, so what went wrong with it is said there and not at the top.
    val removal = rememberActions()
    val read = readPlanSetup(session, actions.version)
    val plan = remember(read.value) { read.value?.let(::PlanAround) }
    val row = plan?.schedule?.rows(kind)?.firstOrNull { it.id == id }
    val canPlan = plan?.schedule?.optBoolean("canPlan") == true
    val path = "$PLAN_THINGS/$kind/${segment(id)}"
    val draft = remember(path) { PlanDraft(session, path, actions::refresh) }
    DisposableEffect(draft) { onDispose { draft.save() } }
    LaunchedEffect(row?.toString()) { row?.let(draft::settle) }
    KeepPlanFresh(session, path, read, actions, draft.state == NessieSaveState.Saving || removal.busy != null)
    var removing by remember { mutableStateOf(false) }
    val value = row?.let { if (canPlan) draft.of(it) else it }

    ClientsNativeScreen(session, value?.text("name") ?: session.plan("resource.one.$kind"), actions, read, session.plan("error"),
        subtitle = value?.let { session.plan("resource.one.$kind") }) {
        if (plan == null) return@ClientsNativeScreen
        if (value == null) {
            NessieEmptyState(session.plan("resource.gone"), message = session.plan("resource.goneHelp"), icon = NessieIconName.Calendar)
            return@ClientsNativeScreen
        }
        if (canPlan) {
            ResourceFields(session, plan, kind, value, draft)
            if (draft.state != NessieSaveState.Idle) NessiePageMargin { NessieSaveStatus(draft.state, onRetry = draft::save) }
        } else ResourceFacts(session, plan, kind, value)
        if (kind == "places") DirectionsRow(session, value.text("address"))
        PlannedEvents(session, when (kind) { "crews" -> "crew"; "places" -> "place"; else -> "bookable" }, id, actions.version) { form, around ->
            when (kind) {
                "crews" -> around.withCrew(form, id)
                "places" -> form.copy(place = id)
                else -> form.copy(bookables = listOf(id))
            }
        }
        if (canPlan) {
            removal.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            PageButton(session.plan("resource.remove.$kind"), removal.busy == null) { removing = true }
        }
        NessieConfirm(removing, session.plan("resource.removeAsk", "name" to value.text("name")), session.plan("remove"),
            session.plan("cancel"), {
                removal.submit("remove", session.plan("problem.failed")) {
                    session.exchange(path, "DELETE")
                    session.emit("back")
                }
            }, { removing = false }, session.plan("resource.removeHelp.$kind"))
    }
}

@Composable
private fun TypedField(
    label: String, value: String, limit: Int, help: String? = null, lines: Boolean = false, change: (String) -> Unit,
) {
    // The field keeps its own text, so a save coming back never moves what is being typed.
    var text by remember { mutableStateOf(value) }
    NessiePageMargin {
        NessieFormField(label, help = help) {
            if (lines) NessieTextArea(text, { text = it.take(limit); change(text) }, label)
            else NessieTextField(text, { text = it; change(it) }, label, maxLength = limit)
        }
    }
}

private fun chosenOrNone(value: String): Any = value.ifEmpty { null } ?: JSONObject.NULL

@Composable
private fun ResourceFields(session: PageSession, plan: PlanAround, kind: String, row: JSONObject, draft: PlanDraft) {
    TypedField(session.plan("resource.name"), row.text("name"), 120) { if (it.isNotBlank()) draft.set("name" to it.trim(), typed = true) }
    when (kind) {
        "crews" -> CrewFields(session, plan, row, draft)
        "places" -> {
            TypedField(session.plan("place.address"), row.text("address"), 500) { draft.set("address" to it, typed = true) }
            TypedField(session.plan("field.notes"), row.text("notes"), 5000, session.plan("place.notesHelp"), true) {
                draft.set("notes" to it, typed = true)
            }
        }
        else -> {
            val what = row.text("kind")
            PlanChoice(session.plan("bookable.what"), what, bookableKinds.map { NessieOption(it, session.plan("bookable.one.$it")) },
                icon = NessieIconName.Tools) { draft.set("kind" to it) }
            TypedField(session.plan("bookable.detail.$what"), row.text("detail"), 200) { draft.set("detail" to it, typed = true) }
            if (what != "equipment") TypedField(session.plan("bookable.seats.$what"),
                if (row.isNull("seats")) "" else row.optInt("seats").toString(), 3) { typed ->
                draft.set("seats" to (typed.toIntOrNull()?.takeIf { it in 1..500 } ?: JSONObject.NULL), typed = true)
            }
            TypedField(session.plan("field.notes"), row.text("notes"), 5000, session.plan("bookable.notesHelp"), true) {
                draft.set("notes" to it, typed = true)
            }
        }
    }
}

/** A crew: who is in it and leads it, where it sets out from and what it takes. A shift given to it starts with all of that. */
@Composable
private fun CrewFields(session: PageSession, plan: PlanAround, row: JSONObject, draft: PlanDraft) {
    val members = row.cardStrings("members")
    NessieSection(footer = session.plan("crew.membersHelp")) {
        PlanChoices(session.plan("crew.members"), members, session.planPeople(plan.people), session.plan("field.addPerson"),
            NessieIconName.Users) { chosen ->
            // Somebody who leaves the crew no longer leads it.
            if (row.text("leadUserId") in chosen) draft.set("members" to JSONArray(chosen))
            else draft.set("members" to JSONArray(chosen), "leadUserId" to JSONObject.NULL)
        }
        PlanChoice(session.plan("field.lead"), row.text("leadUserId"),
            session.planPeople(plan.people.filter { it.text("userId") in members }), session.plan("none"), NessieIconName.Flag) {
            draft.set("leadUserId" to chosenOrNone(it))
        }
        PlanChoice(session.plan("crew.place"), row.text("placeId"), plan.places.planOptions("address", NessieIconName.Pin),
            session.plan("none"), NessieIconName.Pin) { draft.set("placeId" to chosenOrNone(it)) }
        if (plan.bookables.isNotEmpty()) PlanChoices(session.plan("crew.bookables"), row.cardStrings("bookableIds"),
            plan.bookables.planOptions("detail", NessieIconName.Tools), session.plan("bookable.add"), NessieIconName.Tools) {
            draft.set("bookableIds" to JSONArray(it))
        }
        CrewColourMarked(row.text("colour")) {
            PlanChoice(session.plan("crew.colour"), row.text("colour"), planColours.map { NessieOption(it, session.plan("colour.$it")) },
                session.plan("none")) { draft.set("colour" to chosenOrNone(it)) }
        }
    }
    TypedField(session.plan("field.notes"), row.text("notes"), 5000, session.plan("crew.notesHelp"), true) {
        draft.set("notes" to it, typed = true)
    }
}

/** The row that names a crew's colour, with the colour beside it. The row says it in words, so the dot stays silent. */
@Composable
private fun CrewColourMarked(colour: String, row: @Composable () -> Unit) {
    val tone = NessiePersonTone.entries.firstOrNull { it.name.equals(colour, ignoreCase = true) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.padding(start = NessieSpace.s8)) { NessieDot(tone = NessieTone.Neutral, person = tone) }
        Box(Modifier.weight(1f)) { row() }
    }
}

/** The same three things for somebody who does not plan: everything they say, nothing to press but where each leads. */
@Composable
private fun ResourceFacts(session: PageSession, plan: PlanAround, kind: String, row: JSONObject) {
    when (kind) {
        "crews" -> {
            val members = row.cardStrings("members")
            NessieSection(title = session.plan("crew.members")) {
                if (members.isEmpty()) PageNote(session.plan("none"))
                members.forEach { user ->
                    val name = session.planName(plan.people.firstOrNull { it.text("userId") == user })
                    NessieListRow(name, leading = NessieRowLeading.Avatar(name),
                        accessory = if (row.text("leadUserId") == user) NessieRowAccessory.Value(session.plan("leads")) else NessieRowAccessory.Chevron,
                        onClick = { session.open(clientsQuery("/calendar", mapOf("tab" to "team", "view" to "week", "people" to user))) })
                }
            }
            val place = plan.places.firstOrNull { it.id == row.text("placeId") }
            val taken = plan.bookables.filter { it.id in row.cardStrings("bookableIds") }
            if (place != null || taken.isNotEmpty()) NessieSection {
                place?.let {
                    NessieListRow(it.text("name"), meta = session.plan("crew.place"), leading = NessieRowLeading.Icon(NessieIconName.Pin),
                        accessory = NessieRowAccessory.Chevron, onClick = { session.open("/calendar/places/${segment(it.id)}") })
                }
                taken.forEach {
                    NessieListRow(it.text("name"), subtitle = it.text("detail").ifBlank { null },
                        leading = NessieRowLeading.Icon(NessieIconName.Tools), accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open("/calendar/bookables/${segment(it.id)}") })
                }
            }
        }
        "places" -> if (row.text("address").isNotBlank()) NessieSection { NessieValueRow(session.plan("place.address"), row.text("address")) }
        else -> NessieSection {
            val what = row.text("kind")
            NessieValueRow(session.plan("bookable.what"), session.plan("bookable.one.$what"))
            if (row.text("detail").isNotBlank()) NessieValueRow(session.plan("bookable.detail.$what"), row.text("detail"))
            if (what != "equipment" && !row.isNull("seats")) NessieValueRow(session.plan("bookable.seats.$what"), row.optInt("seats").toString())
        }
    }
    if (row.text("notes").isNotBlank()) NessieSection(title = session.plan("field.notes")) { CardText(row.text("notes")) }
}
