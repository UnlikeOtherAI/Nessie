package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

/** One child on Home; [line] is null when their chats could not be read. */
private class FamilyHomeChild(val id: String, val name: String, val colour: String, val line: String?)

/** Who the child talked with today, else last: helpers by name, the assistant as the family's Nessie. */
private fun PageSession.familyChildChats(conversations: List<JSONObject>, now: Date): String {
    val talked = conversations.filter { it.rows("agents").isNotEmpty() && it.text("lastMessageAt").isNotEmpty() }
        .sortedByDescending { it.text("lastMessageAt") }
    val newest = talked.firstOrNull() ?: return famHome("home.children.none")
    val start = FamilyDay.startOfDay(now)
    val today = talked.filter { FamilyDay.instant(it.text("lastMessageAt"))?.before(start) == false }
    val names = (today.ifEmpty { listOf(newest) }).flatMap { it.rows("agents") }.map { agent ->
        val assistant = agent.optBoolean("personalAssistant") || agent.text("agentKind") == "personal_assistant"
        if (assistant) fam("chat.nessie") else agent.text("name")
    }.distinct()
    val helpers = famList(names)
    return if (today.isEmpty()) famHome("home.children.lastWith", "helpers" to helpers)
    else famHomeCount("home.children.today", today.size, "helpers" to helpers)
}

private suspend fun PageSession.familyHomeChildren(now: Date): List<FamilyHomeChild> {
    val path = "/api/v1/identity/people?team=${segment(route.team)}&status=ACTIVE&limit=100"
    val children = mutableListOf<FamilyHomeChild>()
    val roster = projRows(path)
    val assignees = familyOptional { projRows("/api/v1/tasks/assignees") }.orEmpty()
    val colours = FamilyColour.ofRoster(roster, assignees)
    for (member in roster) {
        val userId = member.text("userId")
        val role = member.text("teamRole").ifEmpty { member.text("orgRole") }
        if (userId.isEmpty() || role == "owner" || role == "admin") continue
        val person = "/api/v1/identity/people/${segment(userId)}/supervision"
        if (!projObj(person).optBoolean("supervised")) continue
        val line = familyOptional { familyChildChats(projRows("$person/conversations"), now) }
        val name = member.text("displayName").ifEmpty { fam("chat.someone") }
        children += FamilyHomeChild(userId, name, colours[FamilyColour.rosterKey(member)].orEmpty(), line)
    }
    return children
}

/** Each child's jobs for today from the family's To do list: user id to done and total. */
private suspend fun PageSession.familyChildJobs(toDo: FamilyList, now: Date): Map<String, Pair<Int, Int>> {
    val project = familyProjectId() ?: return emptyMap()
    val tasks = projObj(
        "/api/v1/tasks/projects/${segment(project)}/boards/${segment(toDo.id)}/tasks").rows("tasks")
    val (open, ticked) = FamilyLists.split(FamilyLists.items(tasks, toDo.board), emptyMap())
    return (open + ticked).map { it.task.text("assigneeUserId") }.filter { it.isNotEmpty() }.distinct()
        .associateWith { FamilyHomeRules.jobs(open, ticked, it, now) }
}

/**
 * Children, for parents only: a row per child with how their chats with helpers went today, from
 * the conversations a parent may already read. With no children the card is not shown.
 */
@Composable
internal fun FamilyHomeChildren(session: PageSession, lists: FamilyHomeLists?, now: Date, version: Int) {
    val actions = rememberActions()
    val owner = session.route.owner
    val read = readPage("$owner:children", version + actions.version) { session.familyHomeChildren(now) }
    val toDo = lists?.list(FamilyListKind.ToDo)
    val jobs = readPage("$owner:child-jobs:${toDo?.id}", version) {
        toDo?.let { session.familyChildJobs(it, now) }.orEmpty()
    }.value.orEmpty()
    val title = session.famHome("home.children.title")
    val children = read.value
    if (children == null) {
        if (read.failed) FamilyHomeWaiting(session, title, true, actions::refresh)
        return
    }
    if (children.isEmpty()) return

    FamilyHomeCard(
        title,
        trailing = {
            NessieText(
                session.famHome("home.children.onlyParents"), role = NessieTextRole.Footnote,
                color = NessieColorRole.InkMuted)
        },
    ) {
        children.forEach { child ->
            key(child.id) {
                val said = child.line ?: session.famHome("home.children.failed")
                val count = jobs[child.id]?.takeIf { it.second > 0 }
                val detail = if (count == null) said else said + "\n" +
                    session.famHome("home.children.jobs", "done" to count.first, "total" to count.second)
                FamilyColourMarked(listOf(child.colour)) {
                    NessieListRow(
                        child.name, subtitle = detail, subtitleLines = 3,
                        leading = NessieRowLeading.Avatar(child.name),
                        accessory = NessieRowAccessory.Pill(session.famHome("home.children.read"), NessieTone.Accent),
                        accessibilityLabel = session.famHome("home.children.readNamed", "name" to child.name) +
                            ". " + detail,
                        onClick = { session.open(FamilyPaths.child(child.id)) },
                    )
                }
            }
        }
    }
}
