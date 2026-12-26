package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalConfiguration

private const val WIDE_DP = 700

/** A tablet: what stacks on a phone sits side by side and uses the whole width. */
@Composable
internal fun wideScreen(): Boolean = LocalConfiguration.current.screenWidthDp >= WIDE_DP
