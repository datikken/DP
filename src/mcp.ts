import { app } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { randomUUID } from 'node:crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { McpServerConfig, McpServerDeleteResult, McpServerSaveResult, McpTestResult } from './types';

/**
 * A minimal Model Context Protocol (MCP) client, implemented against the
 * JSON-RPC 2.0 wire protocol so both apps can talk to "any" MCP server.
 *
 * Supported transports:
 *  - `stdio`  — launch a local command (`npx`, `uvx`, …) and speak newline-
 *               delimited JSON-RPC over stdin/stdout.
 *  - `http`   — the streamable-HTTP transport: POST JSON-RPC to a URL and
 *               parse either a plain JSON or an SSE response.
 *
 * The client performs the standard handshake (initialize → initialized →
 * tools/list) and exposes those tools to the agent loop (see `ai.ts`).
 */

const PROTOCOL_VERSION = '2024-11-05';
const CLIENT_NAME = 'DailyPlanner';
const CLIENT_VERSION = '1.0.1';

const INIT_TIMEOUT_MS = 30_000;
const LIST_TIMEOUT_MS = 30_000;
const CALL_TIMEOUT_MS = 120_000;

// ---------------------------------------------------------------------------
// Wire types
// ---------------------------------------------------------------------------

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: unknown;
}

interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** A tool advertised by an MCP server (`tools/list`). */
export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** Result of a successful `tools/call`. */
interface McpCallResult {
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
  structuredContent?: unknown;
}

// ---------------------------------------------------------------------------
// Transports
// ---------------------------------------------------------------------------

interface McpTransport {
  request(method: string, params?: unknown, timeoutMs?: number): Promise<unknown>;
  notify(method: string, params?: unknown): void | Promise<void>;
  close(): void;
}

// ---- HTTP ----

function httpPost(
  url: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<{ status: number; headers: IncomingMessage['headers']; body: string }> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Invalid server URL.'));
      return;
    }
    const isHttps = parsed.protocol === 'https:';
    const requestFn = isHttps ? httpsRequest : httpRequest;

    const req = requestFn(
      {
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'Content-Length': Buffer.byteLength(body),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('MCP request timed out.')));
    req.write(body);
    req.end();
  });
}

/** Reads a response header case-insensitively (node lowercases incoming names). */
function readHeader(headers: IncomingMessage['headers'], name: string): string | undefined {
  const value = headers[name.toLowerCase()];
  if (Array.isArray(value)) return value[0];
  return value;
}

/** Parses one SSE stream body into every JSON-RPC response it carried. */
function parseSse(body: string): JsonRpcResponse[] {
  const out: JsonRpcResponse[] = [];
  let data = '';
  const push = (payload: string) => {
    if (payload === '') return;
    try {
      const obj = JSON.parse(payload) as JsonRpcResponse;
      if (obj && obj.jsonrpc === '2.0' && ('result' in obj || 'error' in obj)) {
        out.push(obj);
      }
    } catch {
      /* a progress/notification payload that is not a response — ignore */
    }
  };
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      data += line.slice(5).trimStart();
      continue;
    }
    if (line === '') {
      push(data);
      data = '';
    }
  }
  push(data);
  return out;
}

function parseHttpResponse(body: string, id: number): JsonRpcResponse {
  const trimmed = body.trim();
  if (trimmed.includes('data:')) {
    const responses = parseSse(trimmed);
    const match = responses.find((r) => r.id === id) ?? responses[responses.length - 1];
    if (match) return match;
  }
  try {
    return JSON.parse(trimmed) as JsonRpcResponse;
  } catch {
    /* fall through to a useful error */
  }
  throw new Error(`Unexpected MCP response: ${trimmed.slice(0, 200)}`);
}

class HttpTransport implements McpTransport {
  private sessionId: string | null = null;
  private nextId = 1;

  constructor(private readonly config: McpServerConfig) {}

  async request(method: string, params?: unknown, timeoutMs = CALL_TIMEOUT_MS): Promise<unknown> {
    const id = this.nextId++;
    const payload: JsonRpcRequest = { jsonrpc: '2.0', id, method };
    if (params !== undefined) payload.params = params;

    const headers: Record<string, string> = { ...(this.config.headers ?? {}) };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;

    const res = await httpPost(this.config.url ?? '', JSON.stringify(payload), headers, timeoutMs);
    const session = readHeader(res.headers, 'mcp-session-id');
    if (session) this.sessionId = session;

    const response = parseHttpResponse(res.body, id);
    if (response.error) {
      throw new Error(response.error.message || 'MCP error.');
    }
    return response.result;
  }

  notify(method: string, params?: unknown): Promise<void> {
    const payload: JsonRpcNotification = { jsonrpc: '2.0', method };
    if (params !== undefined) payload.params = params;
    const headers: Record<string, string> = { ...(this.config.headers ?? {}) };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
    return httpPost(this.config.url ?? '', JSON.stringify(payload), headers, 15_000)
      .then(() => undefined)
      .catch(() => undefined);
  }

  close(): void {
    this.sessionId = null;
  }
}

// ---- stdio ----

class StdioTransport implements McpTransport {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private nextId = 1;
  private buffer = '';
  private closed = false;
  private stderrTail = '';

  constructor(config: McpServerConfig) {
    const env = { ...process.env, ...(config.env ?? {}) };
    const useShell = process.platform === 'win32';
    this.child = spawn(config.command ?? '', config.args ?? [], {
      env,
      shell: useShell,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    }) as ChildProcessWithoutNullStreams;

    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => this.onData(chunk));
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2000);
    });
    this.child.on('error', (err) => this.failAll(err));
    this.child.on('exit', (code, signal) => {
      this.closed = true;
      const tail = this.stderrTail.trim();
      this.failAll(
        new Error(
          `MCP server process exited (code ${code ?? '?'}, signal ${signal ?? 'none'}).` +
            (tail ? ` ${tail}` : '')
        )
      );
    });
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let idx: number;
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(idx + 1);
      if (line.trim() === '') continue;
      let message: JsonRpcResponse;
      try {
        message = JSON.parse(line) as JsonRpcResponse;
      } catch {
        continue;
      }
      if (message.id !== undefined && this.pending.has(message.id)) {
        const entry = this.pending.get(message.id);
        if (!entry) continue;
        this.pending.delete(message.id);
        clearTimeout(entry.timer);
        if (message.error) entry.reject(new Error(message.error.message || 'MCP error.'));
        else entry.resolve(message.result);
      }
    }
  }

  private failAll(err: Error): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  request(method: string, params?: unknown, timeoutMs = CALL_TIMEOUT_MS): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error('MCP server is not running.'));
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });

      const payload: JsonRpcRequest = { jsonrpc: '2.0', id, method };
      if (params !== undefined) payload.params = params;
      try {
        this.child.stdin.write(JSON.stringify(payload) + '\n');
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error('Failed to write to the MCP server.'));
      }
    });
  }

  notify(method: string, params?: unknown): void {
    const payload: JsonRpcNotification = { jsonrpc: '2.0', method };
    if (params !== undefined) payload.params = params;
    try {
      this.child.stdin.write(JSON.stringify(payload) + '\n');
    } catch {
      /* ignore */
    }
  }

  close(): void {
    try {
      this.child.kill();
    } catch {
      /* already gone */
    }
  }
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function serversPath(): string {
  return path.join(app.getPath('userData'), 'mcp-servers.json');
}

/** Reads the saved server list (empty array on any failure). */
export function listMcpServers(): McpServerConfig[] {
  try {
    const raw = fs.readFileSync(serversPath(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is McpServerConfig => !!s && typeof s === 'object');
  } catch {
    return [];
  }
}

function writeServers(servers: McpServerConfig[]): void {
  try {
    fs.mkdirSync(path.dirname(serversPath()), { recursive: true });
    fs.writeFileSync(serversPath(), JSON.stringify(servers, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist MCP servers:', err);
  }
}

/** Normalises user input into a valid config, or returns an error string. */
function normalizeServer(input: Partial<McpServerConfig>): { ok: true; server: McpServerConfig } | { ok: false; error: string } {
  const name = String(input.name ?? '').trim();
  if (name === '') return { ok: false, error: 'A server name is required.' };

  const transport = input.transport === 'http' ? 'http' : 'stdio';
  const command = String(input.command ?? '').trim();
  const url = String(input.url ?? '').trim();
  const args = Array.isArray(input.args)
    ? input.args.map((a) => String(a)).filter((a) => a !== '')
    : [];
  const env = input.env && typeof input.env === 'object' ? input.env : undefined;
  const headers = input.headers && typeof input.headers === 'object' ? input.headers : undefined;

  if (transport === 'stdio' && command === '') {
    return { ok: false, error: 'A command is required for stdio servers.' };
  }
  if (transport === 'http') {
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, error: 'An http(s) URL is required for HTTP servers.' };
    }
  }

  const server: McpServerConfig = {
    id: String(input.id ?? '').trim() || randomUUID(),
    name,
    transport,
    command: transport === 'stdio' ? command : undefined,
    args: transport === 'stdio' ? args : undefined,
    env,
    url: transport === 'http' ? url : undefined,
    headers,
    readOnly: input.readOnly === true,
    enabled: input.enabled !== false,
  };
  return { ok: true, server };
}

export function upsertMcpServer(input: Partial<McpServerConfig>): McpServerSaveResult {
  const normalized = normalizeServer(input);
  if (!normalized.ok) return normalized;

  const servers = listMcpServers();
  const idx = servers.findIndex((s) => s.id === normalized.server.id);
  if (idx >= 0) servers[idx] = normalized.server;
  else servers.push(normalized.server);
  writeServers(servers);
  mcpManager.invalidate(normalized.server.id);
  return { ok: true, server: normalized.server };
}

export function deleteMcpServer(id: string): McpServerDeleteResult {
  const servers = listMcpServers().filter((s) => s.id !== id);
  writeServers(servers);
  mcpManager.invalidate(id);
  return { ok: true, id };
}

// ---------------------------------------------------------------------------
// Connection manager
// ---------------------------------------------------------------------------

interface McpSession {
  config: McpServerConfig;
  transport: McpTransport;
  tools: McpTool[];
}

/** Opens a transport and runs the MCP handshake (does not cache). */
async function connectServer(
  config: McpServerConfig
): Promise<{ ok: true; transport: McpTransport; tools: McpTool[]; serverInfo: unknown } | { ok: false; error: string }> {
  let transport: McpTransport | null = null;
  try {
    transport = config.transport === 'stdio' ? new StdioTransport(config) : new HttpTransport(config);
    const init = await transport.request(
      'initialize',
      {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: CLIENT_NAME, version: CLIENT_VERSION },
      },
      INIT_TIMEOUT_MS
    );
    await transport.notify('notifications/initialized');
    const list = (await transport.request('tools/list', {}, LIST_TIMEOUT_MS)) as {
      tools?: unknown;
    };
    const tools: McpTool[] = Array.isArray(list?.tools)
      ? (list.tools as Array<Record<string, unknown>>).map((t) => ({
          name: String(t.name ?? ''),
          description: String(t.description ?? ''),
          inputSchema:
            t.inputSchema && typeof t.inputSchema === 'object'
              ? (t.inputSchema as Record<string, unknown>)
              : { type: 'object', properties: {} },
        }))
      : [];
    return { ok: true, transport, tools, serverInfo: init };
  } catch (err) {
    transport?.close();
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

class McpManager {
  private readonly sessions = new Map<string, McpSession>();

  invalidate(id: string): void {
    const session = this.sessions.get(id);
    if (session) {
      session.transport.close();
      this.sessions.delete(id);
    }
  }

  private async ensureSession(
    config: McpServerConfig
  ): Promise<{ ok: true; session: McpSession } | { ok: false; error: string }> {
    const cached = this.sessions.get(config.id);
    if (cached) return { ok: true, session: cached };

    const connected = await connectServer(config);
    if (!connected.ok) return connected;

    const session: McpSession = {
      config,
      transport: connected.transport,
      tools: connected.tools,
    };
    this.sessions.set(config.id, session);
    return { ok: true, session };
  }

  async listTools(config: McpServerConfig): Promise<{ ok: true; tools: McpTool[] } | { ok: false; error: string }> {
    const ensured = await this.ensureSession(config);
    if (!ensured.ok) return ensured;
    return { ok: true, tools: ensured.session.tools };
  }

  async callTool(config: McpServerConfig, name: string, args: Record<string, unknown>): Promise<string> {
    const ensured = await this.ensureSession(config);
    if (!ensured.ok) return JSON.stringify({ error: ensured.error });
    try {
      const result = (await ensured.session.transport.request(
        'tools/call',
        { name, arguments: args },
        CALL_TIMEOUT_MS
      )) as McpCallResult;
      return formatCallResult(result);
    } catch (err) {
      // Drop the session so the next call reconnects (e.g. a crashed subprocess).
      ensured.session.transport.close();
      this.sessions.delete(config.id);
      return JSON.stringify({ error: err instanceof Error ? err.message : 'MCP tool call failed.' });
    }
  }
}

const mcpManager = new McpManager();

/** Shared connection manager used by the agent loop. */
export function getMcpManager(): McpManager {
  return mcpManager;
}

function formatCallResult(result: McpCallResult): string {
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text as string)
    .join('\n');

  if (result.isError) {
    return JSON.stringify({ error: text || 'MCP tool returned an error.' });
  }
  if (text !== '') return JSON.stringify({ content: text });
  if (result.structuredContent !== undefined) return JSON.stringify(result.structuredContent);
  return JSON.stringify(result);
}

// ---------------------------------------------------------------------------
// Connection test (used by the settings UI)
// ---------------------------------------------------------------------------

/** Connects to a server, lists its tools, then closes the connection. */
export async function testMcpServer(input: Partial<McpServerConfig>): Promise<McpTestResult> {
  const normalized = normalizeServer(input);
  if (!normalized.ok) return { ok: false, error: normalized.error };

  const connected = await connectServer(normalized.server);
  if (!connected.ok) return { ok: false, error: connected.error };
  connected.transport.close();

  const serverInfo = (connected.serverInfo ?? {}) as { serverInfo?: { name?: unknown; version?: unknown } };
  const info = serverInfo.serverInfo ?? {};
  return {
    ok: true,
    serverInfo: {
      name: typeof info.name === 'string' ? info.name : undefined,
      version: typeof info.version === 'string' ? info.version : undefined,
    },
    tools: connected.tools.map((t) => ({ name: t.name, description: t.description })),
  };
}
