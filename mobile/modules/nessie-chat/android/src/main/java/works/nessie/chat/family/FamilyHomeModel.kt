package works.nessie.chat

import org.json.JSONObject
import java.util.Calendar
import java.util.Date

/**
 * What family Home shows, and in which order (`admin/src/family/home/home-model.ts`). Every card
 * reads a section's own data; this file only chooses and orders.
 */
internal enum class FamilyHomeCardId {
    Ask, ForYou, ChildHelpers, Jobs, Today, HelperReplies, Shopping, ToDo, Children, AddShopping
}

/**
 * A grown-up: Ask and For you, the day and the children, then the lists and what helpers said. A
 * child: their helpers, jobs and day, For you kept short and one field to add to Shopping. A young
 * child: helpers, jobs and the day, and nothing else.
 */
internal class FamilyHomeLayout(viewer: FamilyViewer) {
    val top: List<FamilyHomeCardId>
    val left: List<FamilyHomeCardId>
    val right: List<FamilyHomeCardId>

    init {
        when (viewer.presentation) {
            FamilyPresentation.Young -> {
                top = listOf(FamilyHomeCardId.ChildHelpers)
                left = listOf(FamilyHomeCardId.Jobs)
                right = listOf(FamilyHomeCardId.Today)
            }
            FamilyPresentation.Child -> {
                top = listOf(FamilyHomeCardId.ChildHelpers)
                left = listOf(FamilyHomeCardId.Jobs, FamilyHomeCardId.Today)
                right = listOf(FamilyHomeCardId.ForYou, FamilyHomeCardId.AddShopping)
            }
            FamilyPresentation.GrownUp -> {
                top = listOf(FamilyHomeCardId.Ask, FamilyHomeCardId.ForYou)
                left = if (viewer.parent) listOf(FamilyHomeCardId.Today, FamilyHomeCardId.Children)
                    else listOf(FamilyHomeCardId.Today)
                right = listOf(FamilyHomeCardId.Shopping, FamilyHomeCardId.ToDo, FamilyHomeCardId.HelperReplies)
            }
        }
    }
}

private val familyHelperKeys =
    setOf("digit", "lingo", "atom", "sage", "coach", "basil", "tick", "clip", "atlas")

/** A helper the family hired, and which of the family's own it is when it is one of those. */
internal data class FamilyHelper(val agent: JSONObject, val recruitKey: String?) {
    val id: String get() = agent.id
    val name: String get() = agent.text("name")

    /** What it does, in the family's words for one of its own, else as it was described. */
    fun job(session: PageSession): String =
        recruitKey?.let { session.famHome("helpers.helper.$it.job") } ?: agent.text("role")

    companion object {
        /** Everybody hired: neither the app's own work agents nor the person's assistant. */
        fun all(agents: List<JSONObject>, recruits: List<JSONObject>): List<FamilyHelper> {
            val hired = recruits.filter { it.text("hiredAgentId").isNotEmpty() && it.text("key") in familyHelperKeys }
                .associate { it.text("hiredAgentId") to it.text("key") }
            return agents.filter {
                !it.optBoolean("systemManaged") && it.text("agentKind") != "personal_assistant"
            }.map { FamilyHelper(it, hired[it.id]) }
        }
    }
}

/** The newest thing a helper said in one chat. */
internal data class FamilyHelperReply(val channelId: String, val agentId: String, val text: String, val at: Date)

/** One child's door to a helper: the chat they already have, or none when one would be started. */
internal data class FamilyHelperDoor(val helper: FamilyHelper, val channelId: String?)

internal object FamilyHomeRules {
    const val LIST_PREVIEW = 5
    private const val REPLY_DAYS = 7
    const val REPLY_LIMIT = 3

    /** How many rows a card shows: fewer, and larger, the younger the reader. */
    fun rowLimit(presentation: FamilyPresentation): Int = when (presentation) {
        FamilyPresentation.Young -> 3
        FamilyPresentation.Child -> 4
        FamilyPresentation.GrownUp -> LIST_PREVIEW
    }

    /** Morning until noon, afternoon until six, evening after; the small hours count as evening. */
    fun greeting(session: PageSession, name: String?, grownUp: Boolean, now: Date): String {
        if (!grownUp) {
            return if (name == null) session.famHome("home.greetingAlone.child")
            else session.famHome("home.greeting.child", "name" to name)
        }
        val hour = FamilyDay.calendar(now).get(Calendar.HOUR_OF_DAY)
        val part = when (hour) {
            in 5..11 -> "morning"
            in 12..17 -> "afternoon"
            else -> "evening"
        }
        return if (name == null) session.famHome("home.greetingAlone.$part")
        else session.famHome("home.greeting.$part", "name" to name)
    }

    fun recentEnough(activity: String, now: Date): Boolean {
        val at = FamilyDay.instant(activity) ?: return false
        return !at.before(FamilyDay.adding(-REPLY_DAYS, now))
    }

    /** A top-level message of a helper's that is neither deleted nor withheld, as one line. */
    fun newestReply(
        channelId: String, helperIds: Set<String>, messages: List<JSONObject>, now: Date,
        words: (JSONObject) -> String,
    ): FamilyHelperReply? {
        val since = FamilyDay.adding(-REPLY_DAYS, now)
        for (message in messages.asReversed()) {
            val at = FamilyDay.instant(message.text("createdAt")) ?: continue
            if (at.before(since)) return null
            val agent = message.text("agentId")
            if (message.text("role") == "system" || message.text("rootMessageId").isNotEmpty()) continue
            if (agent !in helperIds || message.text("deletedAt").isNotEmpty() || message.optBoolean("restricted")) {
                continue
            }
            val text = FamilyChats.plainLine(words(message))
            if (text.isNotEmpty()) return FamilyHelperReply(channelId, agent, text, at)
        }
        return null
    }

    /** The helpers a child can open: a chat they have, or one the server lets them start. */
    fun doors(helpers: List<FamilyHelper>, chats: List<FamilyChat>): List<FamilyHelperDoor> =
        helpers.mapNotNull { helper ->
            val own = chats.firstOrNull {
                it.kind == FamilyChatKind.Helper && !it.personalAssistant &&
                    it.helpers.singleOrNull()?.id == helper.id
            }
            when {
                own != null -> FamilyHelperDoor(helper, own.id)
                helper.agent.optBoolean("memberConversations") || helper.agent.optBoolean("dmAddressable") ->
                    FamilyHelperDoor(helper, null)
                else -> null
            }
        }

    private fun position(item: FamilyListItem): Double =
        (item.task.opt("position") as? Number)?.toDouble() ?: Double.MAX_VALUE

    /** The open items and the ones ticked here since Home opened, each where it stood. */
    fun inPlace(
        open: List<FamilyListItem>, ticked: List<FamilyListItem>, tickedHere: Set<String>,
    ): List<FamilyListItem> = (open + ticked.filter { it.id in tickedHere })
        .sortedWith(compareBy<FamilyListItem>({ position(it) }, { it.task.text("createdAt") }))

    /** Overdue first, then today's, then the rest; inside each, the list's own order. */
    fun byUrgency(items: List<FamilyListItem>, now: Date): List<FamilyListItem> =
        items.sortedBy { urgency(it, now) }

    private fun urgency(item: FamilyListItem, now: Date): Int {
        val due = FamilyDay.instant(item.task.text("dueDate")) ?: return 2
        val day = FamilyDay.startOfDay(due)
        val today = FamilyDay.startOfDay(now)
        return when {
            day.before(today) -> 0
            day.after(today) -> 2
            !FamilyDay.isMidnight(due) && due.before(now) -> 0
            else -> 1
        }
    }

    /** To do on Home: up to five items given to this person or to nobody. */
    fun toDoPicks(items: List<FamilyListItem>, viewer: String, now: Date): List<FamilyListItem> {
        val mine = items.filter {
            val who = it.task.text("assigneeUserId")
            who.isEmpty() || who == viewer
        }
        return byUrgency(mine, now).take(LIST_PREVIEW)
    }

    /** A person's jobs for today: what is theirs and open, and what of theirs was ticked today. */
    fun jobs(
        open: List<FamilyListItem>, ticked: List<FamilyListItem>, viewer: String, now: Date,
    ): Pair<Int, Int> {
        val today = FamilyDay.startOfDay(now)
        val done = ticked.count {
            it.task.text("assigneeUserId") == viewer &&
                FamilyDay.instant(it.task.text("updatedAt"))?.before(today) == false
        }
        return done to done + open.count { it.task.text("assigneeUserId") == viewer }
    }
}

/** Every setup step there is, in order. Who gets which is [familySetupSteps]. */
internal val familyAllSetupSteps = listOf("welcome", "email", "helpers", "people", "done")

/** The person who made the family: the organisation's owner, who is no supervised child. */
internal fun familyMadeTheFamily(account: JSONObject): Boolean =
    !account.obj("context").optBoolean("supervised") && "owner" in account.obj("user").strings("roleIds")

/** The steps of this person's setup (`setupStepsFor` in `admin/src/family/setup/steps.ts`). */
internal fun familySetupSteps(supervised: Boolean, madeTheFamily: Boolean): List<String> = when {
    supervised -> listOf("welcome", "done")
    madeTheFamily -> familyAllSetupSteps
    else -> listOf("welcome", "email", "done")
}

/** Whether every one of this person's steps has been passed. */
internal fun familySetupFinished(account: JSONObject, progress: JSONObject): Boolean {
    val supervised = account.obj("context").optBoolean("supervised")
    val passed = progress.obj("steps")
    return familySetupSteps(supervised, familyMadeTheFamily(account)).all { passed.text(it).isNotEmpty() }
}
