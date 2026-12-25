package works.nessie.family.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieDateDialog
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieIconSize
import java.util.Date
import java.util.Locale

/**
 * An entry as a row: when, a stripe in the person's colour, what, and who. `label` is everything the
 * row says, for TalkBack. `soon` is "in 20 min", on the next one; `clash` is what it stands against,
 * in words.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FamEntry(
    title: String, start: String, colour: FamPersonColour, people: List<FamPerson>, label: String,
    modifier: Modifier = Modifier, end: String? = null, place: String? = null, soon: String? = null,
    clash: String? = null, isOver: Boolean = false, isDone: Boolean = false, onClick: (() -> Unit)? = null,
) {
    val palette = LocalFamPalette.current
    val isQuiet = isOver || isDone
    val row = @Composable {
        Row(
            Modifier.fillMaxWidth().padding(vertical = FamSpace.small).height(IntrinsicSize.Min),
            horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.width(FamSize.time * unit).fillMaxHeight()) {
                FamText(
                    start, FamType.Time, colour = if (isOver) palette.inkMuted else palette.ink,
                    weight = if (isOver) FontWeight.W400 else null, isNumbers = true,
                )
                if (end != null) FamText(end, FamType.Note, colour = palette.inkMuted, isNumbers = true)
            }
            Box(
                Modifier.width(FamSize.stripe).fillMaxHeight().alpha(if (isOver) 0.45f else 1f)
                    .background(colour.ink(palette), RoundedCornerShape(1.5.dp)),
            )
            Column(
                Modifier.weight(1f).heightIn(min = 28.dp * unit),
                verticalArrangement = Arrangement.spacedBy(FamSpace.hair, Alignment.CenterVertically),
            ) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(FamSpace.small),
                    itemVerticalAlignment = Alignment.CenterVertically,
                ) {
                    FamText(
                        title, FamType.Item, colour = if (isQuiet) palette.inkMuted else palette.ink,
                        weight = if (isQuiet) FontWeight.W400 else null, isStruck = isDone,
                    )
                    if (soon != null) FamText(soon, FamType.Note, colour = palette.link, weight = FontWeight.W500)
                }
                if (!place.isNullOrEmpty()) FamText(place, FamType.Note, colour = palette.inkMuted)
                if (clash != null) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        NessieIcon(NessieIconName.Warning, size = NessieIconSize.Sm, tint = palette.alert)
                        FamText(clash, FamType.Note, colour = palette.alert, weight = FontWeight.W500)
                    }
                }
            }
            FamPeople(people)
        }
    }
    val shape = modifier.fillMaxWidth().heightIn(min = 44.dp)
    if (onClick != null) FamPress(onClick, shape, spread = FamSpace.small, label = label) { row() }
    else Box(shape.clearAndSetSemantics { contentDescription = label }) { row() }
}

/** A day of the strip. */
data class FamDay(
    val id: String,
    /** "Thu". */
    val name: String,
    /** "24". */
    val date: String,
    /** The whole day, spoken. */
    val label: String,
    val isToday: Boolean,
    /** Who has something that day. */
    val colours: List<FamPersonColour>,
)

private const val MOST_DOTS = 4

/** Seven days to choose from. */
@Composable
fun FamDayStrip(days: List<FamDay>, chosen: String, onChoose: (String) -> Unit, modifier: Modifier = Modifier) {
    val palette = LocalFamPalette.current
    Row(modifier.fillMaxWidth().selectableGroup()) {
        for (day in days) {
            val isChosen = day.id == chosen
            FamFade(
                { onChoose(day.id) },
                Modifier.weight(1f).testTag("fam.day." + day.id).semantics { selected = isChosen }, role = Role.Tab,
                label = day.label,
            ) {
                Column(
                    Modifier.fillMaxWidth().padding(vertical = FamSpace.tight),
                    verticalArrangement = Arrangement.spacedBy(FamSpace.tight),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    FamText(day.name, FamType.Small, colour = palette.inkMuted, maxLines = 1)
                    Box(
                        Modifier
                            .size((38.dp * unit).coerceAtMost(46.dp))
                            .background(if (isChosen) palette.ink else Color.Transparent, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        FamText(
                            day.date, FamType.Body, maxLines = 1, isNumbers = true,
                            colour = if (isChosen) palette.onInk else if (day.isToday) palette.link else palette.ink,
                            weight = if (isChosen || day.isToday) FontWeight.W600 else FontWeight.W500,
                        )
                    }
                    Row(Modifier.height(5.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                        for (colour in day.colours.take(MOST_DOTS)) {
                            Box(Modifier.size(5.dp).background(colour.ink(palette), CircleShape))
                        }
                    }
                }
            }
        }
    }
}

data class FamChip(val id: String, val title: String, val colour: FamPersonColour? = null)

/**
 * One of several, in a row that scrolls sideways: whose week. `margin` is the page's own, which the
 * row scrolls through.
 */
@Composable
fun FamChoiceChips(
    chips: List<FamChip>, chosen: String, onChoose: (String) -> Unit, modifier: Modifier = Modifier, margin: Dp = 0.dp,
) {
    val palette = LocalFamPalette.current
    Row(
        modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).selectableGroup().padding(horizontal = margin),
        horizontalArrangement = Arrangement.spacedBy(FamSpace.small),
    ) {
        for (chip in chips) {
            val isChosen = chip.id == chosen
            FamFade(
                { onChoose(chip.id) },
                Modifier.heightIn(min = LocalFamView.current.press).semantics { selected = isChosen },
                role = Role.RadioButton,
            ) {
                Row(
                    Modifier
                        .background(if (isChosen) palette.ink else Color.Transparent, CircleShape)
                        .border(1.dp, if (isChosen) Color.Transparent else palette.line, CircleShape)
                        .heightIn(min = 34.dp * unit)
                        .padding(horizontal = 13.dp),
                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (chip.colour != null) {
                        Box(Modifier.size(8.dp).background(chip.colour.ink(palette), CircleShape))
                    }
                    FamText(
                        chip.title, FamType.Note, colour = if (isChosen) palette.onInk else palette.ink,
                        weight = FontWeight.W500, maxLines = 1,
                    )
                }
            }
        }
    }
}

/** The dates on screen. A press opens a month to go further. */
@Composable
fun FamDateJump(
    title: String, label: String, date: Date, onJump: (Date) -> Unit, modifier: Modifier = Modifier,
    locale: Locale = Locale.getDefault(),
) {
    val palette = LocalFamPalette.current
    var isOpen by remember { mutableStateOf(false) }
    FamFade({ isOpen = true }, modifier.heightIn(min = LocalFamView.current.press), label = label) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            FamText(title, FamType.Section, Modifier.weight(1f, fill = false), weight = FontWeight.W500, maxLines = 1)
            NessieIcon(NessieIconName.ChevronDown, size = NessieIconSize.Sm, tint = palette.inkMuted)
        }
    }
    if (isOpen) {
        NessieDateDialog(
            label, date,
            onChange = {
                isOpen = false
                onJump(it)
            },
            onClose = { isOpen = false }, locale = locale,
        )
    }
}

private val SKY = 60.dp

/**
 * One thing in a young child's day: a sun or a moon on the wash of whose it is, what, when in words,
 * and who is in it. What is on now lies on a ground of its own. `spoken` is all of it, which a press
 * can read aloud.
 */
@Composable
fun FamMoment(
    title: String, words: String, spoken: String, icon: NessieIconName, colour: FamPersonColour,
    people: List<FamPerson>, onClick: () -> Unit, modifier: Modifier = Modifier, stage: String? = null,
    place: String? = null, isNow: Boolean = false,
) {
    val palette = LocalFamPalette.current
    val ink = colour.ink(palette)
    val shape = RoundedCornerShape(FamRadius.field)
    FamPress(onClick, modifier.fillMaxWidth(), radius = FamRadius.field, label = spoken) {
        Row(
            Modifier
                .fillMaxWidth()
                .background(if (isNow) palette.surface else Color.Transparent, shape)
                .padding(
                    horizontal = if (isNow) FamSpace.pad else 0.dp,
                    vertical = if (isNow) FamSpace.pad else FamSpace.inner,
                ),
            horizontalArrangement = Arrangement.spacedBy(FamSpace.pad), verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.size(SKY).background(ink.copy(alpha = palette.tint + 0.04f), shape),
                contentAlignment = Alignment.Center,
            ) { NessieIcon(icon, size = NessieIconSize.Xl, tint = ink) }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                if (stage != null) FamText(stage, FamType.Strong, colour = palette.link)
                FamText(title, FamType.Lead)
                FamText(words, FamType.Note, colour = palette.inkMuted)
                if (!place.isNullOrEmpty()) FamText(place, FamType.Note, colour = palette.inkMuted)
            }
            FamPeople(people)
        }
    }
}
