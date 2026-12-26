package com.example.dailyplanner.ai

import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URL
import java.util.concurrent.TimeUnit

/**
 * Web search + page fetching for the AI assistant, the Kotlin mirror of the
 * desktop `src/web.ts`.
 *
 * Search uses Bing's HTML results page scraped with a browser User-Agent; it
 * needs no API key. The parser is deliberately defensive: if the provider
 * changes its markup, we return a clean error rather than garbage.
 */

data class WebSearchResult(
    val title: String,
    val url: String,
    val snippet: String
)

sealed interface WebSearchOutcome {
    data class Success(val results: List<WebSearchResult>) : WebSearchOutcome
    data class Failure(val error: String) : WebSearchOutcome
}

sealed interface WebFetchOutcome {
    data class Success(val url: String, val title: String, val text: String) : WebFetchOutcome
    data class Failure(val error: String) : WebFetchOutcome
}

class WebClient(
    private val client: OkHttpClient = defaultClient()
) {
    suspend fun search(query: String, maxResults: Int = 5): WebSearchOutcome =
        withContext(Dispatchers.IO) {
            val limit = maxResults.coerceIn(1, 10)
            val url = "https://www.bing.com/search?q=${java.net.URLEncoder.encode(query, "UTF-8")}&count=${limit + 2}&setlang=en"

            val html = when (val result = httpGet(url)) {
                is HttpOutcome.Success -> {
                    if (result.status != 200) {
                        return@withContext WebSearchOutcome.Failure(
                            "Search request failed (HTTP ${result.status})."
                        )
                    }
                    result.body
                }
                is HttpOutcome.Failure ->
                    return@withContext WebSearchOutcome.Failure(
                        "Search request failed: ${result.error}."
                    )
            }

            val results = parseBingResults(html, limit)
            if (results.isEmpty()) {
                return@withContext WebSearchOutcome.Failure(
                    "No search results were found (or the provider changed its layout)."
                )
            }
            WebSearchOutcome.Success(results)
        }

    suspend fun fetchPage(url: String, maxChars: Int = 6000): WebFetchOutcome =
        withContext(Dispatchers.IO) {
            if (!url.startsWith("http://") && !url.startsWith("https://")) {
                return@withContext WebFetchOutcome.Failure("Only http(s) URLs can be fetched.")
            }

            val html = when (val result = httpGet(url)) {
                is HttpOutcome.Success -> {
                    if (result.status != 200) {
                        return@withContext WebFetchOutcome.Failure(
                            "Page request failed (HTTP ${result.status})."
                        )
                    }
                    result.body
                }
                is HttpOutcome.Failure ->
                    return@withContext WebFetchOutcome.Failure(
                        "Page request failed: ${result.error}."
                    )
            }

            val titleMatch = Regex("<title[^>]*>([\\s\\S]*?)</title>", RegexOption.IGNORE_CASE).find(html)
            val title = titleMatch?.groupValues?.getOrNull(1)
                ?.let { collapseWhitespace(stripTags(decodeHtmlEntities(it))) }
                .orEmpty()

            val withoutBlocks = html
                .replace(Regex("<script[\\s\\S]*?</script>", RegexOption.IGNORE_CASE), " ")
                .replace(Regex("<style[\\s\\S]*?</style>", RegexOption.IGNORE_CASE), " ")
                .replace(Regex("<noscript[\\s\\S]*?</noscript>", RegexOption.IGNORE_CASE), " ")

            val text = collapseWhitespace(stripTags(decodeHtmlEntities(withoutBlocks)))
            if (text.isEmpty() && title.isEmpty()) {
                return@withContext WebFetchOutcome.Failure("No readable text was found on that page.")
            }
            WebFetchOutcome.Success(url, title, text.take(maxChars))
        }

    // ---- HTTP ----

    private sealed interface HttpOutcome {
        data class Success(val status: Int, val body: String) : HttpOutcome
        data class Failure(val error: String) : HttpOutcome
    }

    private fun httpGet(url: String): HttpOutcome {
        return try {
            val request = Request.Builder()
                .url(url)
                .header(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                        "(KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36"
                )
                .header(
                    "Accept",
                    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
                )
                .header("Accept-Language", "en-US,en;q=0.9")
                .build()
            client.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                HttpOutcome.Success(response.code, body)
            }
        } catch (e: Exception) {
            HttpOutcome.Failure(e.message ?: "network error")
        }
    }

    // ---- Parsing helpers ----

    private fun decodeHtmlEntities(text: String): String {
        var out = text
            .replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&nbsp;", " ")
        out = Regex("&#(\\d+);").replace(out) { m ->
            val code = m.groupValues[1].toIntOrNull()
            if (code != null && code > 0) code.toChar().toString() else ""
        }
        out = Regex("&#x([0-9a-fA-F]+);").replace(out) { m ->
            val code = m.groupValues[1].toIntOrNull(16)
            if (code != null && code > 0) code.toChar().toString() else ""
        }
        return out
    }

    private fun stripTags(text: String): String = text.replace(Regex("<[^>]*>"), " ")

    private fun collapseWhitespace(text: String): String = text.replace(Regex("\\s+"), " ").trim()

    /**
     * Bing wraps result URLs in a `/ck/a?...&u=<encoded>&...` redirect. The `u`
     * value is `a1` + base64 of the destination (with padding stripped).
     */
    private fun bingRedirectToUrl(href: String): String {
        return try {
            val parsed = URL(href)
            if (!parsed.path.contains("/ck/a")) return href
            val query = parsed.query ?: return href
            val params = query.split("&").mapNotNull {
                val parts = it.split("=", limit = 2)
                if (parts.size == 2) parts[0] to parts[1] else null
            }.toMap()
            val enc = params["u"] ?: return href
            val body = if (enc.startsWith("a1")) enc.removePrefix("a1") else enc
            val padded = body + "=".repeat((4 - body.length % 4) % 4)
            val decoded = String(Base64.decode(padded, Base64.DEFAULT), Charsets.UTF_8)
            if (decoded.startsWith("http://") || decoded.startsWith("https://")) decoded else href
        } catch (e: Exception) {
            href
        }
    }

    private fun parseBingResults(html: String, maxResults: Int): List<WebSearchResult> {
        val results = mutableListOf<WebSearchResult>()
        val chunks = html.split("<li class=\"b_algo\"")
        for (i in 1 until chunks.size) {
            if (results.size >= maxResults) break
            val block = chunks[i]

            val link = Regex("<h2[^>]*>\\s*<a[^>]*href=\"([^\"]*)\"[^>]*>([\\s\\S]*?)</a>", RegexOption.IGNORE_CASE)
                .find(block) ?: continue

            val rawHref = decodeHtmlEntities(link.groupValues[1])
            val title = collapseWhitespace(stripTags(decodeHtmlEntities(link.groupValues[2])))
            val url = bingRedirectToUrl(rawHref)
            if (title.isEmpty() && url.isEmpty()) continue

            var snippet = ""
            val p = Regex("<p[^>]*>([\\s\\S]*?)</p>", RegexOption.IGNORE_CASE).find(block)
            if (p != null) {
                snippet = collapseWhitespace(stripTags(decodeHtmlEntities(p.groupValues[1])))
            } else {
                val caption = Regex("class=\"b_caption\"[^>]*>([\\s\\S]*?)</div>", RegexOption.IGNORE_CASE)
                    .find(block)
                if (caption != null) {
                    snippet = collapseWhitespace(stripTags(decodeHtmlEntities(caption.groupValues[1])))
                }
            }

            results.add(
                WebSearchResult(
                    title = title.ifBlank { url },
                    url = url,
                    snippet = snippet.take(500)
                )
            )
        }
        return results
    }

    companion object {
        private fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .build()
    }
}
