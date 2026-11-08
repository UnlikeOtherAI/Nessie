package expo.modules.nessiekelpie

import android.os.Bundle
import androidx.activity.ComponentActivity

/** The view, toolbar, tabs and settings all come from the Kelpie SDK. */
class KelpieBrowserActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val browser = KelpieBrowserService.current?.attach(this)
        if (browser == null) { finish(); return }
        (browser.view().parent as? android.view.ViewGroup)?.removeView(browser.view())
        setContentView(browser.view())
    }

    override fun onResume() { super.onResume(); KelpieBrowserService.current?.presented() }

    override fun onDestroy() {
        if (!isChangingConfigurations) KelpieBrowserService.current?.close()
        super.onDestroy()
    }
}
