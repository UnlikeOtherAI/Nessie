package works.nessie.chat

import android.icu.text.SimpleDateFormat
import androidx.compose.runtime.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Date
import works.nessie.ui.*

private class FamilyHomeReplyRead(val replies: List<FamilyHelperReply>, val failed: Boolean)

private suspend fun PageSession.familyHomeReplies(
    chats: List<FamilyChat>, helperIds: Set<String>, now: Date,
): FamilyHomeReplyRead = coroutineScope {
    val read = chats.map { chat ->
        async {
            val thread = segment(chat.channel.text("defaultThreadId"))
            val messages = familyOptional { projRows("/api/v1/messaging/threads/$thread/messages") }
            messages?.let { rows ->
                chat.id to FamilyHomeRules.newestReply(
                    chat.id, helperIds, rows.sortedBy { it.text("createdAt") }, now) { copy.messageText(it) }
            }
        }
    }.awaitAll()
    FamilyHomeReplyRead(
        read.mapNotNull { it?.second }.sortedByDescending { it.at }.take(FamilyHomeRules.REPLY_LIMIT),
        failed = read.any { it == null })
}

/**
 * From your helpers: the newest reply from each chat this person has with a helper the family
 * hired, from the last seven days, at most three. Nessie's own chat is not here: Ask is above.
 */
@Composable
internal fun FamilyHomeReplies(
    session: PageSession, people: FamilyHomePeople, parent: Boolean, now: Date, version: Int,
) {
    val actions = rememberActions()
    val title = session.famHome("home.helpers.title")
    val helperIds = people.helpers.map { it.id }.toSet()
    val candidates = people.chats.filter { chat ->
        !chat.personalAssistant && chat.helpers.any { it.id in helperIds } &&
            FamilyHomeRules.recentEnough(chat.lastActivity, now)
    }
    val readKey = "${session.route.owner}:replies:${candidates.joinToString { it.id }}"
    val read = readPage(readKey, version + actions.version) { session.familyHomeReplies(candidates, helperIds, now) }
    if (people.helpers.isEmpty()) {
        if (parent) FamilyHomeCard(title) {
            NessieListRow(
                session.famHome("home.helpers.none"), titleLines = 3, accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("${FamilyPaths.HELPERS}?tab=add") },
            )
        }
        return
    }
    val found = read.value
    if (found == null) {
        if (candidates.isNotEmpty()) FamilyHomeWaiting(session, title, read.failed, actions::refresh)
        return
    }
    if (found.replies.isEmpty() && !found.failed) return
    FamilyHomeCard(title) {
        if (found.replies.isEmpty()) {
            NessieErrorState(
                session.famHome("home.card.failed"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
        }
        found.replies.forEach { reply ->
            val helper = people.helpers.firstOrNull { it.id == reply.agentId } ?: return@forEach
            key(reply.channelId) {
                NessieListRow(
                    helper.name, subtitle = reply.text, subtitleLines = 2,
                    leading = NessieRowLeading.Avatar(
                        helper.name, familyHelperArt(helper.recruitKey), NessieIconName.Bot),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open(FamilyPaths.conversation(reply.channelId)) },
                )
            }
        }
    }
}

/** When agents next answer a member who has hours; null while they answer and for a member with none. */
private fun PageSession.familyAsleepLine(hours: JSONObject): String? {
    if (hours.optBoolean("open", true)) return null
    val reopens = hours.obj("reopens")
    val day = listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun").indexOf(reopens.text("day"))
    val clock = reopens.text("start").split(":").mapNotNull { it.toIntOrNull() }
    if (day < 0 || clock.size != 2) return null
    // 1 January 2024 was a Monday: a fixed week to name a weekday from.
    val at = Calendar.getInstance().apply {
        clear()
        set(2024, Calendar.JANUARY, 1 + day, clock[0], clock[1])
    }.time
    val time = FamilyDay.time(at, copy.locale)
    return when (reopens.optInt("dayOffset", -1)) {
        -1 -> null
        0 -> famHome("home.childHelpers.asleep.today", "time" to time)
        1 -> famHome("home.childHelpers.asleep.tomorrow", "time" to time)
        else -> famHome(
            "home.childHelpers.asleep.later", "day" to SimpleDateFormat("EEEE", copy.locale).format(at),
            "time" to time)
    }
}

/**
 * A child's Home starts with their helpers: the ones a parent let them use that they can open, and
 * their own Nessie last. Outside the hours a parent set, the card says when they are back.
 * [plain] is a young child's tile: portrait and name only.
 */
@Composable
internal fun FamilyHomeChildHelpers(session: PageSession, people: FamilyHomePeople, plain: Boolean) {
    val actions = rememberActions()
    // A member with no hours, or whose hours could not be read, has no line.
    val asleep = readPage("${session.route.owner}:agent-hours", 0) {
        familyOptional { session.projObj("/api/v1/identity/me/agent-hours") }
    }.value?.let { session.familyAsleepLine(it) }

    fun start(name: String, channel: suspend () -> String) {
        actions.submit(name, session.famHome("home.childHelpers.failed", "name" to name)) {
            session.open(FamilyPaths.conversation(channel()))
        }
    }

    FamilyHomeCard(session.famHome("home.childHelpers.title")) {
        asleep?.let { NessiePageMargin { NessieNotice(it) } }
        FamilyHomeRules.doors(people.helpers, people.chats).forEach { door ->
            key(door.helper.id) {
                val name = door.helper.name
                NessieListRow(
                    name, subtitle = if (plain) null else door.helper.job(session),
                    leading = NessieRowLeading.Avatar(
                        name, familyHelperArt(door.helper.recruitKey), NessieIconName.Bot),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = {
                        val existing = door.channelId
                        if (existing != null) session.open(FamilyPaths.conversation(existing))
                        else start(name) {
                            session.post(
                                "/api/v1/messaging/channels/conversations",
                                JSONObject().put("agentIds", JSONArray().put(door.helper.id))
                                    .put("userIds", JSONArray())).id
                        }
                    },
                )
            }
        }
        val nessie = session.famHome("shell.helpers.nessie")
        NessieListRow(
            nessie, subtitle = if (plain) null else session.famHome("home.childHelpers.nessie"),
            leading = NessieRowLeading.Avatar(nessie, familyHelperArt("nessie"), NessieIconName.Sparkles),
            accessory = NessieRowAccessory.Chevron,
            onClick = { start(nessie) { session.familyAssistantChat().id } },
        )
        actions.error?.let { FamilyRefusalLine(it) }
    }
}
