package com.example.dailyplanner.ai.tools

import com.example.dailyplanner.ai.Tool
import com.example.dailyplanner.ai.ToolPermission
import com.example.dailyplanner.ai.WebClient
import com.example.dailyplanner.ai.WebFetchOutcome
import com.example.dailyplanner.ai.WebSearchOutcome
import com.example.dailyplanner.ai.errorJson
import com.example.dailyplanner.ai.schemaObject
import com.example.dailyplanner.ai.schemaString
import org.json.JSONArray
import org.json.JSONObject

/** Tools that let the assistant search the web and read a page. */
fun webTools(client: WebClient = WebClient()): List<Tool> = listOf(
    webSearchTool(client),
    fetchWebpageTool(client)
)

private fun webSearchTool(client: WebClient) = object : Tool {
    override val name = "web_search"
    override val description =
        "Search the web for current or external information. Returns a list of " +
            "results with title, URL, and a short snippet. Use this when the user asks " +
            "about something that is not in their saved links or notes, or wants up-to-date " +
            "information. Follow up with fetch_webpage if a snippet is not enough."
    override val permission = ToolPermission.READ
    override val parameters = schemaObject(
        "query" to schemaString("The search query (required)."),
        "max_results" to schemaString("Optional number of results to return (1-10, default 5).")
    )

    override suspend fun execute(arguments: JSONObject): String {
        val query = arguments.optString("query", "").trim()
        if (query.isEmpty()) return errorJson("A search query is required.")
        val max = arguments.optString("max_results", "").trim().toIntOrNull() ?: 5
        return when (val result = client.search(query, max)) {
            is WebSearchOutcome.Success -> {
                val arr = JSONArray()
                result.results.forEach { r ->
                    arr.put(JSONObject().apply {
                        put("title", r.title)
                        put("url", r.url)
                        put("snippet", r.snippet)
                    })
                }
                JSONObject().put("results", arr).toString()
            }
            is WebSearchOutcome.Failure -> errorJson(result.error)
        }
    }
}

private fun fetchWebpageTool(client: WebClient) = object : Tool {
    override val name = "fetch_webpage"
    override val description =
        "Fetch a web page by URL and return its readable text (title and body). " +
            "Use this to read a page after finding it with web_search."
    override val permission = ToolPermission.READ
    override val parameters = schemaObject(
        "url" to schemaString("The http(s) URL to fetch (required).")
    )

    override suspend fun execute(arguments: JSONObject): String {
        val url = arguments.optString("url", "").trim()
        if (url.isEmpty()) return errorJson("A URL is required.")
        return when (val result = client.fetchPage(url)) {
            is WebFetchOutcome.Success -> JSONObject().apply {
                put("url", result.url)
                put("title", result.title)
                put("text", result.text)
            }.toString()
            is WebFetchOutcome.Failure -> errorJson(result.error)
        }
    }
}
