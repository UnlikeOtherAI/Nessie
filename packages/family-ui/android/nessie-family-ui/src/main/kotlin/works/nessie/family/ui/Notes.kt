package works.nessie.family.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieIconSize

enum class FamNoticeTone { Plain, Alert, Good, Danger, Info }

/** Something to know, with what can be done about it. */
@Composable
fun FamNotice(
    text: String, modifier: Modifier = Modifier, note: String? = null, icon: NessieIconName? = null,
    tone: FamNoticeTone = FamNoticeTone.Plain, action: (@Composable () -> Unit)? = null,
) {
    val palette = LocalFamPalette.current
    val shape = RoundedCornerShape(FamRadius.field)
    val (fill, mark) = when (tone) {
        FamNoticeTone.Plain -> Color.Transparent to palette.inkMuted
        FamNoticeTone.Info -> palette.surface to palette.inkMuted
        FamNoticeTone.Alert -> palette.alertSoft to palette.alert
        FamNoticeTone.Good -> palette.goodSoft to palette.good
        FamNoticeTone.Danger -> palette.dangerSoft to palette.danger
    }
    Row(
        modifier
            .fillMaxWidth()
            .background(fill, shape)
            .border(1.dp, if (tone == FamNoticeTone.Plain) palette.line else Color.Transparent, shape)
            .padding(horizontal = 14.dp, vertical = FamSpace.inner),
        horizontalArrangement = Arrangement.spacedBy(FamSpace.inner), verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) NessieIcon(icon, tint = mark)
        Column(
            Modifier.weight(1f).semantics(mergeDescendants = true) {},
            verticalArrangement = Arrangement.spacedBy(FamSpace.hair),
        ) {
            FamText(text, FamType.Body)
            if (!note.isNullOrEmpty()) FamText(note, FamType.Note, colour = palette.inkMuted)
        }
        action?.invoke()
    }
}

/** How much of today is done. `label` is spoken; the words beside the heading say the same. */
@Composable
fun FamProgress(part: Float, label: String, modifier: Modifier = Modifier) {
    val palette = LocalFamPalette.current
    val drawn by animateFloatAsState(part.coerceIn(0f, 1f), tween(FamMotion.fold), label = "progress")
    Box(
        modifier
            .fillMaxWidth()
            .height(6.dp)
            .clip(CircleShape)
            .background(palette.surface)
            .clearAndSetSemantics { contentDescription = label },
    ) {
        if (drawn > 0f) Box(Modifier.fillMaxWidth(drawn).fillMaxHeight().background(palette.good, CircleShape))
    }
}

private const val MOST_COUNTED = 99

/** How many wait. */
@Composable
fun FamBadge(count: Int, modifier: Modifier = Modifier, isSmall: Boolean = false) {
    val palette = LocalFamPalette.current
    val side = if (isSmall) 17.dp else 22.dp
    // A count is a measurement of its disc: it does not grow with the reader's text size.
    val size = with(LocalDensity.current) { (if (isSmall) 11.dp else 12.dp).toSp() }
    Box(
        modifier
            .widthIn(min = side)
            .height(side)
            .background(palette.action, CircleShape)
            .padding(horizontal = if (isSmall) 5.dp else 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        BasicText(
            if (count > MOST_COUNTED) "$MOST_COUNTED+" else count.toString(), maxLines = 1, softWrap = false,
            style = FamType.Small.style.copy(
                color = palette.onAction, fontSize = size, lineHeight = size * 1.2f, fontWeight = FontWeight.W600,
                fontFeatureSettings = "tnum",
            ),
        )
    }
}

/** Nothing here yet, and what to do about it. */
@Composable
fun FamEmpty(
    text: String, icon: NessieIconName, modifier: Modifier = Modifier, title: String? = null,
    action: (@Composable () -> Unit)? = null,
) {
    val palette = LocalFamPalette.current
    Box(modifier.fillMaxWidth().padding(vertical = 32.dp), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 360.dp), verticalArrangement = Arrangement.spacedBy(6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            NessieIcon(icon, Modifier.padding(bottom = 6.dp), size = NessieIconSize.Xl, tint = palette.mark)
            if (title != null) FamText(title, FamType.Section, align = TextAlign.Center)
            FamText(text, FamType.Body, colour = palette.inkMuted, align = TextAlign.Center)
            if (action != null) Box(Modifier.padding(top = FamSpace.small)) { action() }
        }
    }
}

/** Still being read. `label` is spoken. */
@Composable
fun FamWaiting(label: String, modifier: Modifier = Modifier, rows: Int = 3) {
    val palette = LocalFamPalette.current
    Column(
        modifier.fillMaxWidth().padding(vertical = FamSpace.inner).clearAndSetSemantics { contentDescription = label },
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        repeat(rows) { row ->
            Box(
                Modifier.widthIn(max = if (row % 2 == 0) 260.dp else 190.dp).fillMaxWidth().height(14.dp)
                    .background(palette.surface, CircleShape),
            )
        }
    }
}

/** What stands where something could not be read. */
@Composable
fun FamFailed(failure: String, modifier: Modifier = Modifier, retryLabel: String = "", retry: (() -> Unit)? = null) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 44.dp), horizontalArrangement = Arrangement.spacedBy(FamSpace.inner),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FamQuiet(failure, Modifier.weight(1f, fill = false))
        if (retry != null) FamButton(retryLabel, retry, tone = FamButtonTone.Quiet, isCompact = true)
    }
}
