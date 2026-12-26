package com.example.dailyplanner.ui.ai

import android.graphics.BitmapFactory
import android.util.Base64
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Save
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.dailyplanner.ai.AiAttachment
import com.example.dailyplanner.ai.AttachmentFormat
import com.example.dailyplanner.ai.ToolCall
import com.example.dailyplanner.ui.AiNoteLaunch
import com.example.dailyplanner.ui.theme.Base600
import com.example.dailyplanner.ui.theme.Base700
import com.example.dailyplanner.ui.theme.Base800
import com.example.dailyplanner.ui.theme.Base900
import com.example.dailyplanner.ui.theme.Brand
import com.example.dailyplanner.ui.theme.BrandLight
import com.example.dailyplanner.ui.theme.OnBrand
import com.example.dailyplanner.ui.theme.RedError
import com.example.dailyplanner.ui.theme.Slate200
import com.example.dailyplanner.ui.theme.Slate300
import com.example.dailyplanner.ui.theme.Slate400
import com.example.dailyplanner.ui.theme.themedVerticalScrollbar

/**
 * The AI workspace: an agentic chat with DeepSeek. The conversation list,
 * streaming message list, and composer all live here; destructive tool calls
 * surface an approval dialog.
 */
@Composable
fun AiScreen(
    userId: String?,
    onOpenSettings: () -> Unit,
    noteLaunch: AiNoteLaunch?,
    onNoteLaunchConsumed: () -> Unit
) {
    val viewModel: AiViewModel = viewModel()
    val state by viewModel.state.collectAsStateWithLifecycle()

    LaunchedEffect(userId) {
        viewModel.attachUser(userId)
    }

    // A note screen "Ask AI" action hands us a note to start a chat with.
    LaunchedEffect(noteLaunch) {
        noteLaunch?.let { launch ->
            viewModel.startWithNote(launch.noteId, launch.title, launch.content)
            onNoteLaunchConsumed()
        }
    }

    var composerText by remember { mutableStateOf("") }
    var renaming by remember { mutableStateOf(false) }
    val context = LocalContext.current

    val filePicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetMultipleContents()
    ) { uris ->
        uris.forEach { viewModel.attachFile(it) }
    }
    val sourceNoteId = state.conversations
        .firstOrNull { it.id == state.activeConversationId }
        ?.sourceNoteId

    LaunchedEffect(state.noteMessage) {
        state.noteMessage?.let { message ->
            Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
            viewModel.dismissNoteMessage()
        }
    }

    Column(Modifier.fillMaxSize().background(Base900)) {
        ConversationHeader(
            state = state,
            onNewConversation = viewModel::newConversation,
            onRename = { renaming = true },
            onDelete = { state.activeConversationId?.let(viewModel::deleteConversation) }
        )

        // Conversation chips
        LazyRow(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items(state.conversations) { conversation ->
                ConversationChip(
                    title = conversation.title ?: "New chat",
                    selected = conversation.id == state.activeConversationId,
                    onClick = { viewModel.selectConversation(conversation.id) }
                )
            }
        }

        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (state.settings.apiKey.isBlank()) {
                MissingApiKey(onOpenSettings)
            } else if (state.messages.isEmpty() && !state.streaming) {
                EmptyChat()
            } else {
                MessageList(
                    state = state,
                    onSaveNote = viewModel::saveAsNote,
                    onUpdateSourceNote = sourceNoteId?.let { noteId ->
                        { content -> viewModel.updateSourceNote(noteId, content) }
                    }
                )
            }
        }

        ComposerBar(
            value = composerText,
            onValueChange = { composerText = it },
            attachments = state.attachments,
            imageAttachments = state.imageAttachments,
            onAttach = { filePicker.launch("*/*") },
            onRemoveAttachment = viewModel::removeAttachment,
            onRemoveImage = viewModel::removeImageAttachment,
            streaming = state.streaming,
            onSend = {
                viewModel.send(composerText)
                composerText = ""
            },
            onStop = viewModel::stop
        )
    }

    if (renaming && state.activeConversationId != null) {
        RenameDialog(
            current = state.conversations.firstOrNull { it.id == state.activeConversationId }?.title ?: "",
            onConfirm = { title ->
                state.activeConversationId?.let { viewModel.renameConversation(it, title) }
                renaming = false
            },
            onDismiss = { renaming = false }
        )
    }

    state.pendingApproval?.let { call ->
        AlertDialog(
            onDismissRequest = { viewModel.resolveApproval(false) },
            title = { Text("Allow this action?") },
            text = { Text("The assistant wants to run \"${call.name}\" on your data. Allow it?") },
            confirmButton = {
                TextButton(onClick = { viewModel.resolveApproval(true) }) { Text("Allow") }
            },
            dismissButton = {
                TextButton(onClick = { viewModel.resolveApproval(false) }) { Text("Deny") }
            }
        )
    }

    state.error?.let { error ->
        AlertDialog(
            onDismissRequest = viewModel::dismissError,
            title = { Text("AI error") },
            text = { Text(error) },
            confirmButton = {
                TextButton(onClick = viewModel::dismissError) { Text("OK") }
            }
        )
    }
}

@Composable
private fun ConversationHeader(
    state: AiUiState,
    onNewConversation: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit
) {
    val activeTitle = state.conversations
        .firstOrNull { it.id == state.activeConversationId }
        ?.title ?: "DailyPlanner AI"

    Row(
        modifier = Modifier.fillMaxWidth().background(Base800).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            imageVector = Icons.Default.AutoAwesome,
            contentDescription = null,
            tint = BrandLight,
            modifier = Modifier.size(20.dp)
        )
        Spacer(Modifier.width(8.dp))
        Text(
            text = activeTitle,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = Slate200,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f)
        )
        if (state.activeConversationId != null) {
            IconButton(onClick = onRename) {
                Icon(Icons.Default.Edit, contentDescription = "Rename conversation", tint = Slate300)
            }
            IconButton(onClick = onDelete) {
                Icon(Icons.Default.Delete, contentDescription = "Delete conversation", tint = Slate300)
            }
        }
        IconButton(onClick = onNewConversation) {
            Icon(Icons.Default.Add, contentDescription = "New conversation", tint = BrandLight)
        }
    }
}

@Composable
private fun ConversationChip(title: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(16.dp))
            .background(if (selected) Brand else Base800)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp)
    ) {
        Text(
            text = title,
            fontSize = 13.sp,
            color = if (selected) OnBrand else Slate300,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
private fun MissingApiKey(onOpenSettings: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Icon(
            imageVector = Icons.Default.AutoAwesome,
            contentDescription = null,
            tint = Slate400,
            modifier = Modifier.size(40.dp)
        )
        Spacer(Modifier.height(12.dp))
        Text("Add your DeepSeek API key to start chatting.", color = Slate200, fontSize = 16.sp)
        Spacer(Modifier.height(4.dp))
        Text("Open Settings → DeepSeek AI and paste your key.", color = Slate400, fontSize = 13.sp)
        Spacer(Modifier.height(16.dp))
        Button(
            onClick = onOpenSettings,
            colors = ButtonDefaults.buttonColors(containerColor = Brand),
            shape = RoundedCornerShape(8.dp)
        ) {
            Text("Open Settings", color = OnBrand)
        }
    }
}

@Composable
private fun EmptyChat() {
    Column(
        modifier = Modifier.fillMaxSize().padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Text("Ask me about your links and notes.", color = Slate300, fontSize = 16.sp)
        Spacer(Modifier.height(8.dp))
        Text(
            text = "Try: \"Summarise my notes\" or \"Find the link about…\"",
            color = Slate400,
            fontSize = 13.sp
        )
    }
}

@Composable
private fun MessageList(
    state: AiUiState,
    onSaveNote: (String) -> Unit,
    onUpdateSourceNote: ((String) -> Unit)?
) {
    val listState = rememberLazyListState()
    val itemCount = state.messages.size + if (state.streaming || state.streamingText.isNotEmpty()) 1 else 0

    LaunchedEffect(itemCount, state.streamingText.length) {
        if (itemCount > 0) listState.animateScrollToItem(itemCount - 1)
    }

    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp).themedVerticalScrollbar(listState),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        items(state.messages) { message ->
            MessageBubble(message, onSaveNote, onUpdateSourceNote)
        }
        if (state.streaming || state.streamingText.isNotEmpty()) {
            item {
                StreamingBubble(text = state.streamingText, toolCall = state.activeToolCall)
            }
        }
    }
}

@Composable
private fun MessageBubble(
    message: AiChatMessage,
    onSaveNote: (String) -> Unit,
    onUpdateSourceNote: ((String) -> Unit)?
) {
    when (message.role) {
        "user" -> UserBubble(message.content, message.images)
        "tool" -> ToolChip(message.toolName ?: "tool", running = false)
        else -> Column(Modifier.fillMaxWidth()) {
            Box(
                Modifier
                    .clip(RoundedCornerShape(16.dp))
                    .background(Base800)
                    .padding(horizontal = 14.dp, vertical = 10.dp)
            ) {
                if (message.content.isBlank()) {
                    Text("…", color = Slate400, fontSize = 15.sp)
                } else {
                    MarkdownBody(message.content)
                }
            }
            message.toolCalls.forEach { call ->
                ToolChip(call.name, running = false)
            }
            if (message.content.isNotBlank()) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    MessageActionButton(Icons.Default.Save, "Save to note") {
                        onSaveNote(message.content)
                    }
                    if (onUpdateSourceNote != null) {
                        MessageActionButton(Icons.Default.Edit, "Update note") {
                            onUpdateSourceNote(message.content)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun UserBubble(content: String, images: List<String>) {
    val parsed = remember(content) { AttachmentFormat.parse(content) }
    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.End
    ) {
        images.forEach { dataUrl ->
            val bitmap = rememberImageBitmap(dataUrl)
            if (bitmap != null) {
                Image(
                    bitmap = bitmap,
                    contentDescription = "Attached photo",
                    modifier = Modifier
                        .padding(bottom = 4.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Base700)
                )
            }
        }
        parsed.attachmentNames.forEach { name ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .padding(bottom = 4.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(Base700)
                    .padding(horizontal = 10.dp, vertical = 6.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.Description,
                    contentDescription = null,
                    tint = BrandLight,
                    modifier = Modifier.size(14.dp)
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    text = name,
                    color = Slate200,
                    fontSize = 13.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
        if (parsed.text.isNotBlank()) {
            Box(
                Modifier
                    .clip(RoundedCornerShape(16.dp))
                    .background(Brand)
                    .padding(horizontal = 14.dp, vertical = 10.dp)
            ) {
                Text(parsed.text, color = OnBrand, fontSize = 15.sp)
            }
        }
    }
}

/** Decodes a base64 image data URL into a bitmap for display. */
@Composable
private fun rememberImageBitmap(dataUrl: String): ImageBitmap? = remember(dataUrl) {
    runCatching {
        val base64 = dataUrl.substringAfter("base64,", "")
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
    }.getOrNull()
}

@Composable
private fun MessageActionButton(icon: ImageVector, label: String, onClick: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .padding(top = 4.dp)
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 4.dp)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = Slate400,
            modifier = Modifier.size(13.dp)
        )
        Spacer(Modifier.width(4.dp))
        Text(label, fontSize = 12.sp, color = Slate400)
    }
}

@Composable
private fun StreamingBubble(text: String, toolCall: ToolCall?) {
    Column(Modifier.fillMaxWidth()) {
        if (text.isNotEmpty()) {
            Box(
                Modifier
                    .clip(RoundedCornerShape(16.dp))
                    .background(Base800)
                    .padding(horizontal = 14.dp, vertical = 10.dp)
            ) {
                MarkdownBody(text)
            }
        }
        if (text.isEmpty() && toolCall == null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(
                    modifier = Modifier.size(14.dp),
                    color = Brand,
                    strokeWidth = 2.dp
                )
                Spacer(Modifier.width(8.dp))
                Text("Thinking…", color = Slate400, fontSize = 14.sp)
            }
        }
        if (toolCall != null) {
            ToolChip(toolCall.name, running = true)
        }
    }
}

@Composable
private fun ToolChip(name: String, running: Boolean) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.padding(top = 4.dp)
    ) {
        if (running) {
            CircularProgressIndicator(
                modifier = Modifier.size(12.dp),
                color = Brand,
                strokeWidth = 2.dp
            )
        } else {
            Icon(
                imageVector = Icons.Default.AutoAwesome,
                contentDescription = null,
                tint = BrandLight,
                modifier = Modifier.size(12.dp)
            )
        }
        Spacer(Modifier.width(6.dp))
        Text(
            text = name,
            color = Slate400,
            fontSize = 12.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
private fun ComposerBar(
    value: String,
    onValueChange: (String) -> Unit,
    attachments: List<AiAttachment>,
    imageAttachments: List<AiImageAttachment>,
    onAttach: () -> Unit,
    onRemoveAttachment: (Int) -> Unit,
    onRemoveImage: (Int) -> Unit,
    streaming: Boolean,
    onSend: () -> Unit,
    onStop: () -> Unit
) {
    Column(
        Modifier.fillMaxWidth().background(Base800).padding(horizontal = 12.dp, vertical = 8.dp)
    ) {
        if (imageAttachments.isNotEmpty()) {
            imageAttachments.forEachIndexed { index, image ->
                ImageAttachmentChip(image.name, image.dataUrl, onRemove = { onRemoveImage(index) })
            }
        }
        if (attachments.isNotEmpty()) {
            attachments.forEachIndexed { index, attachment ->
                AttachmentChip(attachment.name, onRemove = { onRemoveAttachment(index) })
            }
        }
        if (imageAttachments.isNotEmpty() || attachments.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onAttach) {
                Icon(
                    imageVector = Icons.Default.AttachFile,
                    contentDescription = "Attach file",
                    tint = Slate300
                )
            }
            Box(
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(20.dp))
                    .background(Base700)
                    .padding(horizontal = 14.dp, vertical = 10.dp)
            ) {
                if (value.isEmpty()) {
                    Text("Message DeepSeek…", color = Slate400, fontSize = 15.sp)
                }
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    textStyle = androidx.compose.ui.text.TextStyle(color = Slate200, fontSize = 15.sp),
                    modifier = Modifier.fillMaxWidth()
                )
            }
            Spacer(Modifier.width(8.dp))
            IconButton(onClick = if (streaming) onStop else onSend) {
                Icon(
                    imageVector = if (streaming) Icons.Default.Stop else Icons.AutoMirrored.Filled.Send,
                    contentDescription = if (streaming) "Stop" else "Send",
                    tint = BrandLight
                )
            }
        }
    }
}

@Composable
private fun ImageAttachmentChip(name: String, dataUrl: String, onRemove: () -> Unit) {
    val bitmap = rememberImageBitmap(dataUrl)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 4.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Base700)
            .padding(start = 10.dp, top = 6.dp, bottom = 6.dp, end = 8.dp)
    ) {
        if (bitmap != null) {
            Image(
                bitmap = bitmap,
                contentDescription = null,
                modifier = Modifier
                    .size(36.dp)
                    .clip(RoundedCornerShape(6.dp))
            )
        } else {
            Icon(
                imageVector = Icons.Default.AttachFile,
                contentDescription = null,
                tint = BrandLight,
                modifier = Modifier.size(20.dp)
            )
        }
        Spacer(Modifier.width(8.dp))
        Text(
            text = name,
            color = Slate200,
            fontSize = 13.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f)
        )
        Icon(
            imageVector = Icons.Default.Close,
            contentDescription = "Remove photo",
            tint = Slate400,
            modifier = Modifier
                .size(18.dp)
                .clickable(onClick = onRemove)
        )
    }
}

@Composable
private fun AttachmentChip(name: String, onRemove: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 4.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Base700)
            .padding(start = 10.dp, top = 6.dp, bottom = 6.dp, end = 8.dp)
    ) {
        Icon(
            imageVector = Icons.Default.Description,
            contentDescription = null,
            tint = BrandLight,
            modifier = Modifier.size(16.dp)
        )
        Spacer(Modifier.width(8.dp))
        Text(
            text = name,
            color = Slate200,
            fontSize = 13.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f)
        )
        Icon(
            imageVector = Icons.Default.Close,
            contentDescription = "Remove",
            tint = Slate400,
            modifier = Modifier
                .size(18.dp)
                .clickable(onClick = onRemove)
        )
    }
}

@Composable
private fun RenameDialog(
    current: String,
    onConfirm: (String) -> Unit,
    onDismiss: () -> Unit
) {
    var value by remember { mutableStateOf(current) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Rename conversation") },
        text = {
            OutlinedTextField(
                value = value,
                onValueChange = { value = it },
                singleLine = true
            )
        },
        confirmButton = {
            TextButton(onClick = { onConfirm(value) }) { Text("Save") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        }
    )
}

// ---- Minimal markdown rendering ----

private data class MarkdownPart(val content: String, val isCode: Boolean)

@Composable
private fun MarkdownBody(text: String) {
    Column {
        splitCodeBlocks(text).forEach { part ->
            if (part.isCode) CodeBlock(part.content) else MarkdownText(part.content)
        }
    }
}

@Composable
private fun CodeBlock(code: String) {
    Box(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(Base600)
            .padding(10.dp)
    ) {
        Text(
            text = code,
            fontFamily = FontFamily.Monospace,
            fontSize = 13.sp,
            color = Slate200
        )
    }
}

@Composable
private fun MarkdownText(text: String) {
    Column {
        text.split('\n').forEach { line ->
            val trimmed = line.trim()
            when {
                trimmed.isBlank() -> Spacer(Modifier.height(6.dp))
                trimmed.startsWith("### ") -> Text(
                    inline(trimmed.removePrefix("### ")),
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp,
                    color = Slate200
                )
                trimmed.startsWith("## ") -> Text(
                    inline(trimmed.removePrefix("## ")),
                    fontWeight = FontWeight.Bold,
                    fontSize = 16.sp,
                    color = Slate200
                )
                trimmed.startsWith("# ") -> Text(
                    inline(trimmed.removePrefix("# ")),
                    fontWeight = FontWeight.Bold,
                    fontSize = 17.sp,
                    color = Slate200
                )
                trimmed.startsWith("- ") || trimmed.startsWith("* ") -> Row {
                    Text("•  ", color = Slate400, fontSize = 15.sp)
                    Text(inline(trimmed.drop(2)), color = Slate200, fontSize = 15.sp)
                }
                else -> Text(inline(line), color = Slate200, fontSize = 15.sp)
            }
        }
    }
}

private fun inline(text: String) = buildAnnotatedString {
    val regex = Regex("(\\*\\*[^*]+\\*\\*|`[^`]+`)")
    var last = 0
    regex.findAll(text).forEach { match ->
        append(text.substring(last, match.range.first))
        val token = match.value
        when {
            token.startsWith("**") -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) {
                append(token.removeSurrounding("**"))
            }
            token.startsWith("`") -> withStyle(
                SpanStyle(fontFamily = FontFamily.Monospace, background = Base700)
            ) {
                append(token.removeSurrounding("`"))
            }
        }
        last = match.range.last + 1
    }
    append(text.substring(last))
}

private fun splitCodeBlocks(text: String): List<MarkdownPart> {
    val parts = mutableListOf<MarkdownPart>()
    val regex = Regex("```[\\s\\S]*?```")
    var last = 0
    regex.findAll(text).forEach { match ->
        if (match.range.first > last) {
            parts.add(MarkdownPart(text.substring(last, match.range.first), isCode = false))
        }
        val raw = match.value.removePrefix("```").removeSuffix("```")
        parts.add(MarkdownPart(stripLanguageHint(raw), isCode = true))
        last = match.range.last + 1
    }
    if (last < text.length) {
        parts.add(MarkdownPart(text.substring(last), isCode = false))
    }
    if (parts.isEmpty()) parts.add(MarkdownPart(text, isCode = false))
    return parts
}

private fun stripLanguageHint(code: String): String {
    val trimmed = code.trimStart('\n', ' ')
    val newline = trimmed.indexOf('\n')
    if (newline > 0) {
        val firstLine = trimmed.substring(0, newline).trim()
        if (firstLine.isNotEmpty() && firstLine.matches(Regex("[a-zA-Z0-9+#.-]+"))) {
            return trimmed.substring(newline + 1).trimEnd('\n')
        }
    }
    return trimmed.trimEnd('\n')
}
