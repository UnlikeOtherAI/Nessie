package works.nessie.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtLeast

private val pillShape = RoundedCornerShape(NessieRadius.full)

/** A status in a word. The tone carries the meaning; a screen never picks the colour itself. */
@Composable
fun NessiePill(
    text: String,
    modifier: Modifier = Modifier,
    tone: NessieTone = NessieTone.Neutral,
    icon: NessieIconName? = null,
    outlined: Boolean = false,
    stage: NessieStage? = null,
) {
    val palette = LocalNessiePalette.current
    val own = stage?.color?.let(NessieColor::css)
    val tint = own ?: palette.toneText(stage?.tone ?: tone)
    val surface = if (outlined) {
        Modifier.border(NessieSize.borderWidth, palette.border, pillShape)
    } else {
        val soft = own?.copy(alpha = NessieOpacity.tint) ?: palette.toneSoft(stage?.tone ?: tone)
        Modifier.background(soft, pillShape)
    }
    Row(
        modifier.nessieMargin().then(surface).padding(horizontal = NessieSpace.s8, vertical = NessieSpace.s2),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) NessieIcon(icon, size = NessieIconSize.Sm, tint = tint)
        if (stage != null) NessieStageMark(stage, size = NessieIconSize.Sm)
        NessieText(text, role = NessieTextRole.CaptionStrong, tint = tint)
    }
}

/** A count on a tab, a row or an icon: unread, waiting, new. Counts above `limit` read as “99+”. */
@Composable
fun NessieBadge(
    count: Int,
    modifier: Modifier = Modifier,
    tone: NessieTone = NessieTone.Accent,
    limit: Int = 99,
) {
    val palette = LocalNessiePalette.current
    val neutral = tone == NessieTone.Neutral
    Box(
        modifier
            .sizeIn(minWidth = NessieSize.badge, minHeight = NessieSize.badge)
            .background(if (neutral) palette.surfacePressed else palette.toneFill(tone), pillShape)
            .padding(horizontal = NessieSpace.s6),
        contentAlignment = Alignment.Center,
    ) {
        NessieText(
            if (count > limit) LocalNessieStrings.current.overflow(limit) else count.toString(),
            role = NessieTextRole.Micro,
            tint = if (neutral) palette.ink else palette.onAccent,
            maxLines = 1,
            tabularNumbers = true,
        )
    }
}

/** A small filled circle: unread, presence, a live state. Give it a label when it is the only sign. */
@Composable
fun NessieDot(
    modifier: Modifier = Modifier,
    tone: NessieTone = NessieTone.Accent,
    label: String? = null,
    person: NessiePersonTone? = null,
) {
    Box(
        modifier
            .size(NessieSize.dot)
            .background(person?.color ?: LocalNessiePalette.current.toneFill(tone), CircleShape)
            .clearAndSetSemantics { if (label != null) contentDescription = label },
    )
}

/**
 * A filter above a list (give `onClick`, `isSelected` and maybe a `count`), or a token in a field
 * (give `onRemove`, or nothing for a token that only shows).
 */
@Composable
fun NessieChip(
    title: String,
    modifier: Modifier = Modifier,
    icon: NessieIconName? = null,
    isSelected: Boolean = false,
    count: Int? = null,
    onClick: (() -> Unit)? = null,
    onRemove: (() -> Unit)? = null,
) {
    val palette = LocalNessiePalette.current
    val tint = when {
        look.isOpen -> if (isSelected) palette.surface else palette.ink
        else -> if (isSelected) palette.link else palette.inkMuted
    }
    val ground = when {
        look.isOpen -> if (isSelected) palette.ink else Color.Transparent
        else -> if (isSelected) palette.accentSoft else palette.surfaceRaised
    }
    val outline = if (look.isOpen && !isSelected) {
        Modifier.border(NessieSize.borderWidth, palette.border, pillShape)
    } else {
        Modifier
    }
    val body: @Composable (Modifier) -> Unit = { bodyModifier ->
        Row(
            bodyModifier
                .heightIn(min = NessieSize.controlCompact)
                .background(ground, pillShape)
                .then(outline)
                .padding(horizontal = NessieSpace.s12),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (icon != null) NessieIcon(icon, size = NessieIconSize.Sm, tint = tint)
            NessieText(
                title,
                role = if (isSelected) NessieTextRole.LabelStrong else NessieTextRole.Label,
                tint = tint,
                maxLines = 1,
            )
            if (count != null) {
                NessieText(
                    count.toString(),
                    role = NessieTextRole.Label,
                    color = NessieColorRole.InkSubtle,
                    tabularNumbers = true,
                )
            }
            if (onRemove != null) {
                NessiePressable(onRemove, feedback = NessieFeedback.Fade, label = LocalNessieStrings.current.remove) {
                    NessieIcon(NessieIconName.Close, size = NessieIconSize.Sm, tint = tint)
                }
            }
        }
    }
    if (onClick == null) {
        body(modifier)
    } else {
        NessiePressable(
            onClick,
            modifier.heightIn(min = NessieSize.touchTarget),
            feedback = NessieFeedback.Fade,
            isSelected = isSelected,
        ) {
            body(Modifier)
        }
    }
}

/** A row of chips that scrolls sideways when it does not fit: filters above a list, tokens in a field. */
@Composable
fun NessieChipStrip(
    modifier: Modifier = Modifier,
    contentPadding: PaddingValues = PaddingValues(horizontal = look.margin),
    content: @Composable RowScope.() -> Unit,
) {
    Row(
        modifier.horizontalScroll(rememberScrollState()).padding(contentPadding),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

enum class NessieAvatarSize(val dp: Dp) {
    Xs(NessieSize.avatarXs),
    Sm(NessieSize.avatarSm),
    Md(NessieSize.avatarMd),
    Lg(NessieSize.avatarLg),
    Xl(NessieSize.avatarXl),
    Xxl(NessieSize.avatarXxl),
}

enum class NessieAvatarShape { Circle, Tile }

enum class NessiePresence(internal val tone: NessieTone) {
    Online(NessieTone.Success),
    Away(NessieTone.Warning),
    Unavailable(NessieTone.Danger),
    Offline(NessieTone.Neutral),
}

private val avatarTones = listOf(
    NessieTone.Accent, NessieTone.Info, NessieTone.Success, NessieTone.Warning, NessieTone.Danger,
)
private val wordBreak = Regex("[^\\p{L}\\p{N}]+")

/** The initials an avatar falls back to: the first letter of the first `count` words. */
fun nessieAvatarInitials(name: String, count: Int = 2): String =
    name.split(wordBreak).filter { it.isNotEmpty() }.take(count)
        .joinToString("") { word -> word.substring(0, word.offsetByCodePoints(0, 1)) }
        .uppercase()

/** The tint an avatar falls back to, so the same name always gets the same colour on every platform. */
fun nessieAvatarTone(name: String): NessieTone {
    var sum = 0
    var at = 0
    while (at < name.length) {
        val point = name.codePointAt(at)
        sum = (sum + point) % AVATAR_TONE_MODULUS
        at += Character.charCount(point)
    }
    return avatarTones[sum % avatarTones.size]
}

private const val AVATAR_TONE_MODULUS = 9973
private const val AVATAR_TILE_CORNER = 0.25f
private const val AVATAR_PRESENCE = 0.28f
private const val AVATAR_INITIALS = 0.4f
private const val AVATAR_INITIALS_LINE = 0.5f
private const val AVATAR_OVERLAP = 0.2f
private const val AVATAR_INSET = 0.06f
private const val AVATAR_WASH = 0.13f
private const val AVATAR_WASH_DARK = 0.21f

/**
 * The picture of a person, an agent, a team or a project. With no picture it shows initials or an
 * icon on a tint chosen from the name. The host loads the picture; the name is always spoken.
 */
@Composable
fun NessieAvatar(
    name: String,
    modifier: Modifier = Modifier,
    image: Painter? = null,
    icon: NessieIconName? = null,
    size: NessieAvatarSize = NessieAvatarSize.Md,
    shape: NessieAvatarShape = NessieAvatarShape.Circle,
    presence: NessiePresence? = null,
    mark: NessieMarkName? = null,
) {
    val palette = LocalNessiePalette.current
    val side = size.dp
    val tone = nessieAvatarTone(name)
    // The colour the person has in this product, where it gives its people one. In the open look an
    // icon stands on the plain surface, so only people have colours.
    val own = if (icon == null) look.people[name] else null
    val plain = look.isOpen && own == null
    val figure = look.isOpen && shape == NessieAvatarShape.Tile
    val tint = own ?: if (plain) palette.ink else palette.toneText(tone)
    val ground = own?.copy(alpha = if (palette.isDark) AVATAR_WASH_DARK else AVATAR_WASH)
        ?: if (plain) palette.surfaceRaised else palette.toneSoft(tone)
    val outline = if (shape == NessieAvatarShape.Tile) RoundedCornerShape(side * AVATAR_TILE_CORNER) else CircleShape
    Box(
        modifier.nessieMargin().size(side).clearAndSetSemantics {
            contentDescription = name
            role = Role.Image
        },
    ) {
        Box(
            Modifier.size(side).clip(outline).background(ground),
            contentAlignment = Alignment.Center,
        ) {
            if (image != null) {
                // A cut-out figure stands whole on a plain tile.
                val inset = side * if (figure) AVATAR_INSET else 0f
                val fit = if (figure) ContentScale.Fit else ContentScale.Crop
                Image(image, null, Modifier.size(side).padding(inset), contentScale = fit)
            } else if (icon != null) {
                val iconSize = when {
                    side >= NessieSize.avatarXl -> NessieIconSize.Xl
                    side >= NessieSize.avatarMd -> NessieIconSize.Md
                    else -> NessieIconSize.Sm
                }
                NessieIcon(icon, size = iconSize, tint = tint)
            } else {
                // Initials are part of the picture: they keep their size when the reader's text grows.
                val style = with(LocalDensity.current) {
                    TextStyle(
                        color = tint,
                        fontSize = (side * AVATAR_INITIALS).toSp(),
                        lineHeight = (side * AVATAR_INITIALS_LINE).toSp(),
                        fontWeight = FontWeight.W600,
                    )
                }
                BasicText(nessieAvatarInitials(name, if (look.isOpen) 1 else 2), style = style, maxLines = 1)
            }
        }
        if (presence != null) {
            val dot = (side * AVATAR_PRESENCE).coerceAtLeast(NessieSize.dot)
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .offset(NessieSpace.s2, NessieSpace.s2)
                    .size(dot)
                    .background(palette.surface, CircleShape)
                    .padding(NessieSpace.s2)
                    .background(palette.toneFill(presence.tone), CircleShape),
            )
        } else if (mark != null) {
            NessieBrandMark(
                mark,
                Modifier
                    .align(Alignment.BottomEnd)
                    .offset(NessieSpace.s4, NessieSpace.s4)
                    .background(palette.surface, CircleShape)
                    .padding(NessieSpace.s2),
                size = NessieIconSize.Sm,
            )
        }
    }
}

/** Several people in the space of one: who is here, who is assigned. Shows the first few and counts the rest. */
@Composable
fun NessieAvatarStack(
    names: List<String>,
    modifier: Modifier = Modifier,
    size: NessieAvatarSize = NessieAvatarSize.Sm,
    limit: Int = 3,
) {
    val palette = LocalNessiePalette.current
    val shown = names.take(limit)
    val rest = names.size - shown.size
    val ring = Modifier.background(palette.surface, CircleShape).padding(NessieSpace.s2)
    Row(
        modifier.clearAndSetSemantics { contentDescription = names.joinToString(", ") },
        horizontalArrangement = Arrangement.spacedBy(-(size.dp * AVATAR_OVERLAP)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (name in shown) {
            Box(ring) { NessieAvatar(name, size = size) }
        }
        if (rest > 0) {
            Box(
                ring
                    .sizeIn(minWidth = size.dp, minHeight = size.dp)
                    .background(palette.surfaceSunken, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                NessieText("+$rest", role = NessieTextRole.Micro, color = NessieColorRole.InkMuted)
            }
        }
    }
}
