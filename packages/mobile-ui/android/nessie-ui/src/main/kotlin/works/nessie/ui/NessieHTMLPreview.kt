package works.nessie.ui

import android.annotation.SuppressLint
import android.graphics.Color
import android.view.MotionEvent
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebSettings
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView

/** Displays an authored document inside a bounded, scrollable viewport. */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun NessieHTMLPreview(
    html: String,
    modifier: Modifier = Modifier,
    height: Dp = 320.dp,
    allowRemoteImages: Boolean = false,
    viewportWidth: Int? = null,
    onLink: ((String) -> Unit)? = null,
    onRendered: (() -> Unit)? = null,
    darkPaper: Boolean = false,
) {
    val link = rememberUpdatedState(onLink)
    val rendered = rememberUpdatedState(onRendered)
    key(html, allowRemoteImages, viewportWidth, darkPaper) {
        AndroidView(
            modifier = modifier.fillMaxWidth().height(height).clipToBounds(),
            factory = { context ->
                object : WebView(context) {
                    var ready = false
                    var reported = false

                    fun reportVisibleContent() {
                        if (ready && !reported && this.height > 0 && contentHeight > 0) {
                            reported = true
                            rendered.value?.invoke()
                        }
                    }

                    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
                        super.onSizeChanged(w, h, oldw, oldh)
                        reportVisibleContent()
                    }

                    override fun onTouchEvent(event: MotionEvent): Boolean {
                        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
                            parent?.requestDisallowInterceptTouchEvent(true)
                        }
                        return super.onTouchEvent(event)
                    }
                }.apply {
                    setBackgroundColor(if (darkPaper) Color.BLACK else Color.WHITE)
                    CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
                    settings.apply {
                        javaScriptEnabled = false
                        allowFileAccess = false
                        allowContentAccess = false
                        domStorageEnabled = false
                        cacheMode = WebSettings.LOAD_NO_CACHE
                        useWideViewPort = true
                        loadWithOverviewMode = viewportWidth != null
                        builtInZoomControls = viewportWidth != null
                        displayZoomControls = false
                        blockNetworkLoads = !allowRemoteImages
                    }
                    webViewClient = object : WebViewClient() {
                        private var failed = false

                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                            if (request.isForMainFrame && request.hasGesture() && !request.isRedirect) {
                                link.value?.invoke(request.url.toString())
                            }
                            return true
                        }

                        override fun onReceivedError(
                            view: WebView, request: WebResourceRequest, error: WebResourceError,
                        ) {
                            if (request.isForMainFrame) failed = true
                        }

                        override fun onPageFinished(view: WebView, url: String) {
                            view.postVisualStateCallback(0, object : WebView.VisualStateCallback() {
                                override fun onComplete(requestId: Long) {
                                    ready = !failed
                                    reportVisibleContent()
                                }
                            })
                        }
                    }
                    val document = nessiePreviewDocument(html, allowRemoteImages, viewportWidth, darkPaper)
                    loadDataWithBaseURL(null, document, "text/html", "utf-8", null)
                }
            },
            onRelease = { view ->
                view.stopLoading()
                view.destroy()
            },
        )
    }
}

private val authoredViewport = Regex("""<meta\s+name=["']viewport["'][^>]*>""", RegexOption.IGNORE_CASE)

internal fun nessiePreviewDocument(
    html: String, remoteImages: Boolean, viewportWidth: Int? = null, darkPaper: Boolean = false,
): String {
    val images = if (remoteImages) "data: https: http:" else "data:"
    val width = viewportWidth?.toString() ?: "device-width, initial-scale=1"
    val document = if (viewportWidth == null) html else authoredViewport.replace(html, "")
    // Invert the authored page as a unit so explicit foreground/background pairs
    // stay legible. Invert pictures again to preserve their original colours.
    val paper = if (!darkPaper) "" else "<style>html{background:white;color:black;color-scheme:light}" +
        "html,img,video{filter:invert(1) hue-rotate(180deg)}</style>"
    return "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"" +
        "default-src 'none'; img-src $images; style-src 'unsafe-inline'; font-src data:; " +
        "base-uri 'none'; form-action 'none'\">" +
        "<meta name=\"referrer\" content=\"no-referrer\">" +
        "<meta name=\"viewport\" content=\"width=$width\">" + paper + document
}
