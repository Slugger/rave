package se.sensnology.rave.core

import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/**
 * The OAuth callback bounce. A provider returns to Rave in a Custom Tab, which lacks the WebView's
 * nonce cookie, so Rave redirects to `se.sensnology.rave:/oauth-callback?code&state&path`; the app
 * loads the real callback in the WebView, where the cookie is.
 */
object OAuthBounce {
    const val SCHEME = "se.sensnology.rave"
    const val PATH = "/oauth-callback"

    /** Rave's OAuth callbacks. Nothing else is ever loaded from a bounce. */
    val CALLBACK_PATHS = setOf(
        "/api/calendar/google/callback",
        "/api/fetch-accounts/oauth/microsoft/callback",
    )

    /** Forwarded, in this order; every other parameter is dropped. */
    val FORWARDED = listOf("code", "state", "scope", "error")

    /** The callback URL on [origin] to load, or null when [uri] is not a valid bounce. */
    fun rebuild(uri: String, origin: Origin): String? {
        val prefix = "$SCHEME:"
        if (!uri.regionMatches(0, prefix, 0, prefix.length, ignoreCase = true)) return null
        val rest = uri.substring(prefix.length).substringBefore('#')
        val path = rest.substringBefore('?')
        // `se.sensnology.rave:/oauth-callback` (no authority), also tolerate `:///oauth-callback`.
        if (path != PATH && path != "//$PATH") return null
        val query = rest.substringAfter('?', "")
        val params = LinkedHashMap<String, String>()
        for (pair in query.split('&')) {
            if (pair.isEmpty()) continue
            val key = decode(pair.substringBefore('=')) ?: return null
            val value = decode(pair.substringAfter('=', "")) ?: return null
            if (key in params) return null // a repeated parameter is refused, never guessed
            params[key] = value
        }
        val callbackPath = params["path"] ?: return null
        if (callbackPath !in CALLBACK_PATHS) return null
        if (params["state"].isNullOrEmpty()) return null
        if (params["code"].isNullOrEmpty() && params["error"].isNullOrEmpty()) return null
        val forwarded = FORWARDED.mapNotNull { key -> params[key]?.let { "$key=${encode(it)}" } }
        return origin.url(callbackPath) + "?" + forwarded.joinToString("&")
    }

    private fun decode(s: String): String? = try {
        URLDecoder.decode(s, StandardCharsets.UTF_8.name())
    } catch (_: IllegalArgumentException) {
        null
    }

    private fun encode(s: String): String = URLEncoder.encode(s, StandardCharsets.UTF_8.name())
}
