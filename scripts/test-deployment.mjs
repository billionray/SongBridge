import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {unzipSync, strFromU8} from 'fflate';
import worker from '../dist/server/index.js';

const api = 'https://songbridge.example/api/playlist';
const invalid = await worker.fetch(new Request(api, {method:'POST', body:'{}'}));
assert.equal(invalid.status, 400);
assert.ok((await invalid.json()).error);
assert.equal((await worker.fetch(new Request(api))).status, 405);

for (const site of ['https://example.workers.dev', 'https://music.example']) {
  const download = await worker.fetch(new Request(site+'/downloads/songbridge-helper.zip'));
  const files = unzipSync(new Uint8Array(await download.arrayBuffer()));
  assert.equal(strFromU8(files['origins.mjs']), 'export const siteOrigins = '+JSON.stringify([site])+';\n');
  assert.ok(files['start.command'].length);
  for(const name of ['server.mjs','policy.mjs','preview.mjs','membership.mjs','platform-player.mjs','target-playlist.mjs','web.mjs','batch.mjs']){
    assert.equal(strFromU8(files[name]),await readFile('browser-helper/'+name,'utf8'),name);
  }
  assert.equal(JSON.parse(strFromU8(files['package.json'])).version,'1.1.0');
}

console.log('PASS: Worker playlist API and site-specific helper downloads');
