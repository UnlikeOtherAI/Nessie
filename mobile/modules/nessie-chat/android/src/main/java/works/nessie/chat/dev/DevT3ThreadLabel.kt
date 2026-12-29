package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject
import works.nessie.ui.*

/** The Work list uses T3's two lines: status or time beside the title, machine and PRs below. */
@Composable
internal fun DevT3ThreadLabel(
    title: String, project: String, glyph: String, projectColor: String?, computer: String, provider: String, time: String,
    status: String, phase: String, pulls: String, pinned: String, emphasized: Boolean,
) {
    Row(Modifier.fillMaxWidth().padding(vertical = NessieSpace.s8),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        if (glyph.isEmpty()) {
            NessieAvatar(project, icon = NessieIconName.Folder.takeIf { project.isEmpty() },
                size = NessieAvatarSize.Sm, shape = NessieAvatarShape.Tile)
        } else {
            val palette = NessieTheme.palette
            val ink = projectColor?.let { devT3ProjectInk(it, project, palette.isDark) }
            val background = ink?.copy(alpha = NessieOpacity.tint) ?: palette.surfaceRaised
            Box(Modifier.size(NessieSize.avatarSm)
                .background(background, RoundedCornerShape(NessieRadius.sm))
                .semantics { contentDescription = project }, contentAlignment = Alignment.Center) {
                NessieText(glyph, role = NessieTextRole.CaptionStrong, tint = ink ?: palette.ink, maxLines = 1)
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
                NessieText(title, Modifier.weight(1f),
                    role = if (emphasized) NessieTextRole.BodyStrong else NessieTextRole.Body, maxLines = 2)
                if (pinned.isNotBlank()) NessieIcon(NessieIconName.Pin, size = NessieIconSize.Sm,
                    color = NessieColorRole.Link, label = pinned)
                if (status.isNotBlank()) NessiePill(status, tone = devStatusTone(phase) ?: NessieTone.Neutral)
                else if (time.isNotBlank()) NessieText(time, role = NessieTextRole.Caption,
                    color = NessieColorRole.InkMuted, maxLines = 2, tabularNumbers = true)
            }
            Row(verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
                NessieIcon(NessieIconName.Computer, size = NessieIconSize.Sm, color = NessieColorRole.InkMuted)
                NessieText(computer, Modifier.weight(1f), role = NessieTextRole.Caption,
                    color = NessieColorRole.InkMuted, maxLines = 1)
                if (pulls.isNotBlank()) {
                    NessieIcon(NessieIconName.Merge, size = NessieIconSize.Sm, color = NessieColorRole.InkMuted)
                    NessieText(pulls, role = NessieTextRole.CaptionStrong, color = NessieColorRole.InkMuted)
                }
                t3ProviderMark(provider)?.let { NessieBrandMark(it, size = NessieIconSize.Sm, label = provider) }
            }
        }
    }
}
