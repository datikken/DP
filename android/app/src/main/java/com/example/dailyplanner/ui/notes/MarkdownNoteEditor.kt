package com.example.dailyplanner.ui.notes

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.FormatListBulleted
import androidx.compose.material.icons.automirrored.filled.TextSnippet
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.FormatBold
import androidx.compose.material.icons.filled.FormatItalic
import androidx.compose.material.icons.filled.FormatListNumbered
import androidx.compose.material.icons.filled.FormatQuote
import androidx.compose.material.icons.filled.FormatStrikethrough
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.dailyplanner.ui.theme.Base600
import com.example.dailyplanner.ui.theme.Base700
import com.example.dailyplanner.ui.theme.Base800
import com.example.dailyplanner.ui.theme.Base900
import com.example.dailyplanner.ui.theme.Brand
import com.example.dailyplanner.ui.theme.BrandLight
import com.example.dailyplanner.ui.theme.OnBrand
import com.example.dailyplanner.ui.theme.Slate100
import com.example.dailyplanner.ui.theme.Slate200
import com.example.dailyplanner.ui.theme.Slate300
import com.example.dailyplanner.ui.theme.Slate400
import com.example.dailyplanner.ui.theme.Slate500
import com.example.dailyplanner.ui.theme.themedVerticalScrollbar

/**
 * Helper object providing Markdown syntax application for [TextFieldValue] selections.
 */
object MarkdownFormatting {
    fun applyInlineFormatting(value: TextFieldValue, prefix: String, suffix: String = prefix): TextFieldValue {
        val text = value.text
        val selection = value.selection
        val start = selection.min
        val end = selection.max

        if (start == end) {
            val newText = text.substring(0, start) + prefix + suffix + text.substring(end)
            val newCursorPos = start + prefix.length
            return value.copy(
                text = newText,
                selection = TextRange(newCursorPos)
            )
        }

        val selectedText = text.substring(start, end)
        val isWrapped = selectedText.startsWith(prefix) &&
                selectedText.endsWith(suffix) &&
                selectedText.length >= prefix.length + suffix.length

        return if (isWrapped) {
            val unwrapped = selectedText.substring(prefix.length, selectedText.length - suffix.length)
            val newText = text.substring(0, start) + unwrapped + text.substring(end)
            value.copy(
                text = newText,
                selection = TextRange(start, start + unwrapped.length)
            )
        } else {
            val wrapped = prefix + selectedText + suffix
            val newText = text.substring(0, start) + wrapped + text.substring(end)
            value.copy(
                text = newText,
                selection = TextRange(start, start + wrapped.length)
            )
        }
    }

    fun applyLinePrefix(value: TextFieldValue, linePrefix: String): TextFieldValue {
        val text = value.text
        val selection = value.selection
        val start = selection.min
        val end = selection.max

        val lineStart = text.lastIndexOf('\n', (start - 1).coerceAtLeast(0)).let { if (it == -1) 0 else it + 1 }
        val rawLineEnd = text.indexOf('\n', end).let { if (it == -1) text.length else it }

        val targetBlock = text.substring(lineStart, rawLineEnd)
        val lines = targetBlock.split('\n')

        val cleanPrefix = linePrefix.trim()
        val allHavePrefix = lines.all { line ->
            line.trimStart().startsWith(cleanPrefix)
        }

        val newLines = lines.map { line ->
            if (allHavePrefix) {
                val trimmed = line.trimStart()
                if (trimmed.startsWith(cleanPrefix)) {
                    val idx = line.indexOf(cleanPrefix)
                    line.removeRange(idx, idx + cleanPrefix.length).trimStart(' ')
                } else line
            } else {
                if (line.startsWith("# ") || line.startsWith("## ") || line.startsWith("### ")) {
                    linePrefix + line.replaceFirst(Regex("^#+\\s*"), "")
                } else {
                    linePrefix + line
                }
            }
        }

        val newBlock = newLines.joinToString("\n")
        val newText = text.substring(0, lineStart) + newBlock + text.substring(rawLineEnd)

        val lengthDiff = newBlock.length - targetBlock.length
        val newEnd = (end + lengthDiff).coerceIn(0, newText.length)
        val newStart = lineStart.coerceIn(0, newText.length)

        return value.copy(
            text = newText,
            selection = TextRange(newStart, newEnd)
        )
    }

    fun applyLinkFormatting(value: TextFieldValue): TextFieldValue {
        val text = value.text
        val selection = value.selection
        val start = selection.min
        val end = selection.max

        if (start == end) {
            val template = "[link](https://)"
            val newText = text.substring(0, start) + template + text.substring(end)
            val linkTextStart = start + 1
            val linkTextEnd = start + 5
            return value.copy(
                text = newText,
                selection = TextRange(linkTextStart, linkTextEnd)
            )
        } else {
            val selectedText = text.substring(start, end)
            val wrapped = "[$selectedText](https://)"
            val newText = text.substring(0, start) + wrapped + text.substring(end)
            val urlStart = start + selectedText.length + 3
            val urlEnd = urlStart + 8
            return value.copy(
                text = newText,
                selection = TextRange(urlStart, urlEnd)
            )
        }
    }
}

/**
 * Enhanced Note textarea field with floating Markdown selection toolbar and live preview mode.
 * The formatting toolbar dynamically appears when text is selected within the textarea field.
 */
@Composable
fun MarkdownNoteTextField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholderText: String = "Write your note here...",
    enabled: Boolean = true,
    minHeight: Int = 160
) {
    var isPreviewMode by remember { mutableStateOf(false) }
    var forceShowToolbar by remember { mutableStateOf(false) }

    var textFieldValue by remember(value) {
        mutableStateOf(
            TextFieldValue(
                text = value,
                selection = TextRange(value.length)
            )
        )
    }

    LaunchedEffect(value) {
        if (value != textFieldValue.text) {
            textFieldValue = textFieldValue.copy(text = value)
        }
    }

    val selection = textFieldValue.selection
    val isTextSelected = !selection.collapsed && selection.length > 0
    val showToolbar = (isTextSelected || forceShowToolbar) && !isPreviewMode && enabled

    Column(modifier = modifier) {
        // Mode switch header (Edit | Preview & Toolbar Toggle)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = 6.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = if (isTextSelected) "Markdown formatting selection" else "Markdown enabled",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (isTextSelected) BrandLight else Slate500
                )
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                IconButton(
                    onClick = { forceShowToolbar = !forceShowToolbar },
                    modifier = Modifier.size(28.dp)
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.TextSnippet,
                        contentDescription = "Toggle formatting bar",
                        tint = if (forceShowToolbar || isTextSelected) BrandLight else Slate400,
                        modifier = Modifier.size(16.dp)
                    )
                }

                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(Base700)
                        .padding(2.dp)
                ) {
                    ModeTabButton(
                        text = "Edit",
                        icon = Icons.Default.Edit,
                        selected = !isPreviewMode,
                        onClick = { isPreviewMode = false }
                    )
                    ModeTabButton(
                        text = "Preview",
                        icon = Icons.Default.Visibility,
                        selected = isPreviewMode,
                        onClick = { isPreviewMode = true }
                    )
                }
            }
        }

        // Markdown Formatting Toolbar (Appears on selection or toggle)
        AnimatedVisibility(
            visible = showToolbar,
            enter = fadeIn() + expandVertically(),
            exit = fadeOut() + shrinkVertically()
        ) {
            MarkdownFormattingToolbar(
                onApplyFormat = { action ->
                    val updated = action(textFieldValue)
                    textFieldValue = updated
                    onValueChange(updated.text)
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 8.dp)
            )
        }

        // Main Textarea or Rendered Preview
        if (isPreviewMode) {
            val previewScrollState = rememberScrollState()
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = minHeight.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(Base700)
                    .border(1.dp, Base600, RoundedCornerShape(8.dp))
                    .padding(12.dp)
                    .verticalScroll(previewScrollState)
                    .themedVerticalScrollbar(previewScrollState)
            ) {
                if (value.isBlank()) {
                    Text("Nothing to preview yet.", fontSize = 14.sp, color = Slate500)
                } else {
                    MarkdownPreview(
                        content = value,
                        onContentChange = onValueChange
                    )
                }
            }
        } else {
            OutlinedTextField(
                value = textFieldValue,
                onValueChange = { newValue ->
                    textFieldValue = newValue
                    if (newValue.text != value) {
                        onValueChange(newValue.text)
                    }
                },
                enabled = enabled,
                placeholder = { Text(placeholderText, color = Slate500) },
                textStyle = LocalTextStyle.current.copy(fontSize = 14.sp, color = Slate200),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = Base700,
                    unfocusedContainerColor = Base700.copy(alpha = 0.5f),
                    focusedBorderColor = Brand,
                    unfocusedBorderColor = Base600,
                    cursorColor = Brand
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = minHeight.dp)
            )
        }
    }
}

@Composable
private fun MarkdownFormattingToolbar(
    onApplyFormat: ((TextFieldValue) -> TextFieldValue) -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        color = Base700,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, Brand.copy(alpha = 0.5f)),
        modifier = modifier
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 6.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            ToolbarIconButton(
                icon = Icons.Default.FormatBold,
                tooltip = "Bold (**text**)",
                onClick = { onApplyFormat { MarkdownFormatting.applyInlineFormatting(it, "**") } }
            )
            ToolbarIconButton(
                icon = Icons.Default.FormatItalic,
                tooltip = "Italic (*text*)",
                onClick = { onApplyFormat { MarkdownFormatting.applyInlineFormatting(it, "*") } }
            )
            ToolbarIconButton(
                icon = Icons.Default.FormatStrikethrough,
                tooltip = "Strikethrough (~~text~~)",
                onClick = { onApplyFormat { MarkdownFormatting.applyInlineFormatting(it, "~~") } }
            )
            ToolbarIconButton(
                icon = Icons.Default.Code,
                tooltip = "Inline Code (`code`)",
                onClick = { onApplyFormat { MarkdownFormatting.applyInlineFormatting(it, "`") } }
            )

            ToolbarDivider()

            ToolbarTextButton(
                text = "H1",
                tooltip = "Heading 1 (#)",
                onClick = { onApplyFormat { MarkdownFormatting.applyLinePrefix(it, "# ") } }
            )
            ToolbarTextButton(
                text = "H2",
                tooltip = "Heading 2 (##)",
                onClick = { onApplyFormat { MarkdownFormatting.applyLinePrefix(it, "## ") } }
            )
            ToolbarTextButton(
                text = "H3",
                tooltip = "Heading 3 (###)",
                onClick = { onApplyFormat { MarkdownFormatting.applyLinePrefix(it, "### ") } }
            )

            ToolbarDivider()

            ToolbarIconButton(
                icon = Icons.AutoMirrored.Filled.FormatListBulleted,
                tooltip = "Bullet List (-)",
                onClick = { onApplyFormat { MarkdownFormatting.applyLinePrefix(it, "- ") } }
            )
            ToolbarIconButton(
                icon = Icons.Default.FormatListNumbered,
                tooltip = "Numbered List (1.)",
                onClick = { onApplyFormat { MarkdownFormatting.applyLinePrefix(it, "1. ") } }
            )
            ToolbarIconButton(
                icon = Icons.Default.CheckBox,
                tooltip = "Task List (- [ ])",
                onClick = { onApplyFormat { MarkdownFormatting.applyLinePrefix(it, "- [ ] ") } }
            )
            ToolbarIconButton(
                icon = Icons.Default.FormatQuote,
                tooltip = "Quote (>)",
                onClick = { onApplyFormat { MarkdownFormatting.applyLinePrefix(it, "> ") } }
            )

            ToolbarDivider()

            ToolbarIconButton(
                icon = Icons.Default.Link,
                tooltip = "Link ([text](url))",
                onClick = { onApplyFormat { MarkdownFormatting.applyLinkFormatting(it) } }
            )
        }
    }
}

@Composable
fun MarkdownPreview(
    content: String,
    onContentChange: ((String) -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val lines = content.lines()
    var inCodeBlock by remember { mutableStateOf(false) }
    val codeBlockLines = remember { mutableStateListOf<String>() }

    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        var lineIndex = 0
        while (lineIndex < lines.size) {
            val line = lines[lineIndex]

            if (line.trim().startsWith("```")) {
                if (inCodeBlock) {
                    val codeText = codeBlockLines.joinToString("\n")
                    CodeBlockView(code = codeText)
                    codeBlockLines.clear()
                    inCodeBlock = false
                } else {
                    inCodeBlock = true
                }
                lineIndex++
                continue
            }

            if (inCodeBlock) {
                codeBlockLines.add(line)
                lineIndex++
                continue
            }

            when {
                line.startsWith("# ") -> {
                    Text(
                        text = line.removePrefix("# "),
                        fontSize = 22.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = Slate100,
                        modifier = Modifier.padding(top = 4.dp, bottom = 2.dp)
                    )
                }
                line.startsWith("## ") -> {
                    Text(
                        text = line.removePrefix("## "),
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Bold,
                        color = BrandLight,
                        modifier = Modifier.padding(top = 4.dp, bottom = 2.dp)
                    )
                }
                line.startsWith("### ") -> {
                    Text(
                        text = line.removePrefix("### "),
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Slate200,
                        modifier = Modifier.padding(top = 2.dp)
                    )
                }
                line.startsWith("> ") -> {
                    QuoteBlockView(text = line.removePrefix("> "))
                }
                line.startsWith("- [ ] ") || line.startsWith("- [x] ") || line.startsWith("- [X] ") -> {
                    val isChecked = line.startsWith("- [x] ") || line.startsWith("- [X] ")
                    val taskText = line.substring(6)
                    val currentIdx = lineIndex
                    TaskRowView(
                        text = taskText,
                        checked = isChecked,
                        onCheckedChange = { newChecked ->
                            onContentChange?.let { update ->
                                val updatedLines = lines.toMutableList()
                                val newPrefix = if (newChecked) "- [x] " else "- [ ] "
                                updatedLines[currentIdx] = newPrefix + taskText
                                update(updatedLines.joinToString("\n"))
                            }
                        }
                    )
                }
                line.startsWith("- ") || line.startsWith("* ") -> {
                    val itemText = line.substring(2)
                    Row(Modifier.padding(start = 8.dp)) {
                        Text("• ", color = BrandLight, fontWeight = FontWeight.Bold)
                        Text(
                            text = buildMarkdownAnnotatedString(itemText),
                            fontSize = 14.sp,
                            color = Slate200
                        )
                    }
                }
                Regex("^\\d+\\.\\s+.*").matches(line) -> {
                    val dotIdx = line.indexOf(". ")
                    val numPrefix = line.substring(0, dotIdx + 2)
                    val itemText = line.substring(dotIdx + 2)
                    Row(Modifier.padding(start = 8.dp)) {
                        Text(numPrefix, color = BrandLight, fontWeight = FontWeight.SemiBold)
                        Text(
                            text = buildMarkdownAnnotatedString(itemText),
                            fontSize = 14.sp,
                            color = Slate200
                        )
                    }
                }
                line.isBlank() -> {
                    Spacer(Modifier.height(4.dp))
                }
                else -> {
                    Text(
                        text = buildMarkdownAnnotatedString(line),
                        fontSize = 14.sp,
                        color = Slate200,
                        lineHeight = 20.sp
                    )
                }
            }
            lineIndex++
        }

        if (inCodeBlock && codeBlockLines.isNotEmpty()) {
            CodeBlockView(code = codeBlockLines.joinToString("\n"))
        }
    }
}

@Composable
private fun QuoteBlockView(text: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 2.dp)
            .clip(RoundedCornerShape(4.dp))
            .background(Base800)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier
                .width(3.dp)
                .height(20.dp)
                .background(Brand)
        )
        Spacer(Modifier.width(8.dp))
        Text(
            text = buildMarkdownAnnotatedString(text),
            fontSize = 13.sp,
            fontStyle = FontStyle.Italic,
            color = Slate300
        )
    }
}

@Composable
private fun CodeBlockView(code: String) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(6.dp))
            .background(Base900)
            .border(1.dp, Base600, RoundedCornerShape(6.dp))
            .padding(10.dp)
    ) {
        Text(
            text = code,
            fontSize = 12.sp,
            fontFamily = FontFamily.Monospace,
            color = Slate200
        )
    }
}

@Composable
private fun TaskRowView(
    text: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onCheckedChange(!checked) }
            .padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Checkbox(
            checked = checked,
            onCheckedChange = onCheckedChange,
            colors = CheckboxDefaults.colors(
                checkedColor = Brand,
                uncheckedColor = Slate500,
                checkmarkColor = OnBrand
            ),
            modifier = Modifier
                .size(28.dp)
                .padding(end = 4.dp)
        )
        Text(
            text = buildMarkdownAnnotatedString(text),
            fontSize = 14.sp,
            color = if (checked) Slate500 else Slate200,
            textDecoration = if (checked) TextDecoration.LineThrough else null
        )
    }
}

@Composable
private fun ToolbarIconButton(
    icon: ImageVector,
    tooltip: String,
    onClick: () -> Unit
) {
    Box(
        modifier = Modifier
            .size(32.dp)
            .clip(RoundedCornerShape(6.dp))
            .background(Base600)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = icon,
            contentDescription = tooltip,
            tint = Slate100,
            modifier = Modifier.size(18.dp)
        )
    }
}

@Composable
private fun ToolbarTextButton(
    text: String,
    tooltip: String,
    onClick: () -> Unit
) {
    Box(
        modifier = Modifier
            .height(32.dp)
            .padding(horizontal = 2.dp)
            .clip(RoundedCornerShape(6.dp))
            .background(Base600)
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = text,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            color = Slate100
        )
    }
}

@Composable
private fun ToolbarDivider() {
    Box(
        modifier = Modifier
            .width(1.dp)
            .height(20.dp)
            .background(Base600)
    )
}

@Composable
private fun ModeTabButton(
    text: String,
    icon: ImageVector,
    selected: Boolean,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(4.dp))
            .background(if (selected) Brand else Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = if (selected) OnBrand else Slate400,
            modifier = Modifier.size(14.dp)
        )
        Spacer(Modifier.width(4.dp))
        Text(
            text = text,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (selected) OnBrand else Slate400
        )
    }
}

fun buildMarkdownAnnotatedString(rawText: String): AnnotatedString {
    return buildAnnotatedString {
        var i = 0
        val len = rawText.length
        while (i < len) {
            if (rawText.startsWith("**", i) && i + 2 < len) {
                val end = rawText.indexOf("**", i + 2)
                if (end != -1) {
                    val content = rawText.substring(i + 2, end)
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = Slate100)) {
                        append(content)
                    }
                    i = end + 2
                    continue
                }
            }
            if (rawText.startsWith("~~", i) && i + 2 < len) {
                val end = rawText.indexOf("~~", i + 2)
                if (end != -1) {
                    val content = rawText.substring(i + 2, end)
                    withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough, color = Slate400)) {
                        append(content)
                    }
                    i = end + 2
                    continue
                }
            }
            if (rawText[i] == '*' && i + 1 < len) {
                val end = rawText.indexOf('*', i + 1)
                if (end != -1 && end > i + 1) {
                    val content = rawText.substring(i + 1, end)
                    withStyle(SpanStyle(fontStyle = FontStyle.Italic, color = Slate200)) {
                        append(content)
                    }
                    i = end + 1
                    continue
                }
            }
            if (rawText[i] == '`' && i + 1 < len) {
                val end = rawText.indexOf('`', i + 1)
                if (end != -1 && end > i + 1) {
                    val content = rawText.substring(i + 1, end)
                    withStyle(
                        SpanStyle(
                            fontFamily = FontFamily.Monospace,
                            background = Base900,
                            color = BrandLight,
                            fontSize = 13.sp
                        )
                    ) {
                        append(" $content ")
                    }
                    i = end + 1
                    continue
                }
            }
            if (rawText[i] == '[') {
                val closingBracket = rawText.indexOf(']', i + 1)
                if (closingBracket != -1 && closingBracket + 1 < len && rawText[closingBracket + 1] == '(') {
                    val closingParen = rawText.indexOf(')', closingBracket + 2)
                    if (closingParen != -1) {
                        val label = rawText.substring(i + 1, closingBracket)
                        withStyle(SpanStyle(color = BrandLight, textDecoration = TextDecoration.Underline)) {
                            append(label)
                        }
                        i = closingParen + 1
                        continue
                    }
                }
            }

            append(rawText[i])
            i++
        }
    }
}
