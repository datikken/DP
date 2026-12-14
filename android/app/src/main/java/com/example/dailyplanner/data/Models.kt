package com.example.dailyplanner.data

// Domain models, mirroring the original src/types.ts.

data class AuthUser(
    val id: String,
    val username: String
)

sealed interface AuthResult {
    data class Success(val user: AuthUser) : AuthResult
    data class Failure(val error: String) : AuthResult
}

/**
 * A saved link. `pinned` replaces the original 0/1 integer; `name` is null
 * when the user gave none; status fields are filled in by the checker.
 */
data class Link(
    val id: String,
    val userId: String,
    val url: String,
    val name: String?,
    val httpStatus: Int?,
    val lastCheck: String?,
    val createdAt: String?,
    val updatedAt: String?,
    val pinned: Boolean,
    val position: Int
)

/** Fields required to create a link: only a URL; the name is optional. */
data class LinkCreateInput(
    val url: String,
    val name: String?
)

/** Fields a user may set when updating a link. */
data class LinkUpdateInput(
    val url: String,
    val name: String?,
    val httpStatus: Int?,
    val lastCheck: String?
)

sealed interface LinkResult {
    data class Success(val link: Link) : LinkResult
    data class Failure(val error: String) : LinkResult
}

sealed interface LinkListResult {
    data class Success(val links: List<Link>) : LinkListResult
    data class Failure(val error: String) : LinkListResult
}

sealed interface LinkDeleteResult {
    data class Success(val id: String) : LinkDeleteResult
    data class Failure(val error: String) : LinkDeleteResult
}

/** Outcome of an HTTP status check. status == 0 means the request failed. */
data class CheckOutcome(
    val status: Int,
    val error: String?
)

// ---- Notes ----

/**
 * A titled free-form note owned by a user. [name] is the title (required),
 * [content] is the body (may be empty).
 */
data class Note(
    val id: String,
    val userId: String,
    val name: String,
    val content: String,
    val createdAt: String?,
    val updatedAt: String?
)

/** Fields required to create a note. Content is optional on creation. */
data class NoteCreateInput(
    val name: String,
    val content: String = ""
)

/** Fields a user may set when updating a note. */
data class NoteUpdateInput(
    val name: String,
    val content: String = ""
)

sealed interface NoteResult {
    data class Success(val note: Note) : NoteResult
    data class Failure(val error: String) : NoteResult
}

sealed interface NoteListResult {
    data class Success(val notes: List<Note>) : NoteListResult
    data class Failure(val error: String) : NoteListResult
}

sealed interface NoteDeleteResult {
    data class Success(val id: String) : NoteDeleteResult
    data class Failure(val error: String) : NoteDeleteResult
}

/** Maximum length of a note title (mirrors the desktop NOTE_NAME_MAX). */
const val NOTE_NAME_MAX = 200

/** Maximum length of a note body (mirrors the desktop NOTE_CONTENT_MAX). */
const val NOTE_CONTENT_MAX = 1_000_000

