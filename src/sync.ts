import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createServer, Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { Database } from 'node-sqlite3-wasm';

// Only fields shared by both schemas. Never replace a note: that would erase
// desktop-only folder, board and archive information.
const tables = {
  links: ['id','url','name','http_status','last_check','created_at','updated_at','pinned','position'],
  notes: ['id','name','content','created_at','updated_at'],
};
// Keep this stable so the firewall needs only one inbound TCP rule.
const syncPort = 31473;
const limit = 16 * 1024 * 1024;
const invalid = 'Incompatible sync data.';

export function mergePlanner(db: Database, userId: string, username: string, incoming: any): string {
  if (incoming?.username !== username) throw Error('Sign in with the same username on both devices.');
  const result: Record<string, unknown> = {username};
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [table, fields] of Object.entries(tables)) {
      const rows = incoming[table];
      if (!Array.isArray(rows)) throw Error(invalid);
      const columns = fields.join(',');
      const updates = fields.slice(1).map(f => `${f}=excluded.${f}`).join(',');
      const sql = `INSERT INTO ${table}(user_id,${columns}) VALUES (?,${fields.map(() => '?')})
        ON CONFLICT(id) DO UPDATE SET ${updates}
        WHERE user_id=excluded.user_id AND updated_at < excluded.updated_at`;
      for (const row of rows) {
        const values = fields.map(f => {
          const v = row[f];
          if (v === null && table === 'links' && ['name','last_check','http_status'].includes(f)) return null;
          if (['http_status','pinned','position'].includes(f) ? !Number.isSafeInteger(v) : typeof v !== 'string') throw Error(invalid);
          return v;
        });
        if (!row.id || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row.updated_at)) throw Error(invalid);
        if (table === 'links' && !['http:', 'https:'].includes(new URL(row.url).protocol)) throw Error(invalid);
        db.run(sql, [userId, ...values]);
        if (!db.get(`SELECT 1 FROM ${table} WHERE id=? AND user_id=?`, [row.id,userId])) throw Error('Record belongs to another account.');
      }
      result[table] = db.all(`SELECT ${columns} FROM ${table} WHERE user_id=?`, [userId]);
    }
    const json = JSON.stringify(result);
    if (Buffer.byteLength(json) + 28 > limit) throw Error('Merged data exceeds 16 MiB.');
    db.exec('COMMIT');
    return json;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// One authenticated upload, merged response and commit receipt. A failed
// receipt is not a distributed rollback: repeating the union is safe.
export function syncOnce(merge: (input: unknown) => string, display: (codes: string[], signal: AbortSignal) => Promise<void>) {
  const hosts = Object.values(networkInterfaces()).flat().filter(a => a?.family === 'IPv4' && !a.internal);
  if (!hosts.length) throw Error('Connect to a local network first.');
  const key = randomBytes(16);
  const abort = new AbortController();
  return new Promise<void>((resolve, reject) => {
    let peer: Socket | undefined;
    let uploaded = false;
    const timer = setTimeout(() => finish('Sync expired.'), 180000);
    function finish(error?: string) {
      if (abort.signal.aborted) return;
      clearTimeout(timer);
      abort.abort();
      server.close();
      peer?.destroy();
      if (error) reject(Error(uploaded ? 'Desktop merged. Android not confirmed; sync again.' : error));
      else resolve();
    }
    const server = createServer(socket => {
      if (peer) return socket.destroy();
      peer = socket;
      socket.setTimeout(30000, () => socket.destroy());
      socket.on('error', () => socket.destroy());
      socket.on('close', () => {
        peer = undefined;
        if (uploaded) finish('Disconnected.');
      });
      let header = Buffer.alloc(4), body = Buffer.alloc(0), used = 0;
      socket.on('data', chunk => {
        try {
          if (!body.length) {
            const n = chunk.copy(header, used);
            used += n;
            if (used < 4) return;
            chunk = chunk.subarray(n);
            const size = header.readUInt32BE();
            if (size < 28 || size > limit) return socket.destroy();
            body = Buffer.alloc(size);
            used = 0;
          }
          if (used + chunk.length > body.length) return socket.destroy();
          used += chunk.copy(body, used);
          if (used !== body.length) return;
          const decrypt = createDecipheriv('aes-128-gcm', key, body.subarray(0,12));
          decrypt.setAAD(Buffer.from(uploaded ? 'ack' : 'upload'));
          decrypt.setAuthTag(body.subarray(-16));
          const plain = Buffer.concat([decrypt.update(body.subarray(12,-16)),decrypt.final()]).toString();
          if (uploaded) return finish(plain === 'ok' ? undefined : 'Not confirmed.');
          let response: string;
          try { response = merge(JSON.parse(plain)); }
          catch (e) { return finish(e instanceof Error ? e.message : invalid); }
          uploaded = true;
          const iv = randomBytes(12);
          const encrypt = createCipheriv('aes-128-gcm', key, iv);
          encrypt.setAAD(Buffer.from('download'));
          const packet = Buffer.concat([iv,encrypt.update(response),encrypt.final(),encrypt.getAuthTag()]);
          header.writeUInt32BE(packet.length);
          socket.write(Buffer.concat([header,packet]));
          body = Buffer.alloc(0);
          used = 0;
        } catch { socket.destroy(); }
      });
    });
    server.on('error', (e: NodeJS.ErrnoException) => finish(e.code === 'EADDRINUSE'
      ? `Sync port ${syncPort} is already in use. Close the other listener and retry.`
      : e.message));
    server.listen(syncPort, '0.0.0.0', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return finish('No network address.');
      const codes = hosts.map(a => `${a!.address}:${address.port}:${key.toString('base64url')}`);
      display(codes, abort.signal).then(() => finish('Sync cancelled.'), () => finish('Cannot display pairing code.'));
    });
  });
}
