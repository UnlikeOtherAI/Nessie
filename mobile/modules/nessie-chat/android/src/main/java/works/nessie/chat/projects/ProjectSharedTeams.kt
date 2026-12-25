package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import org.json.JSONObject
import works.nessie.ui.*

/** `With`: the teams a project's boards are shared with. `From`: the team a received board belongs to. */
internal enum class SharedTeamDirection { With, From }

private const val SHOWN_TEAMS = 3

/**
 * The small pictures of the other teams. Nothing is drawn for a project shared with nobody. The wire
 * names no team, so they are spoken as "another team".
 */
@Composable
internal fun ProjectSharedTeamAvatars(
    session: PageSession,
    teams: List<JSONObject>,
    direction: SharedTeamDirection = SharedTeamDirection.With,
) {
    if (teams.isEmpty()) return
    val label = session.proj(
        if (direction == SharedTeamDirection.With) "sharedTeams.with" else "sharedTeams.from",
        "teams" to session.projCount("sharedTeams.others", teams.size),
    )
    Row(
        Modifier.clearAndSetSemantics { contentDescription = label },
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        teams.take(SHOWN_TEAMS).forEach { team ->
            NessieAvatar(
                "",
                image = menuPicture(team.text("avatarImageUrl"), account = true),
                icon = NessieIconName.Team,
                size = NessieAvatarSize.Xs,
                shape = NessieAvatarShape.Tile,
            )
        }
        val hidden = teams.size - SHOWN_TEAMS
        if (hidden > 0) NessieText("+$hidden", role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle)
    }
}

/**
 * A project's or a received board's row: the library's row, with the other teams' pictures before its
 * accessory when it is shared.
 */
@Composable
internal fun ProjectSharedRow(
    session: PageSession,
    title: String,
    leading: NessieRowLeading,
    accessory: NessieRowAccessory,
    teams: List<JSONObject>,
    subtitle: String? = null,
    direction: SharedTeamDirection = SharedTeamDirection.With,
    onClick: () -> Unit,
) {
    if (teams.isEmpty()) {
        NessieListRow(title, subtitle = subtitle, leading = leading, accessory = accessory, onClick = onClick)
        return
    }
    val palette = LocalNessiePalette.current
    NessiePressable(onClick) {
        NessieRowLayout(
            leading = {
                when (leading) {
                    is NessieRowLeading.Icon -> NessieIcon(
                        leading.name,
                        size = NessieIconSize.Lg,
                        tint = if (leading.tone == NessieTone.Neutral) palette.inkSubtle
                        else palette.toneFill(leading.tone),
                    )
                    is NessieRowLeading.Avatar -> NessieAvatar(
                        leading.name, image = leading.image, icon = leading.icon, shape = leading.shape,
                    )
                    is NessieRowLeading.Dot -> NessieDot(tone = leading.tone)
                    is NessieRowLeading.Mark -> NessieBrandMark(leading.name, size = NessieIconSize.Lg)
                    is NessieRowLeading.Stage -> NessieStageMark(leading.stage, size = NessieIconSize.Lg)
                }
            },
            trailing = {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ProjectSharedTeamAvatars(session, teams, direction)
                    when (accessory) {
                        NessieRowAccessory.Chevron -> NessieIcon(
                            NessieIconName.ChevronRight,
                            size = NessieIconSize.Sm,
                            color = NessieColorRole.InkSubtle,
                        )
                        is NessieRowAccessory.Pill -> NessiePill(accessory.text, tone = accessory.tone)
                        is NessieRowAccessory.Badge -> NessieBadge(accessory.count)
                        else -> Unit
                    }
                }
            },
        ) {
            NessieText(title, maxLines = 2)
            if (!subtitle.isNullOrEmpty()) {
                NessieText(subtitle, role = NessieTextRole.Label, color = NessieColorRole.InkMuted, maxLines = 2)
            }
        }
    }
}
