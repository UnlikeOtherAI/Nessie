package works.nessie.family.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieIconSize

/** The top of a screen: a quiet line, the title, and at most two things to do. */
@Composable
fun FamHeader(
    title: String, modifier: Modifier = Modifier, eyebrow: String? = null, actions: (@Composable () -> Unit)? = null,
) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 44.dp),
        horizontalArrangement = Arrangement.spacedBy(FamSpace.inner), verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(FamSpace.hair)) {
            if (!eyebrow.isNullOrEmpty()) FamText(eyebrow, FamType.Note, colour = LocalFamPalette.current.inkMuted)
            FamText(title, FamType.Title, isHeading = true)
        }
        actions?.invoke()
    }
}

/** A heading, what it leads to, and its content on the page itself. */
@Composable
fun FamSection(
    title: String? = null, modifier: Modifier = Modifier, trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (title != null) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 32.dp),
                horizontalArrangement = Arrangement.spacedBy(FamSpace.inner),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                FamText(title, FamType.Section, Modifier.weight(1f), isHeading = true)
                trailing?.invoke()
            }
        }
        content()
    }
}

/** Something small whose press reaches further than it is drawn, without moving what is around it. */
private fun Modifier.reach(height: Dp): Modifier = layout { measurable, constraints ->
    val least = height.roundToPx().coerceAtMost(constraints.maxHeight)
    val placed = measurable.measure(constraints.copy(minHeight = least))
    val drawn = 20.dp.roundToPx().coerceAtMost(placed.height)
    layout(placed.width, drawn) { placed.place(0, (drawn - placed.height) / 2) }
}

/** A few words that lead somewhere. */
@Composable
fun FamLink(title: String, onClick: () -> Unit, modifier: Modifier = Modifier, label: String? = null) {
    // The words are small; what can be pressed around them is not.
    FamFade(onClick, modifier.reach(LocalFamView.current.press), label = label) {
        FamText(title, FamType.Note, colour = LocalFamPalette.current.link, weight = FontWeight.W500)
    }
}

/** A plain sentence where there is nothing to list. */
@Composable
fun FamQuiet(text: String, modifier: Modifier = Modifier) {
    FamText(text, FamType.Body, modifier, colour = LocalFamPalette.current.inkMuted)
}

enum class FamButtonTone {
    /** The one thing a screen is for. */
    Action,

    /** Something that waits on the reader. */
    Strong,

    /** Anything else. */
    Quiet,
    Danger,
}

@Composable
fun FamButton(
    title: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: NessieIconName? = null,
    tone: FamButtonTone = FamButtonTone.Action, isCompact: Boolean = false, isWide: Boolean = false,
    enabled: Boolean = true, label: String? = null,
) {
    val palette = LocalFamPalette.current
    val press = LocalFamView.current.press
    val (fill, ink) = when (tone) {
        FamButtonTone.Action -> palette.action to palette.onAction
        FamButtonTone.Strong -> palette.ink to palette.onInk
        FamButtonTone.Quiet -> palette.surface to palette.ink
        FamButtonTone.Danger -> palette.dangerSoft to palette.danger
    }
    val wide = if (isWide) Modifier.fillMaxWidth() else Modifier
    FamFade(onClick, modifier.then(wide), enabled = enabled, label = label) {
        Row(
            wide
                .background(fill, RoundedCornerShape(FamRadius.button))
                .heightIn(min = if (isCompact) 36.dp * unit else press)
                .padding(horizontal = if (isCompact) 14.dp else 18.dp, vertical = FamSpace.tight),
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (icon != null) NessieIcon(icon, size = NessieIconSize.Sm, tint = ink)
            FamText(
                title, if (isCompact) FamType.Strong else FamType.Item, colour = ink, weight = FontWeight.W600,
                align = TextAlign.Center,
            )
        }
    }
}

enum class FamRoundTone { Plain, Action, Soft }

/** One icon to press. */
@Composable
fun FamRoundButton(
    icon: NessieIconName, label: String, onClick: () -> Unit, modifier: Modifier = Modifier,
    tone: FamRoundTone = FamRoundTone.Plain, enabled: Boolean = true,
) {
    val palette = LocalFamPalette.current
    val ink = when (tone) {
        FamRoundTone.Plain -> palette.ink
        FamRoundTone.Action -> palette.onAction
        FamRoundTone.Soft -> palette.link
    }
    val fill = when (tone) {
        FamRoundTone.Plain -> Color.Transparent
        FamRoundTone.Action -> palette.action
        FamRoundTone.Soft -> palette.actionSoft
    }
    FamFade(onClick, modifier.widthIn(min = 44.dp).heightIn(min = 44.dp), enabled = enabled, label = label) {
        Box(
            Modifier.size((if (tone == FamRoundTone.Action) 36.dp else 40.dp) * unit).background(fill, CircleShape),
            contentAlignment = Alignment.Center,
        ) { NessieIcon(icon, tint = ink) }
    }
}
