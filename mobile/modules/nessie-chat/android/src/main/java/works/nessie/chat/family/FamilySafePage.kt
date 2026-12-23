package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** Who is looking, and the parents' project; the project is null when this person may not open the Safe. */
private data class FamilySafeData(val viewer: FamilyViewer, val projectId: String?)

private suspend fun PageSession.familySafe(): FamilySafeData = coroutineScope {
    val project = async { familyOptional { familySafeProject() } }
    FamilySafeData(familyViewer(), project.await()?.id?.ifEmpty { null })
}

/**
 * `/family/safe` — logins and important papers, kept in the parents' own project. Parents always
 * open it; any other grown-up opens it once a parent lets them in; a child never does. `asked` is
 * the tab the address named (`?tab=documents`).
 */
@Composable
internal fun FamilySafePage(session: PageSession, asked: String) {
    val actions = rememberActions()
    val read = readPage(session.route.owner, actions.version) { session.familySafe() }
    val data = read.value
    var chosen by remember { mutableStateOf<String?>(null) }
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = { NessieTopBar(session.fam("safe.title"), leading = familyLeading(session)) },
    ) {
        val project = data?.projectId
        when {
            data == null && read.failed -> NessieErrorState(session.fam("safe.error"), onRetry = actions::refresh)
            data == null -> NessieSkeleton()
            project == null || data.viewer.supervised ->
                NessieEmptyState(session.fam("safe.closed"), icon = NessieIconName.Lock)
            else -> {
                val parent = data.viewer.parent
                val tabs = if (parent) listOf("logins", "documents", "people") else listOf("logins", "documents")
                val tab = chosen ?: asked.takeIf { it in tabs } ?: "logins"
                FamilyStack {
                    NessieText(
                        session.fam(if (parent) "safe.subtitleParent" else "safe.subtitleGrownUp"),
                        role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
                    NessieSegmentedControl(
                        session.fam("safe.tabs.label"), tab, { chosen = it },
                        tabs.map { NessieOption(it, session.fam("safe.tabs.$it")) })
                }
                key(tab) {
                    when {
                        tab == "documents" -> FamilySafeDocuments(session, project)
                        tab == "people" && parent -> FamilySafeKeepers(session, project)
                        else -> FamilySafeLogins(session, project)
                    }
                }
            }
        }
    }
}

private data class FamilyKeepers(val people: FamilyPeople, val members: Set<String>)

/**
 * Who can open the Safe. Parents always can; a parent lets any other grown-up in, or out again, by
 * making them a member of the parents' project, which is the server's own rule for it.
 */
@Composable
private fun FamilySafeKeepers(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    val path = "/api/v1/tasks/projects/${segment(projectId)}/members"
    val read = readPage(projectId, actions.version) {
        coroutineScope {
            val people = async { session.familyPeople() }
            val inside = session.projRows(path).map { it.text("userId") }.toSet()
            FamilyKeepers(people.await(), inside)
        }
    }
    val data = read.value
    // What the switches say, ahead of the next read.
    var changed by remember { mutableStateOf(emptyMap<String, Boolean>()) }
    var busy by remember { mutableStateOf(emptySet<String>()) }
    var refusal by remember { mutableStateOf<String?>(null) }
    when {
        data == null && read.failed -> NessieErrorState(session.fam("safe.keepers.error"), onRetry = actions::refresh)
        data == null -> NessieSkeleton()
        else -> {
            NessiePageMargin {
                NessieText(session.fam("safe.keepers.intro"), role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
            }
            refusal?.let { FamilyRefusalLine(it) }
            val signedIn = data.people.members.filter { it.userId.isNotEmpty() }
            NessieSection(title = session.fam("safe.keepers.parents")) {
                signedIn.filter { it.role == FamilyRole.Parent }.forEach { person ->
                    key(person.id) {
                        NessieListRow(
                            person.name, leading = NessieRowLeading.Avatar(person.name),
                            accessory = NessieRowAccessory.Pill(session.fam("safe.keepers.always")))
                    }
                }
            }
            val others = signedIn.filter { it.role == FamilyRole.GrownUp }
            NessieSection(
                title = session.fam("safe.keepers.grownUps"), footer = session.fam("safe.keepers.childrenNote"),
            ) {
                if (others.isEmpty()) {
                    NessiePageMargin { NessieText(session.fam("safe.keepers.none"), color = NessieColorRole.InkMuted) }
                }
                others.forEach { person ->
                    key(person.id) {
                        val allowed = changed[person.userId] ?: (person.userId in data.members)
                        NessieSwitchRow(
                            person.name, allowed,
                            { next ->
                                busy = busy + person.userId
                                refusal = null
                                scope.launch {
                                    val done = familyTry {
                                        if (next) session.post(path, JSONObject().put("userId", person.userId))
                                        else session.exchange("$path/${segment(person.userId)}", "DELETE")
                                    }
                                    busy = busy - person.userId
                                    if (done) changed = changed + (person.userId to next)
                                    else refusal = session.fam(
                                        if (next) "safe.keepers.addFailed" else "safe.keepers.removeFailed",
                                        "name" to person.name)
                                }
                            },
                            detail = session.fam(if (allowed) "safe.keepers.in" else "safe.keepers.out"),
                            isBusy = person.userId in busy,
                        )
                    }
                }
            }
        }
    }
}
