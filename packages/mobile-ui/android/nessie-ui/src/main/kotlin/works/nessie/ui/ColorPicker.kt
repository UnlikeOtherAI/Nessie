package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import java.util.Locale
import kotlin.math.roundToInt

/** A colour offered by name. The name is what a screen reader says for it. */
data class NessieSwatch(val value: String, val name: String)

/** A pair worth checking: what the chosen colour is read against, and what that pair is. */
data class NessieContrastCheck(val label: String, val against: String)

private const val READABLE_CONTRAST = 4.5
private const val HUE_LIMIT = 360f

/**
 * One colour: swatches to tap, hue, saturation and lightness to drag, and a hex field for the value a brand
 * guide gives. `onChange` only ever gets a lower-case `#rrggbb`; what is typed counts when it is submitted or
 * the field is left, and anything that is not a colour says so.
 */
@Composable
fun NessieColorPicker(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    swatches: List<NessieSwatch> = emptyList(),
    checks: List<NessieContrastCheck> = emptyList(),
    enabled: Boolean = true,
) {
    val strings = LocalNessieStrings.current
    val current = NessieColorMath.normalise(value) ?: "#000000"
    var draft by remember { mutableStateOf(current) }
    var sliders by remember { mutableStateOf(NessieColorMath.hsl(current)) }
    var refused by remember { mutableStateOf(false) }
    var typing by remember { mutableStateOf(false) }
    // The field and the sliders follow the colour, except where they already describe it: a grey keeps its hue.
    LaunchedEffect(current) {
        draft = current
        refused = false
        if (NessieColorMath.hex(sliders) != current) sliders = NessieColorMath.hsl(current)
    }
    val commit = {
        if (draft != current) {
            val typed = NessieColorMath.normalise(draft)
            refused = typed == null
            if (typed != null) {
                draft = typed
                onChange(typed)
            }
        }
    }
    val release = { onChange(NessieColorMath.hex(sliders)) }
    Column(
        modifier.fillMaxWidth().alpha(if (enabled) 1f else NessieOpacity.disabled),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s12),
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ColourDisc(NessieColorMath.hex(sliders), NessieSize.controlRegular)
            NessieTextField(
                draft,
                { draft = it },
                "#rrggbb",
                Modifier
                    .semantics { contentDescription = "$label, ${strings.hexColour}" }
                    .onFocusChanged {
                        if (typing && !it.isFocused) commit()
                        typing = it.isFocused
                    },
                hasError = refused,
                enabled = enabled,
                maxLength = 7,
                keyboardOptions = KeyboardOptions(
                    autoCorrectEnabled = false,
                    keyboardType = KeyboardType.Ascii,
                    imeAction = ImeAction.Done,
                ),
                onSubmit = commit,
            )
        }
        if (refused) {
            NessieText(strings.invalidColour, role = NessieTextRole.Footnote, color = NessieColorRole.DangerText)
        }
        if (swatches.isNotEmpty()) SwatchGrid(swatches, current, enabled, onChange)
        ChannelSlider(label, strings.hue, sliders.hue, HUE_LIMIT, enabled, release) {
            sliders = sliders.copy(hue = it)
        }
        ChannelSlider(label, strings.saturation, sliders.saturation, 1f, enabled, release) {
            sliders = sliders.copy(saturation = it)
        }
        ChannelSlider(label, strings.lightness, sliders.lightness, 1f, enabled, release) {
            sliders = sliders.copy(lightness = it)
        }
        checks.forEach { ContrastRow(it, current) }
    }
}

@Composable
private fun ColourDisc(colour: String, side: Dp, modifier: Modifier = Modifier) {
    val palette = LocalNessiePalette.current
    Box(
        modifier
            .size(side)
            .background(NessieColor.css(colour) ?: palette.surfaceSunken, CircleShape)
            .border(NessieSize.borderWidth, palette.border, CircleShape),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SwatchGrid(swatches: List<NessieSwatch>, current: String, enabled: Boolean, onChange: (String) -> Unit) {
    val palette = LocalNessiePalette.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        swatches.forEach { swatch ->
            val chosen = NessieColorMath.normalise(swatch.value) == current
            NessiePressable(
                { NessieColorMath.normalise(swatch.value)?.let(onChange) },
                Modifier.size(NessieSize.touchTarget),
                feedback = NessieFeedback.Fade,
                enabled = enabled,
                label = swatch.name,
                isSelected = chosen,
                contentAlignment = Alignment.Center,
            ) {
                if (chosen) {
                    Box(
                        Modifier
                            .size(NessieSize.controlCompact + NessieSpace.s8)
                            .border(NessieSpace.s2, palette.ink, CircleShape),
                    )
                }
                ColourDisc(swatch.value, NessieSize.controlCompact)
            }
        }
    }
}

@Composable
private fun ChannelSlider(
    label: String,
    channel: String,
    value: Float,
    limit: Float,
    enabled: Boolean,
    onFinished: () -> Unit,
    onValueChange: (Float) -> Unit,
) {
    val palette = LocalNessiePalette.current
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s2)) {
        NessieText(
            channel,
            Modifier.clearAndSetSemantics { },
            role = NessieTextRole.Footnote,
            color = NessieColorRole.InkMuted,
        )
        val said = (value * if (limit > 1f) 1f else 100f).roundToInt().toString()
        Slider(
            value = value,
            onValueChange = onValueChange,
            modifier = Modifier.semantics {
                contentDescription = "$label, $channel"
                stateDescription = said
            },
            enabled = enabled,
            valueRange = 0f..limit,
            onValueChangeFinished = onFinished,
            colors = SliderDefaults.colors(
                thumbColor = palette.accent,
                activeTrackColor = palette.accent,
                inactiveTrackColor = palette.border,
            ),
        )
    }
}

/** The ratio of one pair, marked when it is under what small text needs (4.5 to 1). */
@Composable
private fun ContrastRow(check: NessieContrastCheck, current: String) {
    val ratio = NessieColorMath.contrast(current, check.against)
    val low = ratio < READABLE_CONTRAST
    Row(
        Modifier.semantics(mergeDescendants = true) { },
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NessieIcon(
            if (low) NessieIconName.Warning else NessieIconName.CheckCircle,
            size = NessieIconSize.Sm,
            color = if (low) NessieColorRole.WarningText else NessieColorRole.SuccessText,
        )
        NessieText(
            String.format(Locale.getDefault(), "%s · %.1f:1", check.label, ratio),
            role = NessieTextRole.Footnote,
            color = NessieColorRole.InkMuted,
        )
    }
}
