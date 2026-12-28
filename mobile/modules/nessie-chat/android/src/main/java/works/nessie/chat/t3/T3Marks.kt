package works.nessie.chat

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject
import works.nessie.ui.NessieBrandMark
import works.nessie.ui.NessieColor
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieMarkName

/** Whose model something is: the provider's icon, and the account's initials where two accounts share one icon. */
internal data class T3Mark(
    val driver: String, val label: String = "", val initials: String = "", val color: String = "",
    val name: String = "", val summary: String = "",
) {
    constructor(json: JSONObject) : this(
        json.text("driver"), json.text("label"), json.text("initials"), json.text("color"), json.text("name"),
        json.text("summary"),
    )
}

/** An icon grows with the reader's text, as T3's do. */
@Composable
internal fun t3Scaled(size: Dp): Dp = size * LocalDensity.current.fontScale

@Composable
internal fun T3Icon(name: NessieIconName, size: Dp = 14.dp, ink: T3Ink = T3Ink.Muted, tint: Color? = null) {
    NessieIcon(name, t3Scaled(size), tint ?: ink.color)
}

/**
 * [ground] is the colour behind the icon, which rings the initials. With [corner] the icon stays centred in its
 * place and the initials hang outside it.
 */
@Composable
internal fun T3ProviderIcon(
    mark: T3Mark, modifier: Modifier = Modifier, size: Dp = 16.dp, ground: T3Ink = T3Ink.Screen,
    corner: Boolean = false,
) {
    val side = t3Scaled(size)
    val spoken = modifier.clearAndSetSemantics { if (mark.label.isNotEmpty()) contentDescription = mark.label }
    if (corner) Box(spoken.size(side)) {
        T3ProviderGlyph(mark, side)
        T3Initials(mark, size, ground, Modifier.offset(x = side - 4.dp, y = side - 10.dp))
    } else Row(spoken, verticalAlignment = Alignment.Bottom) {
        T3ProviderGlyph(mark, side)
        T3Initials(mark, size, ground, Modifier.offset(y = 3.dp))
    }
}

@Composable
private fun T3ProviderGlyph(mark: T3Mark, side: Dp) {
    val name = t3ProviderMark(mark.driver)
        ?: return NessieIcon(NessieIconName.AiModels, side, T3Ink.Muted.color)
    // Codex, Cursor and the like are drawn in ink; Claude and Gemini keep their colour.
    val coloured = name in setOf(
        NessieMarkName.Claude, NessieMarkName.Gemini, NessieMarkName.Kiro, NessieMarkName.Muse)
    NessieBrandMark(name, side, tint = if (coloured) Color.Unspecified else T3Ink.Foreground.color)
}

@Composable
private fun T3Initials(mark: T3Mark, size: Dp, ground: T3Ink, modifier: Modifier) {
    if (mark.initials.isEmpty()) return
    val small = size < 18.dp
    val accent = mark.color.takeIf(String::isNotEmpty)?.let(NessieColor::css)
    val ink = accent?.let { if (it.luminance() > 0.45f) Color(0xff171717) else Color.White } ?: T3Ink.BadgeInk.color
    val least = if (small) 12.dp else 13.dp
    Box(modifier.offset(x = if (size < 18.dp) (-2).dp else (-4).dp)
        .background(ground.color, RoundedCornerShape(5.5.dp)).padding(1.5.dp)) {
        Box(Modifier.background(accent ?: T3Ink.Badge.color, RoundedCornerShape(4.dp))
            .defaultMinSize(least, least).padding(horizontal = 3.dp), contentAlignment = Alignment.Center) {
            val letters = with(LocalDensity.current) { (if (small) 9.dp else 10.dp).toSp() }
            BasicText(mark.initials, maxLines = 1, softWrap = false,
                style = t3Style(letters, letters * 1.2f, FontWeight.Bold).copy(color = ink, letterSpacing = 0.3.sp))
        }
    }
}

private val rowIcons = mapOf(
    "agent" to NessieIconName.Bot, "warning" to NessieIconName.CircleAlert, "browser" to NessieIconName.Globe,
    "check" to NessieIconName.Check, "command" to NessieIconName.Terminal, "computer" to NessieIconName.Computer,
    "code" to NessieIconName.Code, "edit" to NessieIconName.Pencil, "eye" to NessieIconName.Eye,
    "globe" to NessieIconName.Globe, "search" to NessieIconName.Search, "stop" to NessieIconName.Stop,
    "hammer" to NessieIconName.Hammer, "lock" to NessieIconName.Lock, "message" to NessieIconName.Message,
    "close" to NessieIconName.Close, "wrench" to NessieIconName.Wrench, "zap" to NessieIconName.Zap,
    "brain" to NessieIconName.Brain, "device" to NessieIconName.MobilePush, "pull" to NessieIconName.Merge,
    "image" to NessieIconName.Image,
)

/** The symbol T3 puts before a tool call, by the name its rules give it. */
@Composable
internal fun T3RowSymbol(icon: String, ink: T3Ink = T3Ink.Muted) {
    Box(Modifier.width(t3Scaled(24.dp)).clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
        if (icon == "t3") NessieBrandMark(NessieMarkName.T3code, t3Scaled(14.dp), tint = ink.color)
        else T3Icon(rowIcons[icon] ?: NessieIconName.Wrench, 16.dp, ink)
    }
}

/** A chevron that turns when its row opens. A row that opens to the side points right while closed. */
@Composable
internal fun T3Chevron(open: Boolean, size: Dp = 11.dp, sideways: Boolean = false) {
    val turn by animateFloatAsState(if (!open) 0f else if (sideways) 90f else 180f, tween(180), label = "chevron")
    Box(Modifier.rotate(turn).clearAndSetSemantics { }) {
        // Material's chevron fills less of its square than Apple's.
        T3Icon(if (sideways) NessieIconName.ChevronRight else NessieIconName.ChevronDown, size * 1.45f)
    }
}

/** The light that passes over the words of something still running. */
@Composable
internal fun Modifier.t3Shimmer(live: Boolean): Modifier {
    if (!live) return this
    val phase by rememberInfiniteTransition(label = "shimmer").animateFloat(
        -0.4f, 1.4f, infiniteRepeatable(tween(1_600, easing = LinearEasing), RepeatMode.Restart), label = "shimmer")
    return graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
        drawContent()
        val dim = Color.Black.copy(alpha = 0.55f)
        drawRect(Brush.horizontalGradient(listOf(dim, Color.Black, dim), startX = (phase - 0.3f) * size.width,
            endX = (phase + 0.3f) * size.width), blendMode = BlendMode.DstIn)
    }
}
