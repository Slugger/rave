package se.sensnology.rave.core

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.util.Base64

/**
 * The `RaveNative` bridge (shared contract with the web app): JSON strings over
 * `addWebMessageListener`, only from the configured origin's main frame.
 */
sealed class PageMessage {
    data object Ready : PageMessage()
    data object PushEnable : PageMessage()
    data object PushDisable : PageMessage()
    data class PushRegistered(val ok: Boolean, val error: String?) : PageMessage()
    data class CanGoBack(val value: Boolean) : PageMessage()
    data class BackResult(val handled: Boolean) : PageMessage()

    /** The page's unread count changed (for the icon badge). */
    data class Unread(val count: Int) : PageMessage()

    /**
     * Print a message: [html] is the page's sandboxed print document (strict CSP, no script),
     * [title] the subject (see [PrintJobs.jobName]).
     */
    data class Print(val title: String, val html: String) : PageMessage()

    /** Sign in to a chat network in the app for a bridge's cookies step (see [BridgeLogin]). */
    data class BridgeLoginStart(val request: BridgeLogin.Request) : PageMessage()

    /**
     * App-internal, not part of the page contract: a chunk of a `blob:` download, sent by the
     * reader script the app itself injects (see BlobDownloads).
     */
    data class DownloadChunk(
        val id: String,
        val seq: Int,
        val data: String,
        val last: Boolean,
        val error: String?,
        val name: String?,
        val mime: String?,
    ) : PageMessage()
}

object BridgeProtocol {
    const val OBJECT_NAME = "RaveNative"

    /** Largest message taken (characters): a `print` document of up to 5 MB plus JSON escaping. */
    const val MAX_MESSAGE_CHARS = 6 * 1024 * 1024

    /** A page message, or null for anything malformed or unknown. */
    fun parse(json: String?): PageMessage? {
        if (json == null || json.length > MAX_MESSAGE_CHARS) return null
        val o = try {
            JSONObject(json)
        } catch (_: JSONException) {
            return null
        }
        return when (o.optString("type")) {
            "ready" -> PageMessage.Ready
            "push-enable" -> PageMessage.PushEnable
            "push-disable" -> PageMessage.PushDisable
            "push-registered" -> {
                val ok = o.opt("ok") as? Boolean ?: return null
                PageMessage.PushRegistered(ok, o.optStringOrNull("error"))
            }
            "can-go-back" -> PageMessage.CanGoBack(o.opt("value") as? Boolean ?: return null)
            "back-result" -> PageMessage.BackResult(o.opt("handled") as? Boolean ?: return null)
            "unread" -> PageMessage.Unread(UnreadBadge.sane(o.opt("count")) ?: return null)
            "print" -> PageMessage.Print(
                title = o.optStringOrNull("title")?.take(1000) ?: "",
                html = o.optStringOrNull("html")?.takeIf { it.isNotBlank() } ?: return null,
            )
            "bridge-login" -> PageMessage.BridgeLoginStart(BridgeLogin.parse(o) ?: return null)
            "download-chunk" -> PageMessage.DownloadChunk(
                id = o.optStringOrNull("id") ?: return null,
                seq = o.optInt("seq", -1).takeIf { it >= 0 } ?: return null,
                data = o.optString("data", ""),
                last = o.optBoolean("last", false),
                error = o.optStringOrNull("error"),
                name = o.optStringOrNull("name"),
                mime = o.optStringOrNull("mime"),
            )
            else -> null
        }
    }

    private fun JSONObject.optStringOrNull(key: String): String? =
        if (has(key) && !isNull(key)) (opt(key) as? String) else null

    fun compose(req: ComposeRequest): String = JSONObject()
        .put("type", "compose")
        .put("to", JSONArray(req.to))
        .put("cc", JSONArray(req.cc))
        .put("bcc", JSONArray(req.bcc))
        .put("subject", req.subject ?: "")
        .put("body", req.body ?: "")
        .put(
            "attachments",
            JSONArray().apply {
                req.attachments.forEach { a ->
                    put(
                        JSONObject().put("name", a.name).put("type", a.type)
                            .put("data", Base64.getEncoder().encodeToString(a.data)),
                    )
                }
            },
        )
        .apply { if (req.share) put("share", true) }
        .toString()

    fun pushRegistration(deviceId: String, pushRef: String, p256dh: String, auth: String, name: String): String =
        JSONObject()
            .put("type", "push-registration")
            .put("device_id", deviceId)
            .put("push_ref", pushRef)
            .put("p256dh", p256dh)
            .put("auth", auth)
            .put("name", name)
            .toString()

    fun open(hash: String): String = JSONObject().put("type", "open").put("hash", hash).toString()

    fun back(): String = JSONObject().put("type", "back").toString()

    fun resume(): String = JSONObject().put("type", "resume").toString()

    /** What this app can do, sent after each `ready` (older apps send nothing). */
    fun capabilities(bridgeLogin: Boolean): String =
        JSONObject().put("type", "capabilities").put("bridge_login", bridgeLogin).toString()

    /** Statuses of `bridge-login-result`. */
    enum class LoginStatus(val wire: String) { OK("ok"), CANCELLED("cancelled"), BUSY("busy"), UNSUPPORTED("unsupported"), ERROR("error") }

    /** The answer to `bridge-login`: the fields found (by field id) when [status] is OK. */
    fun bridgeLoginResult(id: String, status: LoginStatus, fields: Map<String, String> = emptyMap()): String =
        JSONObject()
            .put("type", "bridge-login-result")
            .put("id", id)
            .put("status", status.wire)
            .apply { if (status == LoginStatus.OK) put("fields", JSONObject(fields as Map<*, *>)) }
            .toString()

    /** A view hash from a notification or intent: `#/...`, no whitespace or control characters. */
    fun isSafeHash(hash: String?): Boolean =
        hash != null && hash.length in 2..2048 && hash.startsWith("#/") && hash.none { it.isWhitespace() || it.isISOControl() }
}

/**
 * App-to-page messages wait here until the page has said `ready`; a new document (navigation,
 * reload) must say it again. Only touched on the main thread.
 */
class OutboundQueue(private val maxQueued: Int = 20) {
    private val pending = ArrayDeque<String>()
    private var sender: ((String) -> Unit)? = null

    val isReady: Boolean get() = sender != null
    val queued: List<String> get() = pending.toList()

    /** Sends now if the page is ready, else keeps it (dropping the oldest beyond [maxQueued]). */
    fun send(message: String) {
        val s = sender
        if (s != null) {
            s(message)
        } else {
            pending.addLast(message)
            while (pending.size > maxQueued) pending.removeFirst()
        }
    }

    /** The page said `ready`: flush in order through its reply proxy. */
    fun onReady(send: (String) -> Unit) {
        sender = send
        while (pending.isNotEmpty() && sender === send) send(pending.removeFirst())
    }

    /** The document went away (navigation, crash): queue until the next `ready`. */
    fun onPageGone() {
        sender = null
    }

    fun clear() {
        pending.clear()
        sender = null
    }
}

/**
 * Whether the page should hear `resume` when the activity comes back: only after it was paused
 * for at least [afterMs] (the page may have missed mail events meanwhile, and visibilitychange is
 * not reliable in every WebView). Times are SystemClock.elapsedRealtime (counts deep sleep).
 */
class ResumeSignal(private val afterMs: Long = 30_000) {
    private var pausedAt: Long? = null

    fun onPause(now: Long) {
        pausedAt = now
    }

    fun onResume(now: Long): Boolean {
        val at = pausedAt ?: return false
        pausedAt = null
        return now - at >= afterMs
    }
}
