package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import works.nessie.ui.*

// The few blocks every agent screen and sheet is made of, each keeping the page's own margin.

/** Something the reader should know, with what they may do about it. */
@Composable
internal fun AdminAgentNote(
    words: String,
    title: String? = null,
    tone: NessieTone = NessieTone.Info,
    onDismiss: (() -> Unit)? = null,
    content: (@Composable ColumnScope.() -> Unit)? = null,
) {
    NessiePageMargin { NessieNotice(words, title = title, tone = tone, onDismiss = onDismiss, content = content) }
}

/** An action across the whole width. */
@Composable
internal fun AdminAgentButton(
    title: String,
    icon: NessieIconName? = null,
    variant: NessieButtonVariant = NessieButtonVariant.Secondary,
    destructive: Boolean = false,
    busy: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    NessiePageMargin {
        NessieButton(
            title, onClick, icon = icon, variant = variant, destructive = destructive, fullWidth = true,
            isLoading = busy, enabled = enabled && !busy,
        )
    }
}

/** A labelled control. */
@Composable
internal fun AdminAgentField(
    label: String,
    required: Boolean = false,
    help: String? = null,
    error: String? = null,
    content: @Composable () -> Unit,
) {
    NessiePageMargin {
        NessieFormField(label, isRequired = required, help = help, error = error) { content() }
    }
}

/** A sentence or two of explanation. */
@Composable
internal fun AdminAgentLine(
    words: String,
    role: NessieTextRole = NessieTextRole.Label,
    color: NessieColorRole = NessieColorRole.InkMuted,
) {
    NessiePageMargin { NessieText(words, Modifier.fillMaxWidth(), role = role, color = color) }
}

/** Formatted text an agent or a person wrote, with its links opened inside the app. */
@Composable
internal fun AdminAgentMarkdown(session: AdminSession, words: String) {
    NessiePageMargin { TranscriptText(session.page, words) }
}

/** The parts of a sheet or a section one below the other, with the page's own gaps. */
@Composable
internal fun AdminAgentStack(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(NessieSpace.s16), content = content)
}
