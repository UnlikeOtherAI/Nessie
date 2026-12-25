package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/**
 * One trigger of a conversation's Triggers section, as the web's row reads it (`AgentTriggerRow.tsx`): what it is,
 * when it runs, how it stands and whether a run is going. A reader who cannot open the trigger's page learns all of
 * that here. For a one-off that has run, `activity` holds how its run ended.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ConversationTriggerRow(
    session: PageSession,
    trigger: JSONObject,
    activity: JSONObject?,
    readOnly: Boolean,
    marksPrivate: Boolean,
    completed: Boolean = false,
    mailboxes: TriggerMailboxes? = null,
    onOpen: (() -> Unit)? = null,
) {
    val t = session.copy
    val speech = session.triggerSpeech()
    val config = trigger.obj("config")
    val type = trigger.text("type")
    val status = trigger.text("status")
    // A managed trigger is named by its source; another by its name, or by when it runs.
    val managed = TriggerFacts.managedName(trigger, speech)
    val summary = TriggerFacts.summary(trigger, speech)
    val title = managed ?: trigger.text("name").ifEmpty { summary }
    // A ticket trigger that will start no work says so by its mark.
    val stopped = type == "ticket_changed" && (!trigger.optBoolean("enabled") || status != "active")
    val palette = LocalNessiePalette.current
    // The sentence that says why it stopped: for a schedule that failed, stopped, or lost its authority.
    val failed = trigger.obj("scheduledFailures").text("lastError").isNotEmpty()
    val health = if (status in setOf("error", "needs_reauthorization") || failed) {
        TriggerFacts.health(trigger, speech)
    } else null
    // When it runs next and when it last ran. A repository webhook says its source instead, as on the web.
    val times = if (config.isNull("repositorySource")) buildList {
        if (status == "active" && trigger.text("nextRunAt").isNotEmpty()) {
            add(t("Next run: %@", t.date(trigger.text("nextRunAt"))))
        }
        val last = trigger.text("lastFiredAt")
        add(
            when {
                last.isNotEmpty() -> t("Last ran %@", t.date(last))
                TriggerFacts.isWatch(trigger) -> ""
                else -> t("It has not run yet.")
            },
        )
    }.filter { it.isNotEmpty() }.joinToString(" · ") else ""
    val row = @Composable {
        Column {
            NessieRowLayout(
                leading = {
                    NessieIcon(
                        when (type) {
                            "document_changed" -> NessieIconName.FileText
                            "event" -> NessieIconName.Announcements
                            "interval" -> NessieIconName.Refresh
                            "manual" -> NessieIconName.Pointer
                            "scheduled" -> NessieIconName.Clock
                            "ticket_changed" -> NessieIconName.Columns
                            "webhook" -> NessieIconName.Zap
                            else -> NessieIconName.Automations
                        },
                        size = NessieIconSize.Lg,
                        tint = if (stopped) palette.dangerText else palette.inkSubtle,
                    )
                },
                trailing = if (onOpen != null) ({
                    NessieIcon(NessieIconName.ChevronRight, size = NessieIconSize.Sm, color = NessieColorRole.InkSubtle)
                }) else null,
            ) {
                NessieText(title, role = NessieTextRole.BodyStrong)
                // How it stands, in chips: its state, the runs that failed in a row, whose it is, and what a run
                // is doing. A one-off that has run needs no state: its outcome says how it ended.
                FlowRow(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
                    if (!completed) {
                        val state = TriggerFacts.state(trigger, speech)
                        NessiePill(state.label, tone = state.tone)
                    }
                    TriggerFacts.failures(trigger, speech)?.takeIf { !completed }?.let {
                        NessieText(it, role = NessieTextRole.CaptionStrong, color = NessieColorRole.WarningText)
                    }
                    if (marksPrivate && trigger.text("visibility") == "private") {
                        NessiePill(
                            session.triggerWord("visibility.private"),
                            tone = NessieTone.Neutral,
                            icon = NessieIconName.Lock,
                        )
                    }
                    TriggerFacts.runState(activity, speech)?.let { NessiePill(it.label, tone = it.tone) }
                }
                if (!completed) {
                    if (managed == null && summary != title) {
                        NessieText(summary, role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
                    }
                    // What it does, in the words it was given: its description, or for somebody who cannot change it,
                    // the instruction itself.
                    val detail = if (readOnly) config.text("prompt") else trigger.text("description")
                    if (detail.isNotEmpty()) {
                        NessieText(detail, role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
                    }
                }
                if (times.isNotEmpty()) {
                    NessieText(times, role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle)
                }
            }
            if (health != null) NessiePageMargin { NessieNotice(health, tone = NessieTone.Danger) }
        }
    }
    if (onOpen == null) row() else NessiePressable(onOpen) { row() }
    // Beside the pressable row, not inside it: the mailbox is its own press.
    if (!completed && mailboxes != null) ConversationTriggerMailbox(session, trigger, mailboxes)
}
