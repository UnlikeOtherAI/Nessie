package works.nessie.chat

import androidx.compose.runtime.Composable
import java.text.DateFormatSymbols
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessieAvatar
import works.nessie.ui.NessieAvatarShape
import works.nessie.ui.NessieAvatarSize
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieRowLeading

/**
 * One of the family's helpers: an agent a person in the family can chat with. One that came from
 * Nessie's own shelf carries the key of its listing, and with it a portrait and the family's words
 * for its job (`admin/src/family/helpers/helper-copy.ts`).
 */
internal data class FamilyHelper(
    val agent: JSONObject,
    /** `digit`, `basil`…; null for a helper the family made up, and for a listing with no words here yet. */
    val key: String?,
) {
    val id: String get() = agent.id
    val name: String get() = agent.text("name")
}

internal fun PageSession.helperJob(helper: FamilyHelper): String =
    helper.key?.let { fam("helpers.helper.$it.job") } ?: helper.agent.text("role")

@Composable
internal fun FamilyHelperAvatar(name: String, key: String?, size: NessieAvatarSize = NessieAvatarSize.Md) {
    NessieAvatar(
        name, image = familyHelperPortrait(key), icon = if (key == null) NessieIconName.Bot else null, size = size,
        shape = NessieAvatarShape.Tile,
    )
}

@Composable
internal fun familyHelperLeading(name: String, key: String?): NessieRowLeading =
    NessieRowLeading.Avatar(
        name, image = familyHelperPortrait(key), icon = if (key == null) NessieIconName.Bot else null,
        shape = NessieAvatarShape.Tile,
    )

/** The person's own Nessie, drawn as the family's. */
@Composable
internal fun FamilyNessieAvatar(session: PageSession, size: NessieAvatarSize = NessieAvatarSize.Md) {
    NessieAvatar(
        session.fam("chat.nessie"), image = familyHelperPortrait("nessie"), icon = NessieIconName.Sparkles, size = size,
        shape = NessieAvatarShape.Tile,
    )
}

@Composable
internal fun familyNessieLeading(session: PageSession): NessieRowLeading = NessieRowLeading.Avatar(
    session.fam("chat.nessie"), image = familyHelperPortrait("nessie"), icon = NessieIconName.Sparkles,
    shape = NessieAvatarShape.Tile,
)

internal object FamilyHelpers {
    /** The listings a family is offered: every one this app has a portrait and words for. */
    val keys = listOf("digit", "lingo", "atom", "sage", "coach", "basil", "tick", "clip", "atlas")

    /** Agents that are helpers: not the app's own work agents, and not the person's assistant. */
    fun build(agents: List<JSONObject>, recruits: List<JSONObject>): List<FamilyHelper> {
        val keyOf = recruits.filter { it.text("key") in keys && it.text("hiredAgentId").isNotEmpty() }
            .associate { it.text("hiredAgentId") to it.text("key") }
        return agents.filter { !it.optBoolean("systemManaged") && it.text("agentKind") != "personal_assistant" }
            .map { FamilyHelper(it, keyOf[it.id]) }
    }
}

internal suspend fun PageSession.familyRecruits(): List<JSONObject> = projObj("/api/v1/agents/recruits").rows("recruits")

internal suspend fun PageSession.familyHelpers(): List<FamilyHelper> = coroutineScope {
    val listings = async { familyOptional { familyRecruits() } }
    val agents = projRows("/api/v1/agents")
    FamilyHelpers.build(agents, listings.await().orEmpty())
}

/** The person's one-to-one chat with a helper; the server finds it or starts it. */
internal suspend fun PageSession.familyHelperChat(agentId: String): String = post(
    "/api/v1/messaging/channels/conversations",
    JSONObject().put("agentIds", JSONArray(listOf(agentId))).put("userIds", JSONArray())).id

/** The person's own Nessie's chat, made on first use. */
internal suspend fun PageSession.familyAssistantChat(): JSONObject {
    val known = projObj("/api/v1/messaging/personal-assistant").obj("channel")
    if (known.id.isNotEmpty()) return known
    return post("/api/v1/messaging/personal-assistant/bootstrap", JSONObject()).obj("channel")
}

/** Says something in a chat as the person, and returns nothing: the conversation shows it. */
internal suspend fun PageSession.familySay(text: String, thread: String, attachments: List<String> = emptyList()) {
    val body = JSONObject().put("content", text)
    if (attachments.isNotEmpty()) body.put("attachmentIds", JSONArray(attachments))
    post("/api/v1/messaging/threads/${segment(thread)}/messages", body)
}

/** Who a listing is meant for, as its chip says it: the age when it names one. */
internal fun PageSession.helperAudience(recruit: JSONObject): String {
    (recruit.opt("minimumAge") as? Number)?.let { return fam("helpers.store.fromAge", "age" to it.toInt()) }
    return when (recruit.text("offeredTo")) {
        "adults" -> fam("helpers.store.forAdults")
        "supervised" -> fam("helpers.store.forChildren")
        else -> fam("helpers.store.forEveryone")
    }
}

/** What a helper may be allowed to do, in the family's words. */
internal fun PageSession.helperAccessLine(access: String): String = when (access) {
    "lists" -> fam("helpers.access.lists")
    "calendar_read" -> fam("helpers.access.calendarRead")
    "calendar_write" -> fam("helpers.access.calendarWrite")
    "browser" -> fam("helpers.access.browser")
    "email_read" -> fam("helpers.access.emailRead")
    "email_subscribers" -> fam("helpers.access.emailSubscribers")
    else -> access
}

internal enum class FamilyRole(val key: String) { Parent("parent"), GrownUp("grownUp"), Child("child") }

/**
 * One of the family's people, named as a family names them: a team admin is a parent, a supervised
 * member a child, anyone else a grown-up (`admin/src/family/parents/useFamilyMembers.ts`).
 */
internal data class FamilyMember(
    /** Stable per row: the provider's subject on a bound family, the local id otherwise. */
    val id: String,
    val userId: String,
    val uoaSub: String,
    val name: String,
    val email: String,
    val role: FamilyRole,
    /** The age band a parent recorded (`under-6` … `16-17`); empty when none. */
    val ageBand: String,
    val isSelf: Boolean,
) {
    val firstName: String get() = FamilyWeek.firstName(name)
}

/** "8–9", or that no age is recorded. */
internal fun PageSession.memberAge(member: FamilyMember): String =
    if (member.ageBand.isEmpty()) fam("parents.people.ageUnknown")
    else fam("parents.people.age", "band" to fam("shell.supervision.ageBands.${member.ageBand}"))

/**
 * The family's people from one read of the team's roster, with supervision read per person.
 * Nothing of it is stored: every read is one the work interface already makes.
 */
internal data class FamilyPeople(
    val members: List<FamilyMember>,
    /** `provider` when the identity provider keeps the roster, and with it invitations. */
    val source: String,
) {
    val children: List<FamilyMember> get() = members.filter { it.role == FamilyRole.Child }
    val adults: List<FamilyMember> get() = members.filter { it.role != FamilyRole.Child }
}

internal suspend fun PageSession.familyPeople(): FamilyPeople = coroutineScope {
    val page = projObj("/api/v1/identity/people?team=${segment(route.team)}&status=ACTIVE&limit=100")
    val rows = page.rows("items")
    val marks = rows.map { it.text("userId") }.filter(String::isNotEmpty).distinct().map { id ->
        async { id to familyOptional { projObj("/api/v1/identity/people/${segment(id)}/supervision") } }
    }.awaitAll().toMap()
    FamilyPeople(rows.map { row ->
        val user = row.text("userId")
        val role = row.text("teamRole").ifEmpty { row.text("orgRole") }
        val mark = marks[user] ?: JSONObject()
        FamilyMember(
            id = row.text("uoaSub").ifEmpty { user.ifEmpty { row.text("email") } },
            userId = user, uoaSub = row.text("uoaSub"),
            name = row.text("displayName").trim().ifEmpty { fam("chat.someone") },
            email = row.text("email"),
            role = when {
                role == "owner" || role == "admin" -> FamilyRole.Parent
                mark.optBoolean("supervised") -> FamilyRole.Child
                else -> FamilyRole.GrownUp
            },
            ageBand = mark.text("ageBand"), isSelf = user.isNotEmpty() && user == route.user,
        )
    }, page.text("source"))
}

/**
 * The parents' project behind the Safe: the oldest live protected project that is not the family's
 * own (`findTeamAdminProject`). A grown-up who is not a parent lists it only when they are its
 * member, so finding it there says they may open the Safe.
 */
internal suspend fun PageSession.familySafeProject(): JSONObject? = coroutineScope {
    val home = async { familyProjectId() }
    val projects = projRows("/api/v1/tasks/projects")
    val family = home.await() ?: return@coroutineScope null
    projects.filter {
        it.text("archivedAt").isEmpty() && it.text("deletedAt").isEmpty() && it.text("visibility") == "protected" &&
            it.id != family
    }.minWithOrNull(compareBy<JSONObject>({ it.text("createdAt") }, { it.id }))
}

/** Who may open the Safe: parents, and any other grown-up a parent has let in. */
internal suspend fun PageSession.familyKeepsSafe(viewer: FamilyViewer): Boolean = when {
    viewer.supervised -> false
    viewer.parent -> true
    else -> familyOptional { familySafeProject() } != null
}

/** Personal settings of the signed-in person (`/api/v1/workflows/settings/scoped`, scope `user`). */
internal suspend fun PageSession.familySettings(vararg keys: String): Map<String, JSONObject> =
    projObj("/api/v1/workflows/settings/scoped?keys=${keys.joinToString(",")}&scope=user").rows("settings")
        .associate { it.text("key") to it.obj("value") }

internal suspend fun PageSession.familyWriteSetting(key: String, value: Any) {
    exchange("/api/v1/workflows/settings/scoped/$key", "PUT",
        JSONObject().put("scope", "user").put("value", value).put("locked", false))
}

/** The days and times a child's helpers answer, as the server keeps them. */
internal object FamilyHours {
    val days = listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun")

    /** What the switch starts with: every day, seven in the morning until eight at night, here. */
    fun usual(): JSONObject = JSONObject().put("days", JSONArray(days)).put("start", "07:00").put("end", "20:00")
        .put("timeZone", TimeZone.getDefault().id)

    /** Today at that wall-clock time, for a time picker; the day itself means nothing. */
    fun date(clock: String): Date? {
        val parts = clock.split(":").mapNotNull(String::toIntOrNull)
        if (parts.size != 2 || parts[0] !in 0..23 || parts[1] !in 0..59) return null
        return Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, parts[0])
            set(Calendar.MINUTE, parts[1])
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }.time
    }

    /** "07:00" as the reader's clock says it ("7:00 am"). */
    fun said(clock: String, locale: Locale): String = date(clock)?.let { FamilyDay.time(it, locale) } ?: clock

    fun clock(date: Date): String {
        val parts = FamilyDay.calendar(date)
        return String.format(Locale.ROOT, "%02d:%02d", parts.get(Calendar.HOUR_OF_DAY), parts.get(Calendar.MINUTE))
    }

    /** "Mon", in the reader's language. */
    fun name(day: String, locale: Locale): String {
        val index = days.indexOf(day)
        if (index < 0) return day
        // `shortWeekdays` is indexed by `Calendar.SUNDAY` (1) to `Calendar.SATURDAY` (7).
        return DateFormatSymbols.getInstance(locale).shortWeekdays[(index + 1) % 7 + 1]
    }
}
