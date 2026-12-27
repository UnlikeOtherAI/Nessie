package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import works.nessie.ui.*

private val pillShape = RoundedCornerShape(NessieRadius.full)

/** Double paperplane mark for Send All in the Outbox top bar. */
@Composable
internal fun OutboxDoublePaperplaneButton(
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNessiePalette.current
    NessiePressable(
        onClick = onClick,
        modifier = modifier.size(NessieSize.touchTarget),
        enabled = enabled,
        feedback = NessieFeedback.Fade,
        label = label,
        contentAlignment = Alignment.Center,
    ) {
        val alpha = if (enabled) 1f else NessieOpacity.disabled
        Box(Modifier.size(22.dp).alpha(alpha)) {
            NessieIcon(
                NessieIconName.Send,
                Modifier.align(Alignment.BottomStart).offset(x = (-1).dp, y = 1.dp).alpha(0.6f),
                size = NessieIconSize.Sm,
                tint = palette.ink,
            )
            NessieIcon(
                NessieIconName.Send,
                Modifier.align(Alignment.TopEnd).offset(x = 1.dp, y = (-1).dp),
                size = NessieIconSize.Sm,
                tint = palette.ink,
            )
        }
    }
}

/** Apple Mail-style horizontal category bar for Outbox views with real-time counts. */
@Composable
internal fun OutboxCategoryBar(
    session: PageSession,
    views: List<String>,
    selectedView: String,
    includeAll: Boolean,
    counts: JSONObject?,
    onSelect: (String) -> Unit,
) {
    val palette = LocalNessiePalette.current
    Column(Modifier.fillMaxWidth().background(palette.surface)) {
        NessieChipStrip(Modifier.padding(vertical = NessieSpace.s8)) {
            if (includeAll) {
                OutboxCategoryPill(
                    title = outreachCopy(session, "b.sales.all"),
                    icon = NessieIconName.Inbox,
                    count = null,
                    selected = selectedView.isEmpty(),
                    onClick = { onSelect("") },
                )
            }
            for (view in views) {
                val count = counts?.takeIf { it.has(view) }?.optInt(view)
                OutboxCategoryPill(
                    title = outreachCopy(session, "b.views.$view"),
                    icon = outboxCategoryIcon(view),
                    count = count,
                    selected = selectedView == view,
                    onClick = { onSelect(view) },
                )
            }
        }
        NessieDivider()
    }
}

private fun outboxCategoryIcon(view: String): NessieIconName = when (view) {
    "to_review" -> NessieIconName.Eye
    "scheduled" -> NessieIconName.Clock
    "with_agent" -> NessieIconName.Refresh
    "sent" -> NessieIconName.Check
    "skipped" -> NessieIconName.X
    else -> NessieIconName.Inbox
}

@Composable
private fun OutboxCategoryPill(
    title: String,
    icon: NessieIconName,
    count: Int?,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val palette = LocalNessiePalette.current
    val fg = if (selected) palette.onAccent else palette.inkMuted
    val bg = if (selected) palette.accent else palette.surfaceRaised
    val spoken = if (count != null) "$title, $count" else title
    NessiePressable(
        onClick = onClick,
        modifier = Modifier.heightIn(min = NessieSize.controlCompact),
        feedback = NessieFeedback.Fade,
        isSelected = selected,
        label = spoken,
    ) {
        Row(
            Modifier
                .heightIn(min = NessieSize.controlCompact)
                .background(bg, pillShape)
                .padding(horizontal = if (selected) NessieSpace.s12 else NessieSpace.s8),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieIcon(icon, size = NessieIconSize.Sm, tint = fg)
            if (selected) {
                NessieText(title, role = NessieTextRole.LabelStrong, tint = fg, maxLines = 1)
            }
            if (count != null && (selected || count > 0)) {
                NessieText(
                    count.toString(),
                    role = if (selected) NessieTextRole.LabelStrong else NessieTextRole.Label,
                    tint = fg.copy(alpha = if (selected) 0.9f else 0.78f),
                    maxLines = 1,
                    tabularNumbers = true,
                )
            }
        }
    }
}

/**
 * Apple Mail-style Outbox row: no leading icon, uniform body font size,
 * scheduled-only time, right-hand vertical stack of tiny status icons, and
 * chevron furthest right, wrapped in `NessieSwipeRow` for Skip/Send actions.
 */
@Composable
internal fun OutboxRow(
    session: PageSession,
    item: JSONObject,
    onOpen: () -> Unit,
    onQuickSkip: () -> Unit,
    onQuickSend: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNessiePalette.current
    val recipient = item.obj("recipient")
    val title = recipient.text("business").ifEmpty { recipient.clientMarketingLabel() }
    val message = item.obj("message")
    val subject = if (item.text("channel") == "email") message.text("subject").trim() else ""
    val preview = outboxPlainPreview(commsEmailPlainText(message.text("body")))
    val scheduledTime = outboxScheduledLabel(item, session.copy.locale)
    val rewriting = outboxIsRewriting(item)
    val seen = item.optBoolean("seen")
    val tracked = outboxHasTracking(item)
    val opened = item.text("firstOpenedAt").isNotEmpty()
    val version = item.optInt("contentVersion", 1).coerceAtLeast(1)

    val saved = !OutboxEdits.blocksQueue(session.route, item.id)
    val trailingActions = buildList {
        if (saved && outboxCanQuickSkip(item)) {
            add(NessieSwipeAction(
                title = outreachCopy(session, "b.actions.skip"),
                icon = NessieIconName.X,
                tone = NessieTone.Danger,
                onClick = onQuickSkip,
            ))
        }
        if (saved && outboxCanQuickSend(item)) {
            add(NessieSwipeAction(
                title = outreachCopy(session, "b.actions.sendQuick"),
                icon = NessieIconName.Send,
                tone = NessieTone.Accent,
                onClick = onQuickSend,
            ))
        }
    }

    val rowBody: @Composable () -> Unit = {
        NessiePressable(onClick = onOpen) {
            NessieRowLayout(
                trailing = {
                    NessieIcon(
                        NessieIconName.ChevronRight,
                        size = NessieIconSize.Sm,
                        color = NessieColorRole.InkSubtle,
                    )
                },
            ) {
                Row(
                    Modifier.fillMaxWidth().height(IntrinsicSize.Min),
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s2)) {
                        Row(
                            Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            NessieText(
                                title,
                                Modifier.weight(1f),
                                role = NessieTextRole.BodyStrong,
                                color = NessieColorRole.Ink,
                                maxLines = 1,
                            )
                            if (scheduledTime != null) {
                                NessieText(
                                    scheduledTime,
                                    role = NessieTextRole.Caption,
                                    color = NessieColorRole.InkSubtle,
                                    maxLines = 1,
                                    tabularNumbers = true,
                                )
                            }
                        }
                        if (subject.isNotEmpty()) {
                            NessieText(
                                subject,
                                role = NessieTextRole.Body,
                                color = NessieColorRole.Ink,
                                maxLines = 1,
                            )
                        }
                        if (preview.isNotEmpty()) {
                            NessieText(
                                preview,
                                role = NessieTextRole.Body,
                                color = NessieColorRole.InkMuted,
                                maxLines = 2,
                            )
                        }
                    }
                    Column(
                        Modifier.widthIn(min = 20.dp).fillMaxHeight(),
                        verticalArrangement = Arrangement.SpaceEvenly,
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        if (rewriting) {
                            NessieIcon(
                                NessieIconName.Refresh,
                                size = NessieIconSize.Sm,
                                tint = palette.warning,
                                label = outreachCopy(session, "b.row.rewriting"),
                            )
                        }
                        if (seen) {
                            NessieIcon(
                                NessieIconName.Eye,
                                size = NessieIconSize.Sm,
                                color = NessieColorRole.InkSubtle,
                                label = outreachCopy(session, "b.row.seen"),
                            )
                        }
                        if (tracked) {
                            NessieIcon(
                                NessieIconName.Telemetry,
                                size = NessieIconSize.Sm,
                                tint = if (opened) palette.accent else palette.inkSubtle,
                                label = outreachCopy(
                                    session, if (opened) "b.tracking.imageLoaded" else "b.row.tracked",
                                ),
                            )
                        }
                        NessieText(
                            "v$version",
                            role = NessieTextRole.Micro,
                            color = NessieColorRole.InkSubtle,
                            maxLines = 1,
                            tabularNumbers = true,
                        )
                    }
                }
            }
        }
    }

    if (trailingActions.isEmpty()) {
        Box(modifier) { rowBody() }
    } else {
        NessieSwipeRow(modifier = modifier, trailing = trailingActions) { rowBody() }
    }
}
