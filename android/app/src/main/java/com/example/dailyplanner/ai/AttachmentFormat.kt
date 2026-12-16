package com.example.dailyplanner.ai

/** A text file attached to an outgoing chat message. */
data class AiAttachment(
    val name: String,
    val content: String
)

/** A user message split back into its attached file names and typed text. */
data class ParsedUserMessage(
    val attachmentNames: List<String>,
    val text: String
)

/**
 * Inlines attached text files into the message content the model sees, using
 * bracketed markers so the chat bubble can render compact chips instead of the
 * full file body. [combine] and [parse] are inverses of each other.
 */
object AttachmentFormat {
    private const val START = "[Attached file: "
    private const val END = "[End of attached file: "

    fun combine(text: String, attachments: List<AiAttachment>): String {
        if (attachments.isEmpty()) return text
        val sb = StringBuilder()
        attachments.forEach { attachment ->
            val name = attachment.name.replace('\n', ' ')
            sb.append(START).append(name).append("]\n")
            sb.append(attachment.content.trim('\n')).append("\n")
            sb.append(END).append(name).append("]\n\n")
        }
        sb.append(text)
        return sb.toString()
    }

    fun parse(content: String): ParsedUserMessage {
        val names = mutableListOf<String>()
        val text = StringBuilder()
        val lines = content.lines()
        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            if (line.startsWith(START) && line.endsWith("]")) {
                val name = line.removePrefix(START).removeSuffix("]")
                var j = i + 1
                var closed = false
                while (j < lines.size) {
                    if (lines[j].startsWith(END)) {
                        closed = true
                        j++
                        break
                    }
                    j++
                }
                if (closed) {
                    names.add(name)
                    i = j
                    continue
                }
            }
            text.appendLine(line)
            i++
        }
        return ParsedUserMessage(names, text.toString().trim())
    }
}
