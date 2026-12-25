package works.nessie.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

/** What a tile has of its picture so far. */
public sealed interface NessiePictureState {
    public data object Loading : NessiePictureState

    public data object Failed : NessiePictureState

    public data class Ready(val painter: Painter) : NessiePictureState
}

/** Pictures to choose from, as many to a row as fit. [tile] draws a [NessiePictureTile] with the given modifier. */
@Composable
public fun <T> NessiePictureGrid(
    items: List<T>,
    modifier: Modifier = Modifier,
    tile: @Composable (T, Modifier) -> Unit,
) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val columns = ((maxWidth + NessieSpace.s12) / (NessieSize.pictureTile + NessieSpace.s12)).toInt()
            .coerceAtLeast(1)
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
            for (row in items.chunked(columns)) {
                Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                    for (item in row) tile(item, Modifier.weight(1f))
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/** One picture of a grid with its name under it. A picture that could not be read can still be chosen by name. */
@Composable
public fun NessiePictureTile(
    name: String,
    picture: NessiePictureState,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    isSelected: Boolean = false,
) {
    val palette = LocalNessiePalette.current
    val strings = LocalNessieStrings.current
    val state = when (picture) {
        NessiePictureState.Loading -> strings.loading
        NessiePictureState.Failed -> strings.pictureFailed
        is NessiePictureState.Ready -> ""
    }
    val shape = RoundedCornerShape(NessieRadius.md)
    Column(
        modifier
            .selectable(
                selected = isSelected,
                interactionSource = remember { MutableInteractionSource() },
                indication = pressIndication(NessieFeedback.Highlight),
                role = Role.RadioButton,
                onClick = onClick,
            )
            .semantics(mergeDescendants = true) { stateDescription = state },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(4f / 3f)
                .clip(shape)
                .background(palette.surfaceSunken)
                .border(if (isSelected) 2.dp else 1.dp, if (isSelected) palette.accent else palette.border, shape),
            contentAlignment = Alignment.Center,
        ) {
            when (picture) {
                NessiePictureState.Loading -> NessieSpinner()
                NessiePictureState.Failed ->
                    NessieIcon(NessieIconName.Warning, size = NessieIconSize.Lg, color = NessieColorRole.InkSubtle)
                is NessiePictureState.Ready ->
                    Image(picture.painter, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
            if (isSelected) {
                NessieIcon(
                    NessieIconName.CheckCircle,
                    Modifier.align(Alignment.TopEnd).padding(NessieSpace.s4),
                    size = NessieIconSize.Lg,
                    color = NessieColorRole.Accent,
                )
            }
        }
        NessieText(name, role = NessieTextRole.Footnote, maxLines = 2, textAlign = TextAlign.Center)
    }
}
