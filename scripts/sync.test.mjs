// Run with node --test scripts/sync.test.mjs (Node 22.18+).
import test from 'node:test';
import assert from 'node:assert/strict';
import sqlite from 'node-sqlite3-wasm';
import { mergePlanner, syncOnce } from '../src/sync.ts';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { connect } from 'node:net';

test('merge is account scoped, transactional and repeatable', t => {
  const db = new sqlite.Database(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE links(id TEXT PRIMARY KEY,user_id,url,name,http_status,last_check,created_at,updated_at,pinned,position);
    CREATE TABLE notes(id TEXT PRIMARY KEY,user_id,name,content,created_at,updated_at,folder_id);
    INSERT INTO notes VALUES ('a','desktop','A','old','x','2024-01-01 00:00:00','folder'),
      ('b','desktop','B','local','x','2026-01-01 00:00:00',null),('private','other','C','secret','x','x',null)`);
  const now = '2025-01-01 00:00:00';
  const note = {content:'mobile',name:'A',created_at:now,updated_at:now};
  const input = {username:'user', links:[{id:'l',url:'https://example.org',name:null,http_status:null,last_check:null,created_at:now,updated_at:now,pinned:1,position:0}],
    notes:['a','b','c'].map(id => ({...note,id}))};
  const merge = () => JSON.parse(mergePlanner(db,'desktop','user',input));
  input.notes.push({...note,id:'private'});
  assert.throws(merge, /another account/);
  assert.equal(db.all('SELECT * FROM links').length, 0);
  input.notes.pop();
  const data = merge();
  assert.deepEqual(merge(),data);
  assert.deepEqual(data.links,input.links);
  assert.deepEqual(Object.fromEntries(data.notes.map(n => [n.id,n.content])),{a:'mobile',b:'local',c:'mobile'});
  assert.equal(db.get("SELECT folder_id FROM notes WHERE id='a'").folder_id,'folder');
});

test('encrypted pairing round trip including Android commit receipt', {timeout:5000}, async () => {
  let pair;
  const ready = new Promise(resolve => { pair = resolve; });
  const done = syncOnce(input => JSON.stringify({...input, merged:true}), ([code],signal) => {
    pair(code);
    return new Promise(resolve => signal.addEventListener('abort',resolve));
  });
  const [,port,secret] = (await ready).split(':');
  assert.equal(port, '31473');
  const key = Buffer.from(secret,'base64url');
  const socket = connect(Number(port),'127.0.0.1');
  function send(label,text) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-128-gcm',key,iv);
    cipher.setAAD(Buffer.from(label));
    const data = Buffer.concat([iv,cipher.update(text),cipher.final(),cipher.getAuthTag()]);
    const header = Buffer.alloc(4);
    header.writeUInt32BE(data.length);
    socket.write(header);
    socket.write(data);
  }
  send('upload',JSON.stringify({name:'日'}));
  let bytes = Buffer.alloc(0);
  for await (const chunk of socket) {
    bytes = Buffer.concat([bytes,chunk]);
    if (bytes.length < 4 || bytes.length < 4 + bytes.readUInt32BE()) continue;
    const decipher = createDecipheriv('aes-128-gcm',key,bytes.subarray(4,16));
    decipher.setAAD(Buffer.from('download'));
    decipher.setAuthTag(bytes.subarray(-16));
    const plain = Buffer.concat([decipher.update(bytes.subarray(16,-16)),decipher.final()]);
    assert.deepEqual(JSON.parse(plain),{name:'日',merged:true});
    send('ack','ok');
  }
  await done;
});
