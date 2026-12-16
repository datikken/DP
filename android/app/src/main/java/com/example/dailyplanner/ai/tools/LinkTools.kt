package com.example.dailyplanner.ai.tools

import com.example.dailyplanner.ai.Tool
import com.example.dailyplanner.ai.ToolPermission
import com.example.dailyplanner.ai.errorJson
import com.example.dailyplanner.ai.schemaObject
import com.example.dailyplanner.ai.schemaString
import com.example.dailyplanner.data.LinkChecker
import com.example.dailyplanner.data.LinkCreateInput
import com.example.dailyplanner.data.LinkDeleteResult
import com.example.dailyplanner.data.LinkListResult
import com.example.dailyplanner.data.LinkRepository
import com.example.dailyplanner.data.LinkResult
import com.example.dailyplanner.data.LinkUpdateInput
import org.json.JSONArray
import org.json.JSONObject

/** The set of tools that operate on the signed-in user's saved links. */
fun linkTools(
    userId: String,
    repository: LinkRepository,
    checker: LinkChecker = LinkChecker()
): List<Tool> = listOf(
    listLinksTool(userId, repository),
    getLinkTool(userId, repository),
    checkLinkStatusTool(userId, repository, checker),
    createLinkTool(userId, repository),
    updateLinkTool(userId, repository),
    togglePinTool(userId, repository),
    deleteLinkTool(userId, repository)
)

private fun linkJson(link: com.example.dailyplanner.data.Link): JSONObject = JSONObject().apply {
    put("id", link.id)
    put("name", link.name ?: "")
    put("url", link.url)
    put("http_status", link.httpStatus ?: JSONObject.NULL)
    put("pinned", link.pinned)
}

private fun listLinksTool(userId: String, repository: LinkRepository) = object : Tool {
    override val name = "list_links"
    override val description =
        "List the user's saved links, optionally filtered by a name/URL substring query. " +
            "Returns each link's id, name, url, HTTP status, and pinned flag."
    override val permission = ToolPermission.READ
    override val parameters = schemaObject(
        "query" to schemaString("Optional case-insensitive substring to match against name or URL.")
    )

    override suspend fun execute(arguments: JSONObject): String {
        val links = when (val result = repository.listLinks(userId)) {
            is LinkListResult.Success -> result.links
            is LinkListResult.Failure -> return errorJson(result.error)
        }
        val query = arguments.optString("query", "").trim()
        val filtered = if (query.isEmpty()) links else links.filter {
            it.name?.contains(query, ignoreCase = true) == true ||
                it.url.contains(query, ignoreCase = true)
        }
        val arr = JSONArray()
        filtered.forEach { arr.put(linkJson(it)) }
        return JSONObject().put("links", arr).toString()
    }
}

private fun getLinkTool(userId: String, repository: LinkRepository) = object : Tool {
    override val name = "get_link"
    override val description = "Get a single saved link by id."
    override val permission = ToolPermission.READ
    override val parameters = schemaObject(
        "id" to schemaString("The link id."),
        required = listOf("id")
    )

    override suspend fun execute(arguments: JSONObject): String {
        return when (val result = repository.getLink(userId, arguments.getString("id"))) {
            is LinkResult.Success -> linkJson(result.link).toString()
            is LinkResult.Failure -> errorJson(result.error)
        }
    }
}

private fun checkLinkStatusTool(
    userId: String,
    repository: LinkRepository,
    checker: LinkChecker
) = object : Tool {
    override val name = "check_link_status"
    override val description =
        "Check the current HTTP status of a link. Provide an existing link `id` to re-check a " +
            "saved link (the result is persisted), or a `url` to check an unsaved URL."
    override val permission = ToolPermission.READ
    override val parameters = schemaObject(
        "id" to schemaString("Existing link id (re-checks and persists)."),
        "url" to schemaString("A URL to check directly (not persisted).")
    )

    override suspend fun execute(arguments: JSONObject): String {
        val id = arguments.optString("id", "").trim()
        val url = arguments.optString("url", "").trim()
        if (id.isNotEmpty()) {
            return when (val result = repository.checkLink(userId, id)) {
                is LinkResult.Success -> linkJson(result.link).toString()
                is LinkResult.Failure -> errorJson(result.error)
            }
        }
        if (url.isNotEmpty()) {
            val outcome = checker.check(url)
            return JSONObject().apply {
                put("url", url)
                put("status", outcome.status)
                put("error", outcome.error ?: JSONObject.NULL)
            }.toString()
        }
        return errorJson("Provide either an 'id' or a 'url'.")
    }
}

private fun createLinkTool(userId: String, repository: LinkRepository) = object : Tool {
    override val name = "create_link"
    override val description = "Create a new link. A name is optional; a URL is required."
    override val permission = ToolPermission.WRITE
    override val parameters = schemaObject(
        "url" to schemaString("The URL to save (required)."),
        "name" to schemaString("Optional display name.")
    )

    override suspend fun execute(arguments: JSONObject): String {
        val url = arguments.optString("url", "").trim()
        if (url.isEmpty()) return errorJson("A URL is required.")
        val name = arguments.optString("name", "").trim().ifEmpty { null }
        return when (val result = repository.createLink(userId, LinkCreateInput(url, name))) {
            is LinkResult.Success -> linkJson(result.link).toString()
            is LinkResult.Failure -> errorJson(result.error)
        }
    }
}

private fun updateLinkTool(userId: String, repository: LinkRepository) = object : Tool {
    override val name = "update_link"
    override val description =
        "Update an existing link's URL and/or name. Omitted fields keep their current value."
    override val permission = ToolPermission.WRITE
    override val parameters = schemaObject(
        "id" to schemaString("The link id (required)."),
        "url" to schemaString("New URL."),
        "name" to schemaString("New name.")
    )

    override suspend fun execute(arguments: JSONObject): String {
        val id = arguments.optString("id", "").trim()
        if (id.isEmpty()) return errorJson("An id is required.")
        val existing = when (val r = repository.getLink(userId, id)) {
            is LinkResult.Success -> r.link
            is LinkResult.Failure -> return errorJson(r.error)
        }
        val newUrl = arguments.optString("url", "").trim().ifEmpty { existing.url }
        val newName = arguments.optString("name", "").trim().ifEmpty { existing.name }
        return when (
            val result = repository.updateLink(
                userId, id,
                LinkUpdateInput(url = newUrl, name = newName, httpStatus = existing.httpStatus, lastCheck = existing.lastCheck)
            )
        ) {
            is LinkResult.Success -> linkJson(result.link).toString()
            is LinkResult.Failure -> errorJson(result.error)
        }
    }
}

private fun togglePinTool(userId: String, repository: LinkRepository) = object : Tool {
    override val name = "toggle_pin"
    override val description = "Pin or unpin a link (flips its pinned flag)."
    override val permission = ToolPermission.WRITE
    override val parameters = schemaObject(
        "id" to schemaString("The link id (required)."),
        required = listOf("id")
    )

    override suspend fun execute(arguments: JSONObject): String {
        val id = arguments.getString("id")
        val existing = when (val r = repository.getLink(userId, id)) {
            is LinkResult.Success -> r.link
            is LinkResult.Failure -> return errorJson(r.error)
        }
        return when (val result = repository.setLinkPinned(userId, id, !existing.pinned)) {
            is LinkResult.Success -> linkJson(result.link).toString()
            is LinkResult.Failure -> errorJson(result.error)
        }
    }
}

private fun deleteLinkTool(userId: String, repository: LinkRepository) = object : Tool {
    override val name = "delete_link"
    override val description = "Delete a link permanently."
    override val permission = ToolPermission.DESTRUCTIVE
    override val parameters = schemaObject(
        "id" to schemaString("The link id (required)."),
        required = listOf("id")
    )

    override suspend fun execute(arguments: JSONObject): String {
        return when (val result = repository.deleteLink(userId, arguments.getString("id"))) {
            is LinkDeleteResult.Success -> JSONObject().put("deleted", result.id).toString()
            is LinkDeleteResult.Failure -> errorJson(result.error)
        }
    }
}
