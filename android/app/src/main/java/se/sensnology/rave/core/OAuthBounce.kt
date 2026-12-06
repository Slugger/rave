package se.sensnology.rave.core

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest

/** A sign-in the app opened in a Custom Tab: the OAuth `state` of that URL and when it started. */
data class PendingSignIn(val state: String, val startedAt: Long)

/**
 * The OAuth callback bounce. A provider returns to Rave in a Custom Tab, which lacks the WebView's
 * nonce cookie, so Rave redirects to `se.sensnology.rave:/oauth-callback?code&state&path`; the app
 * loads the real callback in the WebView, where the cookie is.
 *
 * Anyone can send the app that deep link, so it is taken only while a sign-in the app opened is
 * pending ([PendingSignIn]), only with that sign-in's `state`, and only once. The callback is
 * reloaded with `from_app=1`, so Rave completes it (or fails) instead of bouncing it again.
 */
object OAuthBounce {
    const val SCHEME = "se.sensnology.rave"
    const val PATH = "/oauth-callback"

    /** Added to the reloaded callback: Rave never bounces a callback that carries it. */
    const val FROM_APP = "from_app=1"

    /** How long a sign-in opened in the Custom Tab may take. */
    const val PENDING_TTL_MS = 30L * 60 * 1000

    /** Rave's OAuth callbacks. Nothing else is ever loaded from a bounce. */
    val CALLBACK_PATHS = setOf(
        "/api/calendar/google/callback",
        "/api/fetch-accounts/oauth/microsoft/callback",
    )

    /** Forwarded, in this order; every other parameter is dropped. */
    val FORWARDED = listOf("code", "state", "scope", "error")

    /** A bounce that parsed: its `state` and the callback URL on the origin to load. */
    data class Bounce(val state: String, val url: String)

    /**
     * The `state` of [url] when it is an OAuth sign-in that returns to one of Rave's callbacks
     * (an https `redirect_uri` with a [CALLBACK_PATHS] path), else null. Recorded when the app
     * opens such a URL in a Custom Tab.
     */
    fun signInState(url: String): String? {
        val params = queryParams(url) ?: return null
        val state = params["state"]?.takeIf { it.isNotEmpty() && it.length <= 2048 } ?: return null
        val redirect = params["redirect_uri"] ?: return null
        val redirectPath = try {
            URI(redirect).takeIf { it.scheme.equals("https", ignoreCase = true) && !it.host.isNullOrEmpty() }?.rawPath
        } catch (_: Exception) {
            null
        } ?: return null
        return if (redirectPath in CALLBACK_PATHS) state else null
    }

    /**
     * The callback URL to load for the deep link [uri], or null when it is to be ignored: not a
     * valid bounce, no sign-in [pending] (or it expired), or another sign-in's state. The caller
     * clears the pending sign-in when this returns a URL.
     */
    fun accept(uri: String, origin: Origin, pending: PendingSignIn?, now: Long): String? {
        if (pending == null || !isLive(pending, now)) return null
        val bounce = parse(uri, origin) ?: return null
        return if (sameState(bounce.state, pending.state)) bounce.url else null
    }

    /** Whether [pending] may still take a bounce at [now]. */
    fun isLive(pending: PendingSignIn, now: Long): Boolean =
        now >= pending.startedAt && now - pending.startedAt <= PENDING_TTL_MS

    /** The callback URL on [origin] to load, or null when [uri] is not a valid bounce. */
    fun rebuild(uri: String, origin: Origin): String? = parse(uri, origin)?.url

    fun parse(uri: String, origin: Origin): Bounce? {
        val prefix = "$SCHEME:"
        if (!uri.regionMatches(0, prefix, 0, prefix.length, ignoreCase = true)) return null
        val rest = uri.substring(prefix.length).substringBefore('#')
        val path = rest.substringBefore('?')
        // `se.sensnology.rave:/oauth-callback` (no authority), also tolerate `:///oauth-callback`.
        if (path != PATH && path != "//$PATH") return null
        val params = parseQuery(rest.substringAfter('?', "")) ?: return null
        val callbackPath = params["path"] ?: return null
        if (callbackPath !in CALLBACK_PATHS) return null
        val state = params["state"]?.takeIf { it.isNotEmpty() } ?: return null
        if (params["code"].isNullOrEmpty() && params["error"].isNullOrEmpty()) return null
        val forwarded = FORWARDED.mapNotNull { key -> params[key]?.let { "$key=${encode(it)}" } } + FROM_APP
        return Bounce(state, origin.url(callbackPath) + "?" + forwarded.joinToString("&"))
    }

    /** The decoded query of an http(s) URL, or null (unparsable, no query, repeated parameter). */
    private fun queryParams(url: String): Map<String, String>? {
        val uri = try {
            URI(url)
        } catch (_: Exception) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "https" && scheme != "http") return null
        return parseQuery(uri.rawQuery ?: return null)
    }

    /** `a=1&b=2` decoded; null on bad encoding or a repeated parameter (never guessed). */
    private fun parseQuery(query: String): Map<String, String>? {
        val params = LinkedHashMap<String, String>()
        for (pair in query.split('&')) {
            if (pair.isEmpty()) continue
            val key = decode(pair.substringBefore('=')) ?: return null
            val value = decode(pair.substringAfter('=', "")) ?: return null
            if (key in params) return null
            params[key] = value
        }
        return params
    }

    private fun sameState(a: String, b: String): Boolean =
        MessageDigest.isEqual(a.toByteArray(Charsets.UTF_8), b.toByteArray(Charsets.UTF_8))

    private fun decode(s: String): String? = try {
        URLDecoder.decode(s, StandardCharsets.UTF_8.name())
    } catch (_: IllegalArgumentException) {
        null
    }

    private fun encode(s: String): String = URLEncoder.encode(s, StandardCharsets.UTF_8.name())
}
