package works.nessie.ui.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import works.nessie.ui.NessieColorRole
import works.nessie.ui.NessieElevation
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieIconSize
import works.nessie.ui.NessiePill
import works.nessie.ui.NessiePressable
import works.nessie.ui.NessieRadius
import works.nessie.ui.NessieRichRun
import works.nessie.ui.NessieRichText
import works.nessie.ui.NessieScope
import works.nessie.ui.NessieScopeKind
import works.nessie.ui.NessieSize
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextRole
import works.nessie.ui.NessieTheme
import works.nessie.ui.NessieTone
import works.nessie.ui.nessieElevation
import works.nessie.ui.palette

private val spacing = listOf(
    "s2" to NessieSpace.s2,
    "s4" to NessieSpace.s4,
    "s6" to NessieSpace.s6,
    "s8" to NessieSpace.s8,
    "s12" to NessieSpace.s12,
    "s16" to NessieSpace.s16,
    "s20" to NessieSpace.s20,
    "s24" to NessieSpace.s24,
    "s32" to NessieSpace.s32,
    "s40" to NessieSpace.s40,
)

private val radii = listOf(
    "xs" to NessieRadius.xs,
    "sm" to NessieRadius.sm,
    "md" to NessieRadius.md,
    "lg" to NessieRadius.lg,
    "xl" to NessieRadius.xl,
    "xxl" to NessieRadius.xxl,
)

private const val SWATCH_COLUMNS = 3
private const val ICON_COLUMNS = 5

/** A few views on a scope's own surface, to show what `NessieScope` changes. */
@Composable
private fun ScopeSample(name: String) {
    val palette = NessieTheme.palette
    val shape = RoundedCornerShape(NessieRadius.md)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(palette.surface)
            .border(NessieSize.borderWidth, palette.border, shape)
            .padding(NessieSpace.s12),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NessieIcon(NessieIconName.Folder, size = NessieIconSize.Lg, color = NessieColorRole.InkMuted)
        NessieText(name, Modifier.weight(1f), role = NessieTextRole.BodyStrong)
        NessiePill("Active", tone = NessieTone.Accent)
    }
}

/** Every colour role of one scope's palette. */
@Composable
private fun Swatches(scope: NessieScopeKind) {
    val theme = NessieTheme.theme
    val palette = theme.palette(scope)
    val shape = RoundedCornerShape(NessieRadius.md)
    Grid(NessieColorRole.entries, SWATCH_COLUMNS, NessieSpace.s8) { role ->
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(NessieSize.controlCompact)
                    .clip(shape)
                    .background(palette[role])
                    .border(NessieSize.borderWidth, theme.content.border, shape),
            )
            NessieText(
                role.name.tokenName(),
                role = NessieTextRole.Micro,
                color = NessieColorRole.InkMuted,
                maxLines = 1,
            )
        }
    }
}

@Composable
internal fun FoundationsPage() {
    val palette = NessieTheme.palette
    Specimen("NessieTheme.palette · content", "The work surface. Read a role, never a hex value.") {
        Swatches(NessieScopeKind.Content)
    }
    Specimen("NessieTheme.palette · navigation", "Menus and section lists.") {
        Swatches(NessieScopeKind.Navigation)
    }
    Specimen("NessieTheme.palette · bar", "Top bars and tab bars.") {
        Swatches(NessieScopeKind.Bar)
    }
    Specimen("NessieText", "role and color. Sizes follow the reader’s text size.") {
        for (role in NessieTextRole.entries) {
            NessieText("${role.name.tokenName()} · The quick brown fox", role = role)
        }
    }
    Specimen("NessieRichText") { RichTextSample() }
    Specimen("NessieSpace", "Padding and gaps.") {
        for ((name, value) in spacing) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                NessieText(
                    name,
                    Modifier.width(NessieSize.avatarLg),
                    role = NessieTextRole.Mono,
                    color = NessieColorRole.InkMuted,
                )
                Box(Modifier.width(value).height(NessieSpace.s12).background(palette.accent))
            }
        }
    }
    Specimen("NessieRadius") {
        Flow {
            for ((name, value) in radii) {
                Box(
                    Modifier.size(NessieSize.fab).background(palette.surfaceRaised, RoundedCornerShape(value)),
                    contentAlignment = Alignment.Center,
                ) {
                    NessieText(name, role = NessieTextRole.Mono, color = NessieColorRole.InkMuted)
                }
            }
        }
    }
    Specimen("Modifier.nessieElevation", "Only things that float take a shadow.") {
        Row(
            Modifier.padding(vertical = NessieSpace.s12),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s24),
        ) {
            for (step in NessieElevation.entries) {
                val shape = RoundedCornerShape(NessieRadius.lg)
                Box(
                    Modifier
                        .size(width = NessieSize.avatarXxl, height = NessieSize.fab)
                        .nessieElevation(step, shape)
                        .background(palette.surface, shape),
                    contentAlignment = Alignment.Center,
                ) {
                    NessieText(step.name.tokenName(), role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
                }
            }
        }
    }
    Specimen("NessieScope", "The same views drawn with another scope’s palette.") {
        for (scope in NessieScopeKind.entries) {
            NessieScope(scope) { ScopeSample(scope.name.tokenName()) }
        }
    }
    Specimen("NessiePressable", "Press feedback for a tappable area that is not a NessieButton.") {
        NessiePressable(noop, Modifier.fillMaxWidth().heightIn(min = NessieSize.rowMinHeight)) {
            NessieText("Highlights like a row")
        }
        NessiePressable(noop, Modifier.heightIn(min = NessieSize.touchTarget), feedback = NessieFeedback.Fade) {
            NessieText("Fades like an icon or a link", color = NessieColorRole.Link)
        }
    }
    Specimen("NessieIcon", "${NessieIconName.entries.size} names, each with a symbol on both platforms.") {
        Grid(NessieIconName.entries, ICON_COLUMNS, NessieSpace.s12) { name ->
            Column(
                Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                NessieIcon(name, size = NessieIconSize.Lg)
                NessieText(
                    name.name.tokenName(),
                    role = NessieTextRole.Micro,
                    color = NessieColorRole.InkSubtle,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
internal fun RichTextSample() {
    val uriHandler = androidx.compose.ui.platform.LocalUriHandler.current
    NessieRichText(
        listOf(
            NessieRichRun("Open the "),
            NessieRichRun("example site", target = "https://example.com"),
            NessieRichRun(" and review the "),
            NessieRichRun("draft", bold = true),
            NessieRichRun(" before running "),
            NessieRichRun("preview", code = true),
            NessieRichRun("."),
        ),
        onLink = uriHandler::openUri,
    )
}
