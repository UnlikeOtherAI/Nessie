package works.nessie.family.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieIconSize

/** Somebody of the family as every part draws them. */
data class FamPerson(
    val id: String,
    val name: String,
    val colour: FamPersonColour,
    val picture: Painter? = null,
    /** The whole family rather than one person. */
    val isFamily: Boolean = false,
) {
    /** A family shares its surname, so the first name's letter alone tells people apart. */
    internal val letter: String get() = name.firstOrNull { it.isLetterOrDigit() }?.uppercase().orEmpty()
}

enum class FamDiscSize(internal val dp: Dp) {
    Small(FamSize.discSmall),
    Regular(FamSize.disc),
    Large(FamSize.discLarge),
    Hero(FamSize.discHero),
}

private const val MOST_DISC_GROWTH = 1.6f

/** How wide a disc is drawn: it grows with the reader's text. For a picture that stands where a disc does. */
val FamDiscSize.side: Dp
    @Composable @ReadOnlyComposable get() = dp * unit.coerceAtMost(MOST_DISC_GROWTH)

/** A person: their picture, or their letter in their colour. `label` is spoken. */
@Composable
fun FamDisc(
    person: FamPerson, modifier: Modifier = Modifier, size: FamDiscSize = FamDiscSize.Regular,
    label: String = person.name,
) {
    val palette = LocalFamPalette.current
    val side = size.side
    val ink = person.colour.ink(palette)
    Box(
        modifier
            .size(side)
            .clip(CircleShape)
            .background(palette.page)
            .background(ink.copy(alpha = palette.tint + 0.04f))
            .clearAndSetSemantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        when {
            person.picture != null ->
                Image(person.picture, null, Modifier.size(side), contentScale = ContentScale.Crop)
            person.isFamily -> NessieIcon(
                NessieIconName.Users, size = if (size == FamDiscSize.Small) NessieIconSize.Sm else NessieIconSize.Md,
                tint = ink,
            )
            else -> {
                val letter = with(LocalDensity.current) { (side * 0.42f).toSp() }
                BasicText(
                    person.letter, maxLines = 1, softWrap = false,
                    style = FamType.Strong.style.copy(
                        color = ink, fontSize = letter, lineHeight = letter * 1.2f, fontWeight = FontWeight.W600,
                    ),
                )
            }
        }
    }
}

/** Who something is for: overlapping discs, the rest counted. */
@Composable
fun FamPeople(
    people: List<FamPerson>, modifier: Modifier = Modifier, size: FamDiscSize = FamDiscSize.Regular, most: Int = 3,
) {
    val palette = LocalFamPalette.current
    val names = people.joinToString { it.name }
    Row(
        modifier.clearAndSetSemantics { contentDescription = names },
        horizontalArrangement = Arrangement.spacedBy((-9).dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        for (person in people.take(most)) {
            Box(Modifier.background(palette.page, CircleShape).padding(2.dp)) { FamDisc(person, size = size) }
        }
        if (people.size > most) {
            FamText(
                "+${people.size - most}", FamType.Small, Modifier.padding(start = 14.dp), colour = palette.inkMuted,
                weight = FontWeight.W600,
            )
        }
    }
}

/** A person's own colour, picked from the six. */
@Composable
fun FamColourChoice(
    chosen: FamPersonColour?, name: (FamPersonColour) -> String, onChoose: (FamPersonColour) -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalFamPalette.current
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (colour in FamPersonColour.entries.filter { it != FamPersonColour.Family }) {
            val isChosen = colour == chosen
            FamFade({ onChoose(colour) }, Modifier.semantics { selected = isChosen }, label = name(colour)) {
                val ring = if (isChosen) Modifier.border(2.dp, palette.ink, CircleShape) else Modifier
                Box(Modifier.size(44.dp).then(ring), contentAlignment = Alignment.Center) {
                    Box(Modifier.size(34.dp).background(colour.ink(palette), CircleShape))
                }
            }
        }
    }
}
