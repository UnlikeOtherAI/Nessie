package works.nessie.ui.gallery

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.painter.ColorPainter
import androidx.compose.ui.text.font.FontFamily
import works.nessie.ui.LocalNessiePalette
import works.nessie.ui.NessieAvatarShape
import works.nessie.ui.NessieChoiceKind
import works.nessie.ui.NessieChoiceRow
import works.nessie.ui.NessieDataCell
import works.nessie.ui.NessieDataRow
import works.nessie.ui.NessieFace
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieLink
import works.nessie.ui.NessieListRow
import works.nessie.ui.NessieListSection
import works.nessie.ui.NessiePictureGrid
import works.nessie.ui.NessiePictureState
import works.nessie.ui.NessiePictureTile
import works.nessie.ui.NessiePill
import works.nessie.ui.NessieRowAccessory
import works.nessie.ui.NessieRowLayout
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSectionHeader
import works.nessie.ui.NessieSectionStyle
import works.nessie.ui.NessieSelectionMark
import works.nessie.ui.NessieStage
import works.nessie.ui.NessieStageTag
import works.nessie.ui.NessieSwipeAction
import works.nessie.ui.NessieSwipeRow
import works.nessie.ui.NessieSwitchRow
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTone
import works.nessie.ui.NessieValueRow

private val days = listOf("Mon", "Tue", "Wed")

@Composable
internal fun ListsPage() {
    var notify by remember { mutableStateOf(true) }
    var digest by remember { mutableStateOf(false) }
    var locked by remember { mutableStateOf(true) }
    var plan by remember { mutableStateOf("team") }
    var chosen by remember { mutableStateOf(listOf("Mon", "Wed")) }
    var expanded by remember { mutableStateOf(true) }
    Specimen("NessieSection · Grouped", "Rows on a card. For settings, forms and details.", bleeds = true) {
        NessieSection(title = "Account", footer = "A footer explains what the group does, in a sentence.") {
            NessieListRow(
                "Profile",
                leading = NessieRowLeading.Icon(NessieIconName.Person),
                accessory = NessieRowAccessory.Chevron,
                onClick = noop,
            )
            NessieListRow(
                "Language",
                leading = NessieRowLeading.Icon(NessieIconName.Globe),
                accessory = NessieRowAccessory.Value("English"),
                onClick = noop,
            )
            NessieListRow(
                "Sign out",
                leading = NessieRowLeading.Icon(NessieIconName.SignOut, NessieTone.Danger),
                destructive = true,
                onClick = noop,
            )
        }
    }
    Specimen("NessieSection · Plain", "Rows edge to edge. For a page that is one list.", bleeds = true) {
        NessieSection(title = "Today", style = NessieSectionStyle.Plain) {
            NessieListRow(
                "Ana Novak",
                subtitle = "Can we move the review to Thursday? I’m out on Wednesday.",
                meta = "09:41",
                leading = NessieRowLeading.Avatar("Ana Novak"),
                isEmphasized = true,
                onClick = noop,
            )
            NessieListRow(
                "Billing agent",
                subtitle = "Three invoices are ready for approval.",
                meta = "08:12",
                leading = NessieRowLeading.Avatar(
                    "Billing agent",
                    icon = NessieIconName.Bot,
                    shape = NessieAvatarShape.Tile,
                ),
                accessory = NessieRowAccessory.Badge(3),
                onClick = noop,
            )
        }
    }
    Specimen("NessieListRow", "One row for every list: leading mark, two lines, meta, accessory.", bleeds = true) {
        NessieSection(style = NessieSectionStyle.Plain) {
            NessieListRow("Title only", onClick = noop)
            NessieListRow(
                "With a second line",
                subtitle = "The second line wraps to two lines and then stops.",
                onClick = noop,
            )
            NessieListRow(
                "Unread",
                subtitle = "A dot marks it.",
                meta = "Mon",
                leading = NessieRowLeading.Dot(NessieTone.Accent),
                isEmphasized = true,
                onClick = noop,
            )
            NessieListRow(
                "Icon and chevron",
                leading = NessieRowLeading.Icon(NessieIconName.Folder),
                accessory = NessieRowAccessory.Chevron,
                onClick = noop,
            )
            NessieListRow(
                "Status pill",
                leading = NessieRowLeading.Icon(NessieIconName.Computer),
                accessory = NessieRowAccessory.Pill("Online", NessieTone.Success),
                onClick = noop,
            )
            NessieListRow("Chosen", accessory = NessieRowAccessory.Check, isSelected = true, onClick = noop)
            NessieListRow("Not tappable", subtitle = "No action: the row is information.")
            NessieListRow(
                "With a stage", subtitle = "Named under the text, in its own colour.",
                stageTag = NessieStageTag("Prospect", NessieStage(face = NessieFace.SmilePlus, tone = NessieTone.Info)),
                onClick = noop,
            )
        }
    }
    Specimen(
        "NessieSwipeRow",
        "Actions behind a row. Every one is also in the row’s menu or its screen.",
        bleeds = true,
    ) {
        NessieSection(style = NessieSectionStyle.Plain) {
            NessieSwipeRow(
                leading = listOf(NessieSwipeAction("Read", NessieIconName.MarkRead, onClick = noop)),
                trailing = listOf(NessieSwipeAction("Archive", NessieIconName.Archive, NessieTone.Neutral, noop)),
            ) {
                NessieListRow("Swipe me", subtitle = "Left for Archive, right for Read.", onClick = noop)
            }
        }
    }
    Specimen("NessieSectionHeader", "With a count, a trailing action, or collapsible.", bleeds = true) {
        NessieSectionHeader("Members", count = 12, trailing = { NessieLink("Invite", noop) })
        NessieSectionHeader("Archived", count = 3, isExpanded = expanded, onToggle = { expanded = it })
    }
    Specimen("NessieValueRow", "A fact: a label and its value.", bleeds = true) {
        NessieSection(style = NessieSectionStyle.Plain) {
            NessieValueRow("Customer", "Brightwater Ltd")
            NessieValueRow("Reference", "INV-20418", isMonospaced = true)
            NessieValueRow("Status", "Overdue by 6 days", tone = NessieTone.Danger)
        }
    }
    Specimen(
        "NessieSwitchRow",
        "Changes at once and saves itself. Says why when it cannot be changed.",
        bleeds = true,
    ) {
        NessieSection(style = NessieSectionStyle.Plain) {
            NessieSwitchRow(
                "Mentions",
                notify,
                { notify = it },
                detail = "When someone mentions you.",
                icon = NessieIconName.Notifications,
            )
            NessieSwitchRow("Weekly digest", digest, { digest = it }, isBusy = true)
            NessieSwitchRow(
                "Two-step sign-in",
                locked,
                { locked = it },
                lockedReason = "Required by your organisation.",
            )
        }
    }
    Specimen("NessiePictureGrid · NessiePictureTile", "Pictures to choose from.") {
        val pictures = listOf(
            "Harbour" to NessiePictureState.Ready(ColorPainter(LocalNessiePalette.current.accent)),
            "Workshop" to NessiePictureState.Loading,
            "Old logo" to NessiePictureState.Failed,
        )
        NessiePictureGrid(pictures) { (name, picture), modifier ->
            NessiePictureTile(name, picture, {}, modifier, isSelected = name == "Harbour")
        }
    }
    Specimen("NessieChoiceRow", "One of several, or any number of several.", bleeds = true) {
        NessieSection(title = "One", style = NessieSectionStyle.Plain) {
            NessieChoiceRow("Personal", plan == "personal", { plan = "personal" }, detail = "Only you.")
            NessieChoiceRow("Team", plan == "team", { plan = "team" }, detail = "Everyone in this team.")
            NessieChoiceRow("Organisation", false, {}, detail = "Every team.",
                lockedReason = "Only an owner can share this far.")
            NessieChoiceRow("Serif", plan == "serif", { plan = "serif" }, detail = "A sample in its own font.",
                titleFontFamily = FontFamily.Serif)
        }
        NessieSection(title = "Several", style = NessieSectionStyle.Plain) {
            for (day in days) {
                NessieChoiceRow(
                    day,
                    day in chosen,
                    { chosen = if (day in chosen) chosen - day else chosen + day },
                    kind = NessieChoiceKind.Multiple,
                )
            }
        }
    }
    Specimen(
        "NessieRowLayout · NessieSelectionMark",
        "The bones of a row, for one no other row fits.",
        bleeds = true,
    ) {
        NessieSection(style = NessieSectionStyle.Plain) {
            NessieRowLayout(
                leading = { NessieSelectionMark(NessieChoiceKind.Multiple, isOn = false, isMixed = true) },
                trailing = { NessiePill("3 of 8") },
            ) {
                NessieText("Select all")
            }
            NessieRowLayout(
                leading = { NessieSelectionMark(NessieChoiceKind.Single, isOn = true) },
                trailing = { NessieSelectionMark(NessieChoiceKind.Multiple, isOn = true) },
            ) {
                NessieText("Chosen")
            }
        }
    }
    Specimen("NessieListSection", "One section of a NessieList that is given children.", bleeds = true) {
        NessieListSection(title = "Pinned") {
            NessieListRow("Brightwater Ltd", accessory = NessieRowAccessory.Chevron, onClick = noop)
            NessieListRow("Northwind Trading", accessory = NessieRowAccessory.Chevron, onClick = noop)
        }
    }
    Specimen("NessieDataRow", "A record on a phone: what a table row becomes.", bleeds = true) {
        NessieSection(style = NessieSectionStyle.Plain) {
            NessieDataRow(
                "Brightwater Ltd",
                subtitle = "INV-20418 · due 12 Dec",
                amount = "£4,120.00",
                status = "Overdue",
                statusTone = NessieTone.Danger,
                onClick = noop,
            )
            NessieDataRow(
                "Northwind Trading",
                subtitle = "INV-20431",
                amount = "£980.50",
                status = "Paid",
                statusTone = NessieTone.Success,
                cells = listOf(
                    NessieDataCell("Issued", "2 Dec"),
                    NessieDataCell("Paid", "9 Dec"),
                    NessieDataCell("Method", "Bank"),
                ),
                onClick = noop,
            )
        }
    }
}
