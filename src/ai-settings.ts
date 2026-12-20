import { app, safeStorage } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { AI_MODEL_DEFAULT, type AiSettings } from './types';

/**
 * Persisted DeepSeek AI settings.
 *
 * Mirrors the Android app's DataStore-backed `AiSettingsStore`. The API key is
 * encrypted with Electron's `safeStorage` before it is written to disk; every
 * other field is plain but benign. When safeStorage is unavailable (e.g. a
 * Linux machine without a keyring) the key is stored base64-encoded instead so
 * the feature still works — with a warning that it is not encrypted.
 */
interface AiSettingsFile {
  /** Encrypted API key as `iv:ciphertext`, or base64 plaintext fallback. */
  apiKeyEncrypted: string | null;
  model: string;
  temperature: number;
  readOnly: boolean;
}

function settingsPath(): string {
  return path.join(app.getPath('userData'), 'ai-settings.json');
}

function readFile(): AiSettingsFile {
  const fallback: AiSettingsFile = {
    apiKeyEncrypted: null,
    model: AI_MODEL_DEFAULT,
    temperature: 0.7,
    readOnly: false,
  };
  try {
    const raw = fs.readFileSync(settingsPath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<AiSettingsFile> | null;
    if (!parsed) return fallback;
    return {
      apiKeyEncrypted:
        typeof parsed.apiKeyEncrypted === 'string' ? parsed.apiKeyEncrypted : null,
      model: typeof parsed.model === 'string' ? parsed.model : AI_MODEL_DEFAULT,
      temperature:
        typeof parsed.temperature === 'number' && Number.isFinite(parsed.temperature)
          ? parsed.temperature
          : 0.7,
      readOnly: parsed.readOnly === true,
    };
  } catch {
    return fallback;
  }
}

function writeFile(data: AiSettingsFile): void {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist AI settings:', err);
  }
}

function encryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function encryptKey(plaintext: string): string {
  if (encryptionAvailable()) {
    return safeStorage.encryptString(plaintext).toString('base64');
  }
  return `plain:${Buffer.from(plaintext, 'utf8').toString('base64')}`;
}

function decryptKey(stored: string): string {
  if (stored.startsWith('plain:')) {
    return Buffer.from(stored.slice('plain:'.length), 'base64').toString('utf8');
  }
  if (encryptionAvailable()) {
    return safeStorage.decryptString(Buffer.from(stored, 'base64'));
  }
  // The key was encrypted with safeStorage but it is no longer available;
  // return empty so the user re-enters it rather than leaking a bad value.
  return '';
}

/** Loads the full AI settings, decrypting the API key. */
export function getAiSettings(): AiSettings {
  const data = readFile();
  return {
    apiKey: data.apiKeyEncrypted ? decryptKey(data.apiKeyEncrypted) : '',
    model: data.model,
    temperature: data.temperature,
    readOnly: data.readOnly,
  };
}

export function saveAiApiKey(apiKey: string): void {
  const trimmed = apiKey.trim();
  const data = readFile();
  data.apiKeyEncrypted = trimmed === '' ? null : encryptKey(trimmed);
  writeFile(data);
}

export function saveAiModel(model: string): void {
  const data = readFile();
  data.model = model;
  writeFile(data);
}

export function saveAiTemperature(temperature: number): void {
  const data = readFile();
  data.temperature = Number.isFinite(temperature) ? temperature : 0.7;
  writeFile(data);
}

export function saveAiReadOnly(readOnly: boolean): void {
  const data = readFile();
  data.readOnly = readOnly;
  writeFile(data);
}
