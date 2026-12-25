package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*
import org.json.JSONObject

private const val NEW_LIST = "+new"

/** Which list the contacts go into: none (""), one that exists, or one named right here. */
internal data class ImportList(val id: String = "", val name: String = "", val isNew: Boolean = false) {
    val ready get() = !isNew || name.isNotBlank()
}

private fun nameTaken(lists: List<JSONObject>, name: String): Boolean =
    name.isNotBlank() && lists.any { it.text("name").trim().equals(name.trim(), ignoreCase = true) }

internal fun ImportList.takesName(lists: List<JSONObject>): Boolean = isNew && nameTaken(lists, name)

@Composable
internal fun ImportListChooser(
    session: PageSession, lists: List<JSONObject>, value: ImportList, allowNone: Boolean = true,
    change: (ImportList) -> Unit,
) {
    ClientsPicker(session.contacts("add.list.label"), if (value.isNew) NEW_LIST else value.id,
        (if (allowNone) listOf("" to session.contacts("add.list.none")) else emptyList()) +
            lists.map { it.id to it.clientsLabel() } +
            (NEW_LIST to session.contacts("add.list.new"))) {
        change(if (it == NEW_LIST) ImportList(isNew = true) else ImportList(it))
    }
    if (value.isNew) {
        ClientsField(session.contacts("add.list.name"), value.name) { change(value.copy(name = it.take(120))) }
        if (value.takesName(lists)) PageNote(session.contacts("add.list.taken", "name" to value.name.trim()))
    }
}

/** A refusal to make a list, in the reader's words. */
internal class ListRefusal(val taken: Boolean) : Exception()

/** The id of the list to fill, making the one named; a second press reuses the list already made. */
internal suspend fun PageSession.resolveList(choice: ImportList, made: (ImportList) -> Unit): String {
    if (!choice.isNew) return choice.id
    val created = try {
        post("$CLIENTS_API/contact-lists", clientsBody("name" to choice.name.trim()))
    } catch (error: PageFailure) {
        throw ListRefusal(error.refusalCode == "CONTACT_LIST_NAME_TAKEN")
    }
    made(ImportList(created.id))
    return created.id
}

internal fun PageSession.listFailure(error: Exception): String? =
    (error as? ListRefusal)?.let { contacts(if (it.taken) "add.errors.listTaken" else "add.errors.list") }
