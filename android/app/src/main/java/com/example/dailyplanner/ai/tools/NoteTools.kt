package com.example.dailyplanner.ai.tools

import com.example.dailyplanner.ai.Tool
import com.example.dailyplanner.ai.ToolPermission
import com.example.dailyplanner.ai.errorJson
import com.example.dailyplanner.ai.schemaObject
import com.example.dailyplanner.ai.schemaString
import com.example.dailyplanner.data.LinkRepository
import com.example.dailyplanner.data.NoteCreateInput
import com.example.dailyplanner.data.NoteDeleteResult
import com.example.dailyplanner.data.NoteListResult
import com.example.dailyplanner.data.NoteResult
import com.example.dailyplanner.data.NoteUpdateInput
import org.json.JSONArray
import org.json.JSONObject

/** The set of tools that operate on the signed-in user's notes. */
fun noteTools(userId: String, repository: LinkRepository): List<Tool> = listOf(
    listNotesTool(userId, repository),
    getNoteTool(userId, repository),
    createNoteTool(userId, repository),
    updateNoteTool(userId, repository),
    deleteNoteTool(userId, repository)
)

private fun listNotesTool(userId: String, repository: LinkRepository) = object : Tool {
    override val name = "list_notes"
    override val description =
        "List the user's notes (title only, not full content), optionally filtered by a " +
            "title/content substring query."
    override val permission = ToolPermission.READ
    override val parameters = schemaObject(
        "query" to schemaString("Optional case-insensitive substring to match against title or content.")
    )

    override suspend fun execute(arguments: JSONObject): String {
        val notes = when (val result = repository.listNotes(userId)) {
            is NoteListResult.Success -> result.notes
            is NoteListResult.Failure -> return errorJson(result.error)
        }
        val query = arguments.optString("query", "").trim()
        val filtered = if (query.isEmpty()) notes else notes.filter {
            it.name.contains(query, ignoreCase = true) ||
                it.content.contains(query, ignoreCase = true)
        }
        val arr = JSONArray()
        filtered.forEach { note ->
            arr.put(JSONObject().apply {
                put("id", note.id)
                put("name", note.name)
                put("updated_at", note.updatedAt ?: JSONObject.NULL)
            })
        }
        return JSONObject().put("notes", arr).toString()
    }
}

private fun getNoteTool(userId: String, repository: LinkRepository) = object : Tool {
    override val name = "get_note"
    override val description = "Get a single note by id, including its full content."
    override val permission = ToolPermission.READ
    override val parameters = schemaObject(
        "id" to schemaString("The note id."),
        required = listOf("id")
    )

    override suspend fun execute(arguments: JSONObject): String {
        return when (val result = repository.getNote(userId, arguments.getString("id"))) {
            is NoteResult.Success -> JSONObject().apply {
                put("id", result.note.id)
                put("name", result.note.name)
                put("content", result.note.content)
            }.toString()
            is NoteResult.Failure -> errorJson(result.error)
        }
    }
}

private fun createNoteTool(userId: String, repository: LinkRepository) = object : Tool {
    override val name = "create_note"
    override val description = "Create a new note. A title (name) is required; content is optional."
    override val permission = ToolPermission.WRITE
    override val parameters = schemaObject(
        "name" to schemaString("The note title (required)."),
        "content" to schemaString("Optional note body.")
    )

    override suspend fun execute(arguments: JSONObject): String {
        val name = arguments.optString("name", "").trim()
        if (name.isEmpty()) return errorJson("A note title is required.")
        val content = arguments.optString("content", "")
        return when (val result = repository.createNote(userId, NoteCreateInput(name, content))) {
            is NoteResult.Success -> JSONObject().apply {
                put("id", result.note.id)
                put("name", result.note.name)
            }.toString()
            is NoteResult.Failure -> errorJson(result.error)
        }
    }
}

private fun updateNoteTool(userId: String, repository: LinkRepository) = object : Tool {
    override val name = "update_note"
    override val description =
        "Update a note's title and/or content. Omitted fields keep their current value."
    override val permission = ToolPermission.WRITE
    override val parameters = schemaObject(
        "id" to schemaString("The note id (required)."),
        "name" to schemaString("New title."),
        "content" to schemaString("New content.")
    )

    override suspend fun execute(arguments: JSONObject): String {
        val id = arguments.optString("id", "").trim()
        if (id.isEmpty()) return errorJson("An id is required.")
        val existing = when (val r = repository.getNote(userId, id)) {
            is NoteResult.Success -> r.note
            is NoteResult.Failure -> return errorJson(r.error)
        }
        val newName = arguments.optString("name", "").trim().ifEmpty { existing.name }
        val newContent = if (arguments.has("content")) arguments.getString("content") else existing.content
        return when (val result = repository.updateNote(userId, id, NoteUpdateInput(newName, newContent))) {
            is NoteResult.Success -> JSONObject().apply {
                put("id", result.note.id)
                put("name", result.note.name)
            }.toString()
            is NoteResult.Failure -> errorJson(result.error)
        }
    }
}

private fun deleteNoteTool(userId: String, repository: LinkRepository) = object : Tool {
    override val name = "delete_note"
    override val description = "Delete a note permanently."
    override val permission = ToolPermission.DESTRUCTIVE
    override val parameters = schemaObject(
        "id" to schemaString("The note id (required)."),
        required = listOf("id")
    )

    override suspend fun execute(arguments: JSONObject): String {
        return when (val result = repository.deleteNote(userId, arguments.getString("id"))) {
            is NoteDeleteResult.Success -> JSONObject().put("deleted", result.id).toString()
            is NoteDeleteResult.Failure -> errorJson(result.error)
        }
    }
}
