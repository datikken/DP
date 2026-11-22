package com.example.dailyplanner.ui.notes

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.dailyplanner.data.NOTE_NAME_MAX
import com.example.dailyplanner.ui.NoteEditorState
import com.example.dailyplanner.ui.theme.Base600
import com.example.dailyplanner.ui.theme.Base700
import com.example.dailyplanner.ui.theme.Base800
import com.example.dailyplanner.ui.theme.Brand
import com.example.dailyplanner.ui.theme.RedLight
import com.example.dailyplanner.ui.theme.Slate100
import com.example.dailyplanner.ui.theme.Slate200
import com.example.dailyplanner.ui.theme.Slate400
import com.example.dailyplanner.ui.theme.Slate500

/**
 * Create / edit note dialog: a required title and a free-form body. Mirrors the
 * desktop note form.
 */
@Composable
fun NoteEditorDialog(
    editor: NoteEditorState,
    onUpdate: ((NoteEditorState) -> NoteEditorState) -> Unit,
    onSubmit: () -> Unit,
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = { if (!editor.saving) onDismiss() },
        containerColor = Base800,
        title = {
            Text(
                text = if (editor.isEditing) "Edit Note" else "New Note",
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = Slate100
            )
        },
        text = {
            Column {
                FieldLabel("Title *")
                OutlinedTextField(
                    value = editor.name,
                    // Hard-cap the title so the counter can never exceed the limit.
                    onValueChange = { v ->
                        val capped = v.take(NOTE_NAME_MAX)
                        onUpdate { it.copy(name = capped, error = null) }
                    },
                    singleLine = true,
                    enabled = !editor.saving,
                    placeholder = { Text("e.g. Meeting notes", color = Slate500) },
                    colors = noteFieldColors(),
                    modifier = Modifier.fillMaxWidth()
                )

                Spacer(Modifier.height(12.dp))
                FieldLabel("Content")
                OutlinedTextField(
                    value = editor.content,
                    onValueChange = { v -> onUpdate { it.copy(content = v, error = null) } },
                    enabled = !editor.saving,
                    placeholder = { Text("Write anything here…", color = Slate500) },
                    colors = noteFieldColors(),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 160.dp)
                )
                Text(
                    text = "${editor.content.length} characters",
                    fontSize = 11.sp,
                    color = Slate500,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 4.dp)
                )

                if (editor.error != null) {
                    Text(
                        text = editor.error,
                        color = RedLight,
                        fontSize = 13.sp,
                        modifier = Modifier.padding(top = 10.dp)
                    )
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onSubmit, enabled = !editor.saving) {
                Text(
                    text = if (editor.saving) "Saving…" else "Save",
                    color = Brand,
                    fontWeight = FontWeight.SemiBold
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !editor.saving) {
                Text("Cancel", color = Slate400)
            }
        }
    )
}

@Composable
private fun FieldLabel(text: String) {
    Text(
        text = text,
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
        color = Slate400,
        modifier = Modifier.padding(bottom = 4.dp)
    )
}

@Composable
private fun noteFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedContainerColor = Base700,
    unfocusedContainerColor = Base700,
    focusedBorderColor = Brand,
    unfocusedBorderColor = Base600,
    focusedTextColor = Slate200,
    unfocusedTextColor = Slate200,
    cursorColor = Brand
)
