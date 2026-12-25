package works.nessie.ui.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import works.nessie.ui.NessieAvatar
import works.nessie.ui.NessieAvatarShape
import works.nessie.ui.NessieAvatarSize
import works.nessie.ui.NessieAvatarStack
import works.nessie.ui.NessieBadge
import works.nessie.ui.NessieButton
import works.nessie.ui.NessieButtonRow
import works.nessie.ui.NessieButtonSize
import works.nessie.ui.NessieButtonVariant
import works.nessie.ui.NessieChip
import works.nessie.ui.NessieChipStrip
import works.nessie.ui.NessieDivider
import works.nessie.ui.NessieDot
import works.nessie.ui.NessieFAB
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconButton
import works.nessie.ui.NessieIconButtonVariant
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieIconSize
import works.nessie.ui.NessieLink
import works.nessie.ui.NessieMenu
import works.nessie.ui.NessieMenuItem
import works.nessie.ui.NessieMoreButton
import works.nessie.ui.NessiePill
import works.nessie.ui.NessiePresence
import works.nessie.ui.NessieSize
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextRole
import works.nessie.ui.NessieTone

private val actionsMenu = listOf(
    listOf(
        NessieMenuItem("Rename", NessieIconName.Pencil, onClick = noop),
        NessieMenuItem("Share", NessieIconName.Share, onClick = noop),
    ),
    listOf(NessieMenuItem("Delete", NessieIconName.Trash, destructive = true, onClick = noop)),
)

@Composable
internal fun ActionsPage() {
    Specimen("NessieButton", "Primary: the one action a screen is for. One per screen or sheet.") {
        Flow {
            NessieButton("Primary", noop, variant = NessieButtonVariant.Primary)
            NessieButton("Secondary", noop)
            NessieButton("Tinted", noop, variant = NessieButtonVariant.Tinted)
            NessieButton("Plain", noop, variant = NessieButtonVariant.Plain)
        }
        Flow {
            for (variant in NessieButtonVariant.entries) {
                NessieButton("Compact", noop, variant = variant, size = NessieButtonSize.Compact)
            }
        }
        Flow {
            NessieButton("Add ticket", noop, icon = NessieIconName.Plus, variant = NessieButtonVariant.Primary)
            NessieButton("Saving", noop, variant = NessieButtonVariant.Primary, isLoading = true)
            NessieButton("Disabled", noop, variant = NessieButtonVariant.Primary, enabled = false)
            NessieButton("Disabled", noop, enabled = false)
        }
        Flow {
            NessieButton("Delete", noop, variant = NessieButtonVariant.Primary, destructive = true)
            NessieButton("Delete", noop, destructive = true)
            NessieButton("Remove", noop, variant = NessieButtonVariant.Tinted, destructive = true)
            NessieButton("Remove", noop, variant = NessieButtonVariant.Plain, destructive = true)
        }
        NessieButton("Full width", noop, variant = NessieButtonVariant.Primary, fullWidth = true)
    }
    Specimen("NessieButtonRow", "The action that goes ahead first. Wraps when it does not fit.") {
        NessieButtonRow {
            NessieButton("Approve", noop, variant = NessieButtonVariant.Primary)
            NessieButton("Ask for changes", noop)
            NessieButton("Decline", noop, variant = NessieButtonVariant.Plain, destructive = true)
        }
    }
    Specimen("NessieLink", "A text action inside running content.") {
        Flow {
            NessieLink("Show all", noop)
            NessieLink("Open in browser", noop, icon = NessieIconName.ExternalLink)
            NessieLink("Remove access", noop, destructive = true)
        }
    }
    Specimen("NessieIconButton", "Always has a spoken label and a full touch target.") {
        Flow {
            NessieIconButton(NessieIconName.Search, "Search", noop)
            NessieIconButton(NessieIconName.Notifications, "Notifications", noop, badge = 3)
            NessieIconButton(NessieIconName.Plus, "Add", noop, variant = NessieIconButtonVariant.Tinted)
            NessieIconButton(NessieIconName.Send, "Send", noop, variant = NessieIconButtonVariant.Filled)
            NessieIconButton(
                NessieIconName.Close,
                "Close",
                noop,
                variant = NessieIconButtonVariant.Tinted,
                size = NessieButtonSize.Compact,
            )
            NessieIconButton(NessieIconName.Filter, "Filter", noop, enabled = false)
        }
    }
    Specimen("NessieFAB", "The floating action of a list. One per screen, bottom trailing.") {
        Row(
            Modifier.padding(vertical = NessieSpace.s8),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s16),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieFAB(NessieIconName.Pencil, "New message", noop)
            NessieFAB(NessieIconName.Plus, "New ticket", noop, title = "New ticket")
        }
    }
    Specimen("NessieMenu · NessieMoreButton", "A popup menu. Destructive items last, in their own section.") {
        Flow {
            NessieMenu(actionsMenu, label = "Actions") { MenuTrigger() }
            NessieMoreButton(actionsMenu)
        }
    }
}

/** What a `NessieMenu` opens from can be anything; this one looks like a secondary button. */
@Composable
private fun MenuTrigger() {
    Row(
        Modifier.heightIn(min = NessieSize.controlRegular).padding(horizontal = NessieSpace.s16),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NessieText("Actions", role = NessieTextRole.BodyStrong)
        NessieIcon(NessieIconName.ChevronDown, size = NessieIconSize.Sm)
    }
}

@Composable
internal fun MarksPage() {
    var filter by remember { mutableStateOf("open") }
    Specimen("NessiePill", "A status in a word. The tone carries the meaning; a screen never picks the colour.") {
        Flow {
            for (tone in NessieTone.entries) NessiePill(tone.name, tone = tone)
        }
        Flow {
            NessiePill("Running", tone = NessieTone.Info, icon = NessieIconName.Loader)
            NessiePill("Done", tone = NessieTone.Success, icon = NessieIconName.Check)
            NessiePill("Agent", outlined = true)
            NessiePill("Overdue", tone = NessieTone.Danger, outlined = true)
        }
    }
    Specimen("NessieBrandMark", "A service's, network's or maker's own mark, drawn by name.") { BrandMarkSample() }
    Specimen("NessieStageMark", "A stage's face or icon in its own colour, alone, in a pill and as people.") {
        StageMarkSample()
    }
    Specimen("NessieBadge · NessieDot", "A count, or the fact that there is something.") {
        Flow {
            NessieBadge(3)
            NessieBadge(42, tone = NessieTone.Danger)
            NessieBadge(120)
            NessieBadge(7, tone = NessieTone.Neutral)
            NessieDot(tone = NessieTone.Accent, label = "Unread")
            NessieDot(tone = NessieTone.Success, label = "Online")
            NessieDot(tone = NessieTone.Warning, label = "Away")
            NessieDot(tone = NessieTone.Danger, label = "Failed")
        }
    }
    Specimen("NessieChip · NessieChipStrip", "Filters above a list; tokens in a field.", bleeds = true) {
        NessieChipStrip {
            NessieChip("Open", isSelected = filter == "open", count = 12, onClick = { filter = "open" })
            NessieChip(
                "Mine",
                icon = NessieIconName.Person,
                isSelected = filter == "mine",
                onClick = { filter = "mine" },
            )
            NessieChip("Waiting", isSelected = filter == "waiting", count = 4, onClick = { filter = "waiting" })
            NessieChip("Closed", isSelected = filter == "closed", onClick = { filter = "closed" })
        }
        NessieChipStrip {
            NessieChip("ana@example.com", onRemove = noop)
            NessieChip("Design", icon = NessieIconName.Folder, onRemove = noop)
            NessieChip("Read only")
        }
    }
    Specimen("NessieAvatar", "Initials and a colour from the name until a picture arrives.") {
        Flow {
            NessieAvatar("Ana Novak", size = NessieAvatarSize.Xs)
            NessieAvatar("Ben Okoro", size = NessieAvatarSize.Sm)
            NessieAvatar("Chen Li", size = NessieAvatarSize.Md, presence = NessiePresence.Online)
            NessieAvatar("Dana Petrova", size = NessieAvatarSize.Lg, presence = NessiePresence.Away)
            NessieAvatar("Eli Stone", size = NessieAvatarSize.Xl, presence = NessiePresence.Unavailable)
        }
        Flow {
            NessieAvatar(
                "Research agent",
                icon = NessieIconName.Bot,
                size = NessieAvatarSize.Lg,
                shape = NessieAvatarShape.Tile,
            )
            NessieAvatar(
                "Billing",
                icon = NessieIconName.Folder,
                size = NessieAvatarSize.Lg,
                shape = NessieAvatarShape.Tile,
            )
            NessieAvatar(
                "Nessie",
                size = NessieAvatarSize.Lg,
                shape = NessieAvatarShape.Tile,
                presence = NessiePresence.Offline,
            )
        }
    }
    Specimen("NessieAvatarStack") {
        NessieAvatarStack(listOf("Ana Novak", "Ben Okoro", "Chen Li", "Dana Petrova", "Eli Stone"), limit = 3)
    }
    Specimen("NessieDivider", bleeds = true) {
        Column(
            Modifier.padding(vertical = NessieSpace.s4),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        ) {
            NessieDivider()
            NessieDivider(inset = NessieSize.avatarMd + NessieSpace.s16 + NessieSpace.s12)
        }
    }
}
