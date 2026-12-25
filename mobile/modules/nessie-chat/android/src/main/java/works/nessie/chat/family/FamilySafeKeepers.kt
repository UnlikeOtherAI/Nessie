package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Who can open the Safe: parents always, other grown-ups when a parent lets them in. */
@Composable
internal fun FamilySafeKeepers(session: PageSession, actions: PageActions, projectId: String) {
    val keepers = familyUncachedRead(projectId, actions.version) { session.familySafeKeepers(projectId) }
    var problem by remember { mutableStateOf("") }
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("safe.keepers.$key", *values)
    val list = keepers.value
    if (list == null) {
        if (keepers.failed) NessieErrorState(word("error"), onRetry = { actions.refresh() })
        else NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        return
    }
    fun set(person: FamilySafePerson, next: Boolean) {
        problem = ""
        actions.submitRecovering(person.id, { _ ->
            problem = word(if (next) "addFailed" else "removeFailed", "name" to person.name)
            actions.refresh()
            ""
        }) {
            val members = "/api/v1/tasks/projects/${segment(projectId)}/members"
            if (next) session.post(members, JSONObject().put("userId", person.id))
            else session.exchange("$members/${segment(person.id)}", "DELETE")
            actions.refresh()
        }
    }
    NessiePageMargin { NessieNotice(word("intro"), tone = NessieTone.Info) }
    if (problem.isNotEmpty()) FamilyRefusalLine(problem)
    NessieSection(title = word("parents")) {
        list.parents.forEach { person ->
            key(person.id) {
                NessieListRow(person.name, subtitle = word("always"), leading = familyKeeperPicture(session, person))
            }
        }
    }
    NessieSection(title = word("grownUps"), footer = word("childrenNote")) {
        if (list.grownUps.isEmpty()) NessieListRow(word("none"))
        list.grownUps.forEach { person ->
            key(person.id) {
                val member = person.id in list.members
                NessieSwitchRow(
                    word("switch", "name" to person.name), member, { set(person, it) },
                    detail = word(if (member) "in" else "out"), isBusy = actions.busy == person.id,
                )
            }
        }
    }
}

/** A parent's photo where they have one, else their initials. */
@Composable
private fun familyKeeperPicture(session: PageSession, person: FamilySafePerson): NessieRowLeading {
    val pictures = remember(session) { TranscriptPictures(session) }
    val paths = personPicturePaths(JSONObject().put("id", person.id), person.id)
    return NessieRowLeading.Avatar(person.name, image = menuPicture(rememberPersonPicture(pictures, paths)))
}
