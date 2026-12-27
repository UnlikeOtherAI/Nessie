package works.nessie.chat

import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.ULocale
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalConfiguration
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

internal data class RecordContacts(val contacts: List<JSONObject>, val linked: Set<String>)

/** Never promote a different contact if a move or merge invalidated the first link. */
internal fun resolveRecordContacts(
    team: String, rows: List<JSONObject>, responses: Map<String, JSONObject>,
): RecordContacts {
    val contacts = rows.groupBy { it.text("contactId") }.map { (id, links) ->
        val response = requireNotNull(responses[id])
        val contact = response.obj("contact")
        require(id.isNotEmpty() && response.text("status") == "ready" && contact.id == id &&
            contact.text("teamId") == team)
        val identities = contact.rows("identities").map { it.id }.toSet()
        require(links.all { it.id.isNotEmpty() && it.id in identities })
        contact
    }
    return RecordContacts(contacts, rows.map { it.id }.toSet())
}

/** The addresses linked to the record and the contacts that hold them. */
@Composable
internal fun readRecordContacts(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, id: String, role: String,
): Read<RecordContacts> {
    val path = clientsQuery("$CLIENTS_API/contact-assignments", "kind" to role, "teamId" to scope.team,
        "provider" to scope.provider, "objectId" to scope.objectId, "recordId" to id)
    val read = readPage(session.route.owner to path, actions.version) {
        val rows = if (role.isEmpty()) emptyList() else session.get(path).getJSONArray("identities").rows()
        val responses = rows.map { it.text("contactId") }.distinct().associateWith { id ->
            require(segment(id).isNotEmpty())
            session.get(contactApi(id))
        }
        resolveRecordContacts(scope.team, rows, responses)
    }
    return if (read.failed) read.copy(value = null) else read
}

/** "5 min. ago", in the language the app speaks. */
internal fun PageSession.recordSince(iso: String): String {
    val date = parseTime(iso) ?: return ""
    val seconds = maxOf(0L, (Date().time - date.time) / 1000)
    val relative = RelativeDateTimeFormatter.getInstance(ULocale.forLocale(copy.locale), null,
        RelativeDateTimeFormatter.Style.SHORT, android.icu.text.DisplayContext.CAPITALIZATION_NONE)
    val (amount, unit) = when {
        seconds < 3600 -> maxOf(1L, seconds / 60) to RelativeDateTimeFormatter.RelativeUnit.MINUTES
        seconds < 86_400 -> seconds / 3600 to RelativeDateTimeFormatter.RelativeUnit.HOURS
        seconds < 2_592_000 -> seconds / 86_400 to RelativeDateTimeFormatter.RelativeUnit.DAYS
        seconds < 31_536_000 -> seconds / 2_592_000 to RelativeDateTimeFormatter.RelativeUnit.MONTHS
        else -> seconds / 31_536_000 to RelativeDateTimeFormatter.RelativeUnit.YEARS
    }
    return relative.format(amount.toDouble(), RelativeDateTimeFormatter.Direction.LAST, unit)
}

/** How far a person has reached the team, and a second contact that is linked to them too. */
@Composable
internal fun RecordPersonIntro(
    session: PageSession, name: String, person: RecordContacts, review: (String) -> Unit,
) {
    // A phone's title row is the name's alone, as on the web.
    if (LocalConfiguration.current.smallestScreenWidthDp >= 600) {
        val contact = person.contacts.firstOrNull()
        NessieAvatar(contact?.clientsLabel() ?: name,
            image = rememberCustomerFace(rememberPictures(session), contact?.text("pictureUrl").orEmpty()))
    }
    val identities = person.contacts.flatMap { it.rows("identities") }.filter { it.id in person.linked }
    val latest = identities.maxOfOrNull { it.text("lastSeenAt") }.orEmpty()
    val channels = identities.flatMap { it.rows("endpoints") }.map { it.id }.distinct().size
    val time = session.recordSince(latest)
    val form = when {
        channels == 1 -> "one"
        session.copy.locale.language == "cs" && channels in 2..4 -> "few"
        else -> "other"
    }
    PageNote(when {
        latest.isEmpty() -> session.records("person.notReached")
        channels == 0 -> session.copy.text("ClientsRecords", "reader.lastActive", "time" to time)
        else -> session.copy.text("ClientsRecords", "contact.reached_$form", "count" to channels) + " · " +
            session.copy.text("ClientsRecords", "person.lastActive", "time" to time)
    })
    val first = person.contacts.firstOrNull() ?: return
    person.contacts.drop(1).forEach { other ->
        NessieNotice(session.copy.text("ClientsRecords", "person.duplicate", "name" to other.clientsLabel()))
        PageButton(session.records("suggestions.review"),
            first.optBoolean("canAct") && other.optBoolean("canAct")) { review(other.id) }
    }
}

/** An open follow-up: who has it, when it is due and when they are reminded. */
@Composable
internal fun RecordFollowUp(session: PageSession, task: JSONObject) {
    val due = task.text("dueDate")
    val overdue = parseTime(due)?.before(Date()) == true
    val remind = task.text("remindAt")
    val reminder = when {
        remind.isEmpty() -> session.records("tasks.none")
        remind == due -> session.records("personJournal.atDueTime")
        else -> session.copy.date(remind)
    }
    val dueLine = session.records("tasks.due") + ": " +
        session.copy.date(due).ifEmpty { session.records("tasks.none") } +
        if (overdue) " · " + session.records("tasks.overdue") else ""
    NessieListRow(task.clientsLabel(),
        subtitle = session.records("tasks.assignee") + ": " + task.text("assigneeName") + "\n" + dueLine + "\n" +
            session.records("tasks.reminder") + ": " + reminder,
        subtitleLines = 6, onClick = { session.open("/comms/tasks/" + segment(task.id)) })
}
