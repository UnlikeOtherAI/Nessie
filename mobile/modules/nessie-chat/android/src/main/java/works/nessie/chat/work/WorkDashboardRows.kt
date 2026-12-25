package works.nessie.chat

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.text.format.DateFormat as DayPattern
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import org.json.JSONObject
import works.nessie.ui.*

private fun PageSession.workWord(key: String, vararg args: Pair<String, Any?>) = copy.text("ClientsWork", key, *args)

/** `key_one`, `key_few` or `key_other` for a count, in the language the app speaks. */
internal fun PageSession.workCount(key: String, count: Int): String = workWord(
    key + "_" + tablesPluralForm(count, copy.locale.language),
    "count" to java.text.NumberFormat.getIntegerInstance(copy.locale).format(count),
)

/** How long a reply has waited, as the web's dashboard writes it: "152d 10h 5m". */
internal fun PageSession.workWait(since: String, now: Long = System.currentTimeMillis()): String {
    val start = parseTime(since) ?: return ""
    val minutes = maxOf(0L, (now - start.time) / 60_000)
    val days = minutes / 1440
    val hours = minutes % 1440 / 60
    val format = MeasureFormat.getInstance(copy.locale, MeasureFormat.FormatWidth.NARROW)
    return listOfNotNull(
        Measure(days, MeasureUnit.DAY).takeIf { days > 0 },
        Measure(hours, MeasureUnit.HOUR).takeIf { days > 0 || hours > 0 },
        Measure(minutes % 60, MeasureUnit.MINUTE),
    ).joinToString(" ") { format.format(it) }
}

/** When a state began, as the web's queue dates it: the time today, then "yesterday", the weekday and the date. */
internal fun PageSession.workSince(raw: String, now: Date = Date()): String {
    val date = parseTime(raw) ?: return ""
    fun dayStart(at: Date) = Calendar.getInstance().apply {
        time = at
        set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }
    val days = Math.round((dayStart(now).timeInMillis - dayStart(date).timeInMillis) / 86_400_000.0)
    fun written(skeleton: String) =
        SimpleDateFormat(DayPattern.getBestDateTimePattern(copy.locale, skeleton), copy.locale).format(date)
    return when {
        days == 0L -> DateFormat.getTimeInstance(DateFormat.SHORT, copy.locale).format(date)
        days == 1L -> android.icu.text.RelativeDateTimeFormatter.getInstance(copy.locale).format(
            android.icu.text.RelativeDateTimeFormatter.Direction.LAST,
            android.icu.text.RelativeDateTimeFormatter.AbsoluteUnit.DAY,
        ).replaceFirstChar { it.titlecase(copy.locale) }
        days in 2..6 -> written("EEEE")
        dayStart(date).get(Calendar.YEAR) == dayStart(now).get(Calendar.YEAR) -> written("dMMM")
        else -> written("dMMMy")
    }
}

private fun workPresence(state: String) = when (state) {
    "online" -> NessiePresence.Online
    "away" -> NessiePresence.Away
    "offline" -> NessiePresence.Offline
    else -> null
}

/** A person's picture in the library's avatar, with whether they are there. */
@Composable
private fun WorkPersonAvatar(
    session: PageSession, name: String, userId: String, uoaSub: String, state: String, size: NessieAvatarSize,
) {
    val cache = rememberPictures(session)
    val identity = JSONObject().put("uoaSub", uoaSub)
    val picture = rememberPersonPicture(cache, personPicturePaths(identity, userId))
    NessieAvatar(name, image = menuPicture(picture), size = size, presence = workPresence(state))
}

/** One waiting conversation: what was said last and by which network, how long it has waited and who has it. */
@Composable
internal fun WorkQueueRow(session: PageSession, row: JSONObject, presence: String, onClick: () -> Unit) {
    val name = row.text("customerLabel").ifEmpty { session.workWord("queue.unknownCustomer") }
    val message = row.optJSONObject("latestMessage")
    val waiting = row.text("oldestNeedsReplyAt")
    val holder = row.optJSONObject("assignee")
    NessieRowLayout(Modifier.clickable(onClick = onClick)) {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            NessieText(name, role = NessieTextRole.BodyStrong)
            if (message == null) {
                NessieText(session.workWord("dashboard.inbox.noMessages"), role = NessieTextRole.Label,
                    color = NessieColorRole.InkMuted)
            } else {
                val inbound = message.text("kind") == "inbound"
                val attachment = message.text("attachment")
                Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
                    NessieIcon(
                        if (inbound) NessieIconName.ArrowDown else NessieIconName.ArrowUpRight,
                        size = NessieIconSize.Sm,
                        color = if (inbound) NessieColorRole.WarningText else NessieColorRole.Accent,
                        label = session.workWord(
                            if (inbound) "dashboard.inbox.customerWroteLast" else "dashboard.inbox.replied"),
                    )
                    NessieText(
                        if (attachment.isEmpty()) message.text("preview")
                        else session.workWord("dashboard.inbox.attachmentPreview",
                            "label" to session.workWord("dashboard.inbox.attachments.$attachment")),
                        role = NessieTextRole.Label, maxLines = 2,
                    )
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                NessieText(session.inbox("providers." + row.text("provider")), Modifier.weight(1f),
                    role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
                if (waiting.isNotEmpty()) {
                    val spoken = session.workWord("dashboard.inbox.waiting", "date" to session.copy.date(waiting))
                    NessieText(session.workWait(waiting), Modifier.semantics { contentDescription = spoken },
                        role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
                } else if (row.text("latestMessageAt").isNotEmpty()) {
                    NessieText(accountsAgo(session, row.text("latestMessageAt")), role = NessieTextRole.Caption,
                        color = NessieColorRole.InkMuted)
                }
            }
            Row(
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (holder == null) {
                    NessieIcon(NessieIconName.Person, size = NessieIconSize.Sm, color = NessieColorRole.InkMuted)
                    NessieText(session.workWord("dashboard.inbox.unassigned"), role = NessieTextRole.Caption,
                        color = NessieColorRole.InkMuted)
                } else {
                    val label = holder.text("label").ifEmpty { session.workWord("common.unknownUser") }
                    WorkPersonAvatar(session, label, holder.text("userId"), "", presence, NessieAvatarSize.Xs)
                    NessieText(label, role = NessieTextRole.Caption, maxLines = 1)
                }
            }
        }
    }
}

/** One person of the team: whether they are there, since when, and what they have open. */
@Composable
internal fun WorkMemberRow(session: PageSession, member: JSONObject, presence: JSONObject?, openQueue: () -> Unit) {
    val user = member.text("userId")
    val name = member.text("label").ifEmpty { session.workWord("common.unknownUser") }
    val state = presence?.text("state").orEmpty().ifEmpty { "offline" }
    val count = member.optInt("openAssigned")
    val opens = count > 0 && user.isNotEmpty()
    val custom = presence?.text("statusLabel").orEmpty()
    val stateName = session.workWord("dashboard.members.status.$state")
    val since = session.workSince(presence?.text("since").orEmpty())
    NessieRowLayout(
        if (opens) Modifier.clickable(onClick = openQueue) else Modifier,
        leading = {
            WorkPersonAvatar(session, name, user, if (user.isEmpty()) member.text("uoaSub") else "",
                if (user.isEmpty()) "" else state, NessieAvatarSize.Md)
        },
        trailing = if (opens) ({ NessieIcon(NessieIconName.ChevronRight, size = NessieIconSize.Sm,
            color = NessieColorRole.InkSubtle) }) else null,
    ) {
        NessieText(name, role = NessieTextRole.BodyStrong)
        NessieText(
            listOf(presence?.text("statusEmoji").orEmpty(), custom.ifEmpty { stateName })
                .filter(String::isNotEmpty).joinToString(" "),
            role = NessieTextRole.Caption,
        )
        if (since.isNotEmpty()) NessieText(
            // A custom status names itself above, so this line says whose since it is.
            if (custom.isEmpty()) session.workWord("dashboard.members.since", "time" to since)
            else session.workWord("dashboard.members.stateSince", "state" to stateName, "time" to since),
            role = NessieTextRole.Caption, color = NessieColorRole.InkMuted,
        )
        NessieText(
            if (opens) session.workCount("dashboard.members.open", count)
            else session.workWord("dashboard.members.none"),
            role = NessieTextRole.Label, color = if (opens) NessieColorRole.Link else NessieColorRole.InkMuted,
        )
    }
}
