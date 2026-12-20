import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'node:child_process';

/**
 * Local file reading for the AI assistant.
 *
 * Unlike `fetch_webpage` (which is limited to http(s) URLs), this lets the
 * assistant read a file the user points it at, from the main process where
 * `fs` access is available. Text files are returned directly; PDF files are
 * converted to text via `pdftotext` (poppler-utils) when available.
 */

export type FileReadOutcome =
  | { ok: true; path: string; name: string; text: string }
  | { ok: false; error: string };

const DEFAULT_MAX_CHARS = 20000;
/** Files larger than this (bytes) are read as text only up to this ceiling. */
const MAX_READ_BYTES = 4 * 1024 * 1024;

/** Converts a PDF to text via `pdftotext`, or null if it cannot be extracted. */
function extractPdfText(filePath: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'pdftotext',
      ['-layout', filePath, '-'],
      { timeout: 30000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        resolve(stdout);
      }
    );
  });
}

/** Expands a leading `~` and resolves the path against the current directory. */
function normalizePath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('~')) {
    const home = process.env.HOME ?? process.env.USERPROFILE ?? '';
    return path.resolve(home + trimmed.slice(1));
  }
  return path.resolve(trimmed);
}

/**
 * Reads a local file and returns its text. PDFs are extracted with
 * `pdftotext`; other binary files are rejected with a clear error.
 */
export async function readLocalFile(
  filePath: string,
  maxChars = DEFAULT_MAX_CHARS
): Promise<FileReadOutcome> {
  if (!filePath.trim()) {
    return { ok: false, error: 'A file path is required.' };
  }

  const resolved = normalizePath(filePath);

  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    return { ok: false, error: `File not found or not accessible: ${resolved}` };
  }
  if (stat.isDirectory()) {
    return { ok: false, error: `That path is a directory, not a file: ${resolved}` };
  }

  let buffer: Buffer;
  try {
    const fd = fs.openSync(resolved, 'r');
    try {
      const length = Math.min(stat.size, MAX_READ_BYTES);
      buffer = Buffer.alloc(length);
      const read = fs.readSync(fd, buffer, 0, length, 0);
      buffer = buffer.subarray(0, read);
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    return {
      ok: false,
      error: `Could not read file: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const limit = Math.max(1, Math.trunc(maxChars) || DEFAULT_MAX_CHARS);
  const name = path.basename(resolved);

  // PDF detection via the `%PDF-` magic bytes.
  if (buffer.length >= 5 && buffer.toString('latin1', 0, 5) === '%PDF-') {
    const text = await extractPdfText(resolved);
    if (text === null) {
      return {
        ok: false,
        error:
          'That is a PDF, but no PDF text extractor is available on this machine. ' +
          'Install poppler-utils (the `pdftotext` command) or paste the text directly.',
      };
    }
    if (text.trim() === '') {
      return { ok: false, error: 'No readable text was found in that PDF (it may be scanned images).' };
    }
    return { ok: true, path: resolved, name, text: text.slice(0, limit) };
  }

  // Reject other binary files (detected by a NUL byte in the first chunk).
  if (buffer.subarray(0, Math.min(buffer.length, 8000)).includes(0)) {
    return {
      ok: false,
      error: `That file appears to be binary (not text or PDF): ${resolved}`,
    };
  }

  const text = buffer.toString('utf8');
  return { ok: true, path: resolved, name, text: text.slice(0, limit) };
}
