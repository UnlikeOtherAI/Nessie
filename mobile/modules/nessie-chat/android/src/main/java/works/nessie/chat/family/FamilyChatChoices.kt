package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/** Everyone else in the family who still is (`admin/src/family/chat/new-chat.ts`). */
internal fun familyChoosablePeople(users: List<JSONObject>, viewer: String): List<JSONObject> =
    users.filter { it.id != viewer && it.text("deactivatedAt").isEmpty() }

/**
 * The helpers this person may already address: every helper for a parent, and for everybody their
 * own Nessie and the helpers opened to the family. The app's own work agents are not family helpers.
 */
internal fun familyChoosableHelpers(agents: List<JSONObject>, parent: Boolean): List<JSONObject> = agents.filter {
    val addressable = it.optBoolean("dmAddressable") || it.optBoolean("memberConversations") ||
        (parent && !it.optBoolean("systemManaged"))
    addressable && (it.text("agentKind") == "personal_assistant" || !it.optBoolean("systemManaged"))
}

internal fun PageSession.familyHelperName(helper: JSONObject): String =
    if (helper.text("agentKind") == "personal_assistant") fam("chat.nessie") else helper.text("name")

private fun familyPersonName(person: JSONObject): String = person.text("displayName").ifEmpty { person.text("email") }

/** The people and the helpers to choose from, any number of each. */
@Composable
internal fun FamilyChoiceList(
    session: PageSession,
    people: List<JSONObject>,
    helpers: List<JSONObject>,
    chosenPeople: Set<String>,
    chosenHelpers: Set<String>,
    onPeople: (Set<String>) -> Unit,
    onHelpers: (Set<String>) -> Unit,
) {
    if (people.isNotEmpty()) NessieSection(title = session.fam("chat.new.who")) {
        people.forEach { person ->
            NessieChoiceRow(familyPersonName(person), person.id in chosenPeople, {
                onPeople(if (person.id in chosenPeople) chosenPeople - person.id else chosenPeople + person.id)
            }, kind = NessieChoiceKind.Multiple)
        }
    }
    if (helpers.isNotEmpty()) NessieSection(title = session.fam("chat.new.helpers")) {
        helpers.forEach { helper ->
            NessieChoiceRow(session.familyHelperName(helper), helper.id in chosenHelpers, {
                onHelpers(if (helper.id in chosenHelpers) chosenHelpers - helper.id else chosenHelpers + helper.id)
            }, kind = NessieChoiceKind.Multiple)
        }
    }
}
