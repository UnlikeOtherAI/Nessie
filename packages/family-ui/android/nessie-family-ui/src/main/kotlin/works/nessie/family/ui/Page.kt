package works.nessie.family.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieRefresh
import works.nessie.ui.NessieToast
import works.nessie.ui.NessieToastHost

/**
 * The body of a family screen: the page, its gaps, its scrolling, under a `bar` where the screen was
 * opened from another. What stands on it keeps the page's margin with `NessiePageMargin`, as the
 * shared components do themselves. `isWide` gives a week or two columns the whole width; anything
 * else keeps one column that stays easy to read on a large screen.
 */
@Composable
fun FamPage(
    modifier: Modifier = Modifier, isWide: Boolean = false, spacing: Dp = FamSpace.section,
    onRefresh: (suspend () -> Unit)? = null, bar: (@Composable () -> Unit)? = null, toast: NessieToast? = null,
    onDismissToast: () -> Unit = {}, content: @Composable ColumnScope.() -> Unit,
) {
    val palette = LocalFamPalette.current
    // With no bar of its own the page keeps clear of the clock itself.
    val clock = if (bar == null) Modifier.windowInsetsPadding(WindowInsets.statusBars) else Modifier
    Column(modifier.fillMaxSize().background(palette.page).then(clock).imePadding()) {
        bar?.invoke()
        Box(Modifier.weight(1f).fillMaxWidth()) {
            NessieRefresh(onRefresh, Modifier.fillMaxSize()) {
                Column(
                    Modifier.fillMaxSize().verticalScroll(rememberScrollState())
                        .padding(top = FamSpace.inner, bottom = 32.dp),
                    horizontalAlignment = Alignment.Start,
                ) {
                    Column(
                        (if (isWide) Modifier else Modifier.widthIn(max = FamSize.content + 80.dp)).fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(spacing), content = content,
                    )
                    Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
                }
            }
            NessieToastHost(
                toast, onDismissToast,
                Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.navigationBars),
            )
        }
    }
}
