package se.sensnology.rave.core

import java.net.URI
import java.util.Locale

/** A web origin: scheme, host and port, compared after parsing (never as strings). */
data class Origin(val scheme: String, val host: String, val port: Int) {

    /** `https://host` or `https://host:port`, the form WebView origin rules and URLs use. */
    override fun toString(): String =
        if (port == defaultPort(scheme)) "$scheme://$host" else "$scheme://$host:$port"

    /** A URL on this origin; [path] must start with `/`. */
    fun url(path: String): String = toString() + path

    companion object {
        fun defaultPort(scheme: String): Int = when (scheme) {
            "https" -> 443
            "http" -> 80
            else -> -1
        }

        /** The origin of an http(s) URL, or null for anything else (other schemes, no host, junk). */
        fun of(url: String?): Origin? {
            if (url.isNullOrBlank()) return null
            val uri = try {
                URI(url.trim())
            } catch (_: Exception) {
                return null
            }
            val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
            if (scheme != "https" && scheme != "http") return null
            val host = uri.host?.lowercase(Locale.ROOT)?.takeIf { it.isNotEmpty() } ?: return null
            val port = if (uri.port == -1) defaultPort(scheme) else uri.port
            if (port !in 1..65535) return null
            return Origin(scheme, host, port)
        }
    }
}

/** Turns what the user typed on the setup screen into the server's origin. */
object ServerAddress {
    sealed class Result {
        data class Ok(val origin: Origin) : Result()
        data object Empty : Result()
        data object NotHttps : Result()
        data object Invalid : Result()
    }

    fun parse(input: String): Result {
        val text = input.trim()
        if (text.isEmpty()) return Result.Empty
        val schemeEnd = text.indexOf("://")
        val withScheme = when {
            schemeEnd < 0 -> "https://$text"
            text.substring(0, schemeEnd).equals("https", ignoreCase = true) -> text
            text.substring(0, schemeEnd).equals("http", ignoreCase = true) -> return Result.NotHttps
            else -> return Result.Invalid
        }
        val uri = try {
            URI(withScheme)
        } catch (_: Exception) {
            return Result.Invalid
        }
        if (uri.rawUserInfo != null) return Result.Invalid
        val origin = Origin.of(withScheme) ?: return Result.Invalid
        return Result.Ok(origin)
    }
}
