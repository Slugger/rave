package se.sensnology.rave

import android.app.Activity
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import se.sensnology.rave.core.Origin
import se.sensnology.rave.core.PrintJobs

/**
 * Prints a message the page sent (`print` over the bridge): the page's WebView has no
 * window.print(), so the sandboxed print document is rendered in a WebView of the app's own,
 * never shown, and handed to Android's print service (Android's documented pattern for printing
 * HTML). That WebView runs no JavaScript, opens no files and follows no links; it loads with the
 * Rave server as its base URL, so inline (/api/inline/…) and proxied images come with the
 * WebView's shared cookies, and the document's own CSP decides what else may load. Only on the
 * main thread.
 */
class EmailPrinter(private val activity: Activity) {
    /** WebViews being printed: kept until their job is done, else they are collected mid-job. */
    private val active = LinkedHashSet<WebView>()

    fun print(origin: Origin, title: String, html: String, onError: (Throwable) -> Unit) {
        val wv = WebView(activity)
        with(wv.settings) {
            javaScriptEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            domStorageEnabled = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            setGeolocationEnabled(false)
            mediaPlaybackRequiresUserGesture = true
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, false)
        active.add(wv)
        val jobName = PrintJobs.jobName(title)
        wv.webViewClient = object : WebViewClient() {
            private var started = false

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

            override fun onPageFinished(view: WebView, url: String?) {
                if (started || !active.contains(view)) return
                started = true
                try {
                    val manager = activity.getSystemService(PrintManager::class.java)
                        ?: throw IllegalStateException("no print service")
                    val adapter = Releasing(view.createPrintDocumentAdapter(jobName)) { release(view) }
                    manager.print(jobName, adapter, PrintAttributes.Builder().build())
                } catch (e: Exception) {
                    Log.w(TAG, "Could not print", e)
                    release(view)
                    onError(e)
                }
            }
        }
        wv.loadDataWithBaseURL(origin.url("/"), html, "text/html", "utf-8", null)
    }

    /** The activity is going away: drop what is left. */
    fun releaseAll() {
        active.toList().forEach { release(it) }
    }

    private fun release(wv: WebView) {
        if (!active.remove(wv)) return
        wv.stopLoading()
        wv.destroy()
    }

    /** The WebView's adapter, releasing the WebView once the print framework is done with it. */
    private class Releasing(
        private val inner: PrintDocumentAdapter,
        private val done: () -> Unit,
    ) : PrintDocumentAdapter() {
        override fun onStart() = inner.onStart()

        override fun onLayout(
            oldAttributes: PrintAttributes?,
            newAttributes: PrintAttributes,
            cancellationSignal: CancellationSignal?,
            callback: LayoutResultCallback,
            extras: Bundle?,
        ) = inner.onLayout(oldAttributes, newAttributes, cancellationSignal, callback, extras)

        override fun onWrite(
            pages: Array<out PageRange>,
            destination: ParcelFileDescriptor,
            cancellationSignal: CancellationSignal?,
            callback: WriteResultCallback,
        ) = inner.onWrite(pages, destination, cancellationSignal, callback)

        override fun onFinish() {
            try {
                inner.onFinish()
            } finally {
                done()
            }
        }
    }

    private companion object {
        const val TAG = "RavePrint"
    }
}
