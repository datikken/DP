package com.example.dailyplanner.ui.notes

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.ArrowDropUp
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Search
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.runtime.DisposableEffect
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.dailyplanner.data.Note
import com.example.dailyplanner.ui.AppUiState
import com.example.dailyplanner.ui.NoteEditorState
import com.example.dailyplanner.ui.theme.Base600
import com.example.dailyplanner.ui.theme.Base700
import com.example.dailyplanner.ui.theme.Base800
import com.example.dailyplanner.ui.theme.Base900
import com.example.dailyplanner.ui.theme.Brand
import com.example.dailyplanner.ui.theme.BrandLight
import com.example.dailyplanner.ui.theme.RedLight
import com.example.dailyplanner.ui.theme.Slate100
import com.example.dailyplanner.ui.theme.Slate200
import com.example.dailyplanner.ui.theme.Slate400
import com.example.dailyplanner.ui.theme.Slate500

/**
 * The notes view: a list of notes plus the selected note's content. On wide
 * screens the list sits beside the detail (like the links screen); on phones
 * the detail is on top and the list below.
 */
@Composable
fun NotesScreen(
    state: AppUiState,
    onSelect: (Long) -> Unit,
    onCreate: () -> Unit,
    onUpdateNote: (Long, String, String) -> Unit,
    onDelete: (Note) -> Unit,
    onSearchQueryChange: (String) -> Unit
) {
    var pendingDelete by remember { mutableStateOf<Note?>(null) }
    var showSearchList by remember { mutableStateOf(state.selectedNote == null) }
    val isWide = LocalConfiguration.current.screenWidthDp >= 720

    Box(Modifier.fillMaxSize().background(Base900)) {
        if (isWide) {
            Row(Modifier.fillMaxSize()) {
                NoteList(
                    state = state,
                    modifier = Modifier.width(320.dp).fillMaxHeight(),
                    onSelect = onSelect,
                    onCreate = {
                        onCreate()
                    },
                    onSearchQueryChange = onSearchQueryChange
                )
                VerticalDivider(color = Base700)
                NoteDetail(
                    note = state.selectedNote,
                    modifier = Modifier.weight(1f),
                    onUpdateNote = onUpdateNote,
                    onDelete = { pendingDelete = it }
                )
            }
        } else {
            Column(Modifier.fillMaxSize()) {
                if (showSearchList) {
                    NoteList(
                        state = state,
                        modifier = Modifier.fillMaxWidth().weight(1f),
                        onSelect = { noteId ->
                            onSelect(noteId)
                            showSearchList = false
                        },
                        onCreate = {
                            onCreate()
                            showSearchList = false
                        },
                        onSearchQueryChange = onSearchQueryChange
                    )
                } else {
                    NoteDetail(
                        note = state.selectedNote,
                        modifier = Modifier.fillMaxWidth().weight(1f),
                        onUpdateNote = onUpdateNote,
                        onDelete = { pendingDelete = it }
                    )
                }

                SearchListToggleBar(
                    showSearchList = showSearchList,
                    onToggle = { showSearchList = !showSearchList }
                )
            }
        }

        pendingDelete?.let { note ->
            ConfirmDeleteNoteDialog(
                note = note,
                onConfirm = {
                    onDelete(note)
                    pendingDelete = null
                },
                onDismiss = { pendingDelete = null }
            )
        }
    }
}

@Composable
private fun NoteList(
    state: AppUiState,
    modifier: Modifier = Modifier,
    onSelect: (Long) -> Unit,
    onCreate: () -> Unit,
    onSearchQueryChange: (String) -> Unit
) {
    Column(modifier.background(Base800)) {
        Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 32.dp, bottom = 12.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("Notes", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Slate200)
            Button(
                onClick = onCreate,
                colors = ButtonDefaults.buttonColors(containerColor = Brand),
                shape = RoundedCornerShape(8.dp),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(
                    horizontal = 12.dp,
                    vertical = 6.dp
                )
            ) {
                Icon(Icons.Filled.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(4.dp))
                Text("New", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
        }
        HorizontalDivider(color = Base700)

        if (state.notes.isNotEmpty()) {
            NoteSearchField(query = state.noteSearchQuery, onQueryChange = onSearchQueryChange)
            HorizontalDivider(color = Base700)
        }

        val visible = state.visibleNotes
        when {
            state.notes.isEmpty() -> Box(
                Modifier.fillMaxWidth().weight(1f),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    "No notes yet.",
                    fontSize = 14.sp,
                    color = Slate500,
                    modifier = Modifier.padding(32.dp),
                    textAlign = TextAlign.Center
                )
            }
            visible.isEmpty() -> Box(
                Modifier.fillMaxWidth().weight(1f),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    "No notes match your search.",
                    fontSize = 14.sp,
                    color = Slate500,
                    modifier = Modifier.padding(32.dp),
                    textAlign = TextAlign.Center
                )
            }
            else -> LazyColumn(Modifier.weight(1f)) {
                items(visible, key = { it.id }) { note ->
                    NoteRow(
                        note = note,
                        selected = note.id == state.selectedNoteId,
                        onClick = { onSelect(note.id) }
                    )
                }
            }
        }

        HorizontalDivider(color = Base700)
        Text(
            text = "${state.notes.size} note(s)",
            fontSize = 12.sp,
            color = Slate500,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp)
        )
    }
}

@Composable
private fun NoteRow(note: Note, selected: Boolean, onClick: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 8.dp, vertical = 2.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) Brand.copy(alpha = 0.2f) else Base800)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 10.dp)
    ) {
        Text(
            text = note.name.ifBlank { "Untitled" },
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (selected) Slate100 else Slate200,
            maxLines = 1
        )
        Text(
            text = notePreview(note.content),
            fontSize = 12.sp,
            color = Slate500,
            maxLines = 1,
            modifier = Modifier.padding(top = 2.dp)
        )
    }
}

@Composable
private fun NoteDetail(
    note: Note?,
    modifier: Modifier = Modifier,
    onUpdateNote: (Long, String, String) -> Unit,
    onDelete: (Note) -> Unit
) {
    Box(modifier.background(Base800).padding(16.dp)) {
        if (note == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(
                    "Select a note or create a new one.",
                    fontSize = 14.sp,
                    color = Slate500,
                    textAlign = TextAlign.Center
                )
            }
            return@Box
        }

        var titleText by remember(note.id) { mutableStateOf(note.name) }
        var contentText by remember(note.id) { mutableStateOf(note.content) }
        var hasFocus by remember(note.id) { mutableStateOf(false) }

        fun saveIfChanged() {
            if (titleText.trim().isEmpty() && contentText.trim().isEmpty()) {
                onDelete(note)
                return
            }
            val finalTitle = if (titleText.trim().isEmpty()) "Untitled" else titleText
            if (finalTitle != note.name || contentText != note.content) {
                onUpdateNote(note.id, finalTitle, contentText)
            }
        }

        DisposableEffect(note.id) {
            onDispose {
                saveIfChanged()
            }
        }

        Column(Modifier.fillMaxSize()) {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = titleText,
                    onValueChange = { titleText = it },
                    singleLine = true,
                    placeholder = { Text("Note title...", color = Slate500) },
                    textStyle = LocalTextStyle.current.copy(fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Slate100),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedContainerColor = Base700,
                        unfocusedContainerColor = Color.Transparent,
                        focusedBorderColor = Brand,
                        unfocusedBorderColor = Color.Transparent,
                        cursorColor = Brand
                    ),
                    modifier = Modifier
                        .weight(1f)
                        .onFocusChanged { focusState ->
                            if (!focusState.isFocused && hasFocus) {
                                saveIfChanged()
                            }
                            if (focusState.isFocused) hasFocus = true
                        }
                )
                IconButton(onClick = { onDelete(note) }) {
                    Icon(
                        Icons.Filled.Delete,
                        contentDescription = "Delete note",
                        tint = RedLight
                    )
                }
            }

            val meta = buildString {
                note.createdAt?.let { append("Created $it") }
                note.updatedAt?.let {
                    if (isNotEmpty()) append(" · ")
                    append("Updated $it")
                }
            }
            if (meta.isNotEmpty()) {
                Text(
                    text = meta,
                    fontSize = 11.sp,
                    color = Slate500,
                    modifier = Modifier.padding(top = 2.dp, bottom = 12.dp)
                )
            }

            HorizontalDivider(color = Base600)
            Spacer(Modifier.height(12.dp))

            OutlinedTextField(
                value = contentText,
                onValueChange = { contentText = it },
                placeholder = { Text("Write anything here...", color = Slate500) },
                textStyle = LocalTextStyle.current.copy(fontSize = 14.sp, color = Slate200),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = Base700,
                    unfocusedContainerColor = Color.Transparent,
                    focusedBorderColor = Brand,
                    unfocusedBorderColor = Color.Transparent,
                    cursorColor = Brand
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .onFocusChanged { focusState ->
                        if (!focusState.isFocused && hasFocus) {
                            saveIfChanged()
                        }
                        if (focusState.isFocused) hasFocus = true
                    }
            )
        }
    }
}

@Composable
private fun NoteSearchField(query: String, onQueryChange: (String) -> Unit) {
    OutlinedTextField(
        value = query,
        onValueChange = onQueryChange,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
        singleLine = true,
        placeholder = { Text("Search notes…", fontSize = 14.sp, color = Slate500) },
        leadingIcon = {
            Icon(
                Icons.Filled.Search,
                contentDescription = null,
                tint = Slate500,
                modifier = Modifier.size(18.dp)
            )
        },
        trailingIcon = {
            if (query.isNotEmpty()) {
                Icon(
                    Icons.Filled.Close,
                    contentDescription = "Clear search",
                    tint = Slate500,
                    modifier = Modifier
                        .size(18.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .clickable { onQueryChange("") }
                )
            }
        },
        textStyle = LocalTextStyle.current.copy(fontSize = 14.sp, color = Slate200),
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = Brand,
            unfocusedBorderColor = Base700,
            focusedContainerColor = Base800,
            unfocusedContainerColor = Base800,
            cursorColor = Brand
        ),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search)
    )
}

@Composable
private fun ConfirmDeleteNoteDialog(
    note: Note,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit
) {
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Base800,
        title = {
            Text(
                text = "Delete note?",
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = Slate100
            )
        },
        text = {
            Text(
                text = "“${note.name.ifBlank { "Untitled" }}” will be permanently deleted.",
                fontSize = 14.sp,
                color = Slate400
            )
        },
        confirmButton = {
            androidx.compose.material3.TextButton(onClick = onConfirm) {
                Text("Delete", color = RedLight, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            androidx.compose.material3.TextButton(onClick = onDismiss) {
                Text("Cancel", color = Slate400)
            }
        }
    )
}

/** First non-empty line of a note body, trimmed, or "empty note". */
private fun notePreview(content: String): String {
    val line = content.lineSequence().firstOrNull { it.isNotBlank() }?.trim()
    return line ?: "empty note"
}

@Composable
private fun SearchListToggleBar(
    showSearchList: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        color = Base800,
        modifier = modifier
            .fillMaxWidth()
            .clickable(onClick = onToggle)
    ) {
        Column {
            HorizontalDivider(color = Base700)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(44.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = if (showSearchList) Icons.Filled.ArrowDropDown else Icons.Filled.ArrowDropUp,
                    contentDescription = if (showSearchList) "Hide search list" else "Show search list",
                    tint = BrandLight,
                    modifier = Modifier.size(28.dp)
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    text = if (showSearchList) "Hide Search & List" else "Show Search & List",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Slate200
                )
            }
        }
    }
}

