// Exercise the real request handler and persistence without binding a port or opening a player.
import {mock} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,mkdir,writeFile,readFile,copyFile,readdir,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
const apple={name:'测试歌单🎧あ',url:'https://music.apple.com/cn/library/playlist/p.one'};
const alternate={...apple,url:'https://music.apple.com/cn/library/playlist/p.two'};
let members=[];

const dir=await mkdtemp(join(tmpdir(),'songbridge-test-'));
const file=name=>pathToFileURL(join(dir,name)).href;
let helper,receive,code;
async function send(platform,route,data,chunkSize){
 const raw=Buffer.from(JSON.stringify(data??{})),parts=[];
 for(let i=0;i<raw.length;i+=chunkSize||raw.length)parts.push(raw.subarray(i,i+(chunkSize||raw.length)));
 const req=Object.assign(parts,{url:route+'?platform='+platform,method:data?'POST':'GET',
  headers:{host:'127.0.0.1:17321',origin:'http://127.0.0.1:5173','x-songbridge-code':code}});
 let result,status;
 await receive(req,{writeHead:s=>status=s,end:s=>result=JSON.parse(s)});
 if(status!==200)throw Error(result.error);
 return result;
}
async function run(platform,route,data,chunkSize){
 await send(platform,route,data,chunkSize);
 for(let i=0;i<300;i++){
  const state=await send(platform,'/status');
  if(!state.running)return state;
  await sleep(10);
 }
 throw Error('助手未结束操作');
}

try{
 const source=resolve('browser-helper');
 for(const name of await readdir(source)){
  if(name.endsWith('.mjs')||name==='loanwords.tsv')await copyFile(join(source,name),join(dir,name));
 }
 await symlink(join(source,'node_modules'),join(dir,'node_modules'),'junction');
 await mkdir(join(dir,'.state'));
 const first={entryId:'2',id:'1',name:'One',artist:'Alpha',album:'Wish',duration:180000,isrc:'XX1'};
 const playlist={name:'测试歌单🎧あ',source:{platform:'text'},tracks:[first],total:3,missingIds:['3'],warning:'部分缺失'};
 const candidate={...first,id:'42'};
 const entry={status:'matched',checked:true,candidate,candidates:[candidate]};
 const initial={playlist,hash:'init',entries:{0:entry}};
 for(const platform of ['apple','spotify','ytmusic']){
  const name=platform==='apple'?'job.json':platform+'-job.json';
  const job=platform==='ytmusic'?{...initial,entries:{0:{...entry,status:'pending'}}}:initial;
  await writeFile(join(dir,'.state',name),JSON.stringify(job));
 }
 let scans=0,clicks=0,creates=0,stopAt='',duplicates=true,complete=false;
 const button={isVisible:async()=>true,evaluate:async()=>[],click:async()=>{clicks++}};
 const ui={getByRole:()=>ui,waitFor:async()=>{},last:()=>ui,first:()=>ui,all:async()=>[button]};
 const page={...ui,goto:async()=>{},waitForTimeout:async()=>{}};
 async function stub(name,changes){
  mock.module(file(name),{namedExports:{...await import(file(name)),...changes}});
 }
 await stub('platform.mjs',{playerSession:()=>({close:async()=>{},getPage:async()=>page,read:op=>op(page)})});
 await stub('membership.mjs',{
  listAppleTargets:async()=>duplicates?[apple,alternate]:[apple],
  readMembers:async()=>({members,complete})
 });
 await stub('web.mjs',{search:async()=>{scans++;return [{...candidate,isrc:undefined}]},
  locateSelected:async()=>candidate,openSongMenu:async()=>{},openPlaylistMenu:async()=>{},waitForAddFeedback:async()=>{}});
 async function stop(){
  const status=await send('apple','/status');
  assert.equal(status.activePlatform,'spotify');
  await assert.rejects(send('spotify','/stop',{operation:status.operation-1}),/任务已改变/);
  await send('spotify','/stop',{operation:status.operation});
 }
 await stub('target-playlist.mjs',{
  listPlayerTargets:async()=>stopAt==='create'?[]:[{name:playlist.name,url:'mock'}],
  resolvePlayerTarget:async(p,platform,name,create,beforeCreate)=>{
  if(stopAt==='create')await stop();
  if(create){await beforeCreate();creates++}
  return {name,url:'mock'};
 }});
 await stub('platform-player.mjs',{searchPlayer:async()=>[candidate],readDestination:async()=>({members:[]}),writePlayer:async(p,platform,url,ids,progress,beforeSubmit)=>{
  if(stopAt==='write')await stop();
  await beforeSubmit();clicks++;
  if(platform==='ytmusic')return {added:1,skipped:0};
  throw Error('未收到回执');
 }});
 mock.method(http,'createServer',handler=>{
  receive=handler;
  return {listen:(port,host,ready)=>ready(),on:()=>{},close:()=>{}};
 });
 const output=mock.method(console,'log',line=>{code=line.match(/连接码：([^\n]+)/)?.[1]});
 helper=await import(file('server.mjs'));
 output.mock.restore();
 assert.ok(code);
 const restored=await send('ytmusic','/status');
 assert.equal(restored.job.entries[0].checked,false);
 assert.equal(restored.tasks.length,3);
 const batch={hash:'init',choice:{mode:'auto'}};
 const confirm=(platform,preview)=>run(platform,'/import',{hash:'init',token:preview.token});
 await assert.rejects(send('apple','/import',{hash:'init',indices:[0]}),/预览已失效/);
 let state=await run('apple','/targets',{hash:'init'});
 assert.deepEqual(state.targets,[apple,alternate]);
 state=await run('apple','/preview',batch);
 assert.match(state.message,/多个同名/);
 const explicit={hash:'init',choice:{mode:'existing',...alternate}};
 state=await run('apple','/preview',explicit);
 assert.match(state.message,/不完整/);
 complete=true;
 state=await run('apple','/preview',explicit);
 assert.equal(state.preview.target.url,alternate.url);
 assert.ok(state.preview.target.ambiguous);
 assert.deepEqual(state.preview.groups.add,[0]);
 assert.deepEqual(state.job, {...initial,phase:'paused'});
 assert.equal(clicks,0);
 const old=state.preview;
 members=[{id:'other'}];
 state=await confirm('apple',old);
 assert.match(state.message,/变化/);
 await assert.rejects(confirm('apple',old),/预览已失效/);
 assert.equal(clicks,0);
 duplicates=false;
 state=await run('apple','/preview',batch);
 await send('apple','/check',{hash:'init',index:0,checked:false});
 await assert.rejects(confirm('apple',state.preview),/预览已失效/);
 await send('apple','/check',{hash:'init',index:0,checked:true});
 state=await run('apple','/preview',batch);
 state=await confirm('apple',state.preview);
 assert.equal(clicks,1);
 assert.equal(state.job.entries[0].status,'pending');
 assert.equal(state.job.entries[0].checked,false);
 state=await run('apple','/preview',batch);
 assert.deepEqual(state.preview.groups.pending,[0]);
 state=await confirm('apple',state.preview);
 assert.equal(clicks,1);
 assert.equal(state.job.phase,'error');
 const changed={...playlist,tracks:[{...first,isrc:'XX2'}]};
 state=await run('apple','/scan',{playlist:changed,mode:'auto'},1);
 assert.deepEqual(state.job.playlist,changed);
 assert.equal(state.job.entries[0].previous.candidate.isrc,'XX1');
 assert.equal(state.job.entries[0].checked,false);
 assert.equal(scans,1);
 const hash=state.job.hash;
 await send('apple','/select',{hash,index:0,id:'42'});
 await send('apple','/check',{hash,index:0,checked:false});
 state=await run('apple','/continue',{hash});
 assert.equal(scans,2);
 assert.equal(state.job.entries[0].status,'matched');
 for(stopAt of ['create','write']){
  state=await run('spotify','/preview',batch);
  assert.equal(creates,0);
  state=await confirm('spotify',state.preview);
  assert.equal(state.job.phase,'paused');
  assert.equal(state.job.entries[0].status,'matched');
  assert.equal(!!state.job.creationAttempted,false);
 }
 assert.equal(creates,0);
 assert.equal(clicks,1);
 stopAt='';
 const planned=await run('spotify','/preview',batch);
 await confirm('spotify',planned.preview);
 const saved=JSON.parse(await readFile(join(dir,'.state','spotify-job.json'),'utf8'));
 assert.equal(saved.entries[0].status,'pending');
 assert.equal(saved.entries[0].checked,false);
 assert.equal(clicks,2);

 const repeated={...playlist,tracks:[first,{...first,entryId:'4'}]};
 state=await run('ytmusic','/scan',{playlist:repeated,mode:'exact'});
 const nextHash=state.job.hash;
 const requested={hash:nextHash,choice:{mode:'new',name:'旅行'}};
 state=await run('ytmusic','/preview',requested);
 assert.equal(creates,0);
 assert.deepEqual(state.preview.groups.add,[0]);
 assert.deepEqual(state.preview.groups.duplicate,[1]);
 state=await run('ytmusic','/import',{hash:nextHash,token:state.preview.token});
 assert.equal(creates,1);assert.equal(clicks,3);
 assert.equal(state.job.target.name,'旅行');
 assert.equal(state.job.playlist.name,playlist.name);
 assert.equal(state.job.entries[0].status,'added');
 assert.equal(state.job.entries[1].status,'existing');

 const uncertain={...playlist,name:'版本核对',tracks:[{...first,duration:380000}]};
 state=await run('ytmusic','/scan',{playlist:uncertain,mode:'auto',selectionMode:'strict'});
 assert.equal(state.job.lastScan.auto,0);
 assert.equal(state.job.lastScan.review,1);
 const review={hash:state.job.hash,choice:{mode:'auto'}};
 const held=await run('ytmusic','/preview',review);
 assert.deepEqual(held.preview.groups.review,[0]);
 await send('ytmusic','/selection-mode',{hash:review.hash,selectionMode:'relaxed'});
 await assert.rejects(send('ytmusic','/import',{hash:review.hash,token:held.preview.token}),/预览已失效/);
 const relaxed=await run('ytmusic','/preview',review);
 assert.deepEqual(relaxed.preview.groups.add,[0]);
 assert.deepEqual(relaxed.preview.attention,[0]);
 await send('ytmusic','/check',{hash:review.hash,index:0,checked:false});
 for(const selectionMode of ['strict','relaxed']){
  await send('ytmusic','/selection-mode',{hash:review.hash,selectionMode});
  assert.deepEqual((await run('ytmusic','/preview',review)).preview.groups.unselected,[0]);
 }
 assert.equal(clicks,3);
 console.log('PASS: read-only preview, ID selection, invalidation, replay refusal, helper restore, ambiguous and incomplete targets, retries, UTF-8, metadata, rescan and pause');
}finally{
 await helper?.close();
 mock.restoreAll();
 await rm(dir,{recursive:true,force:true});
}
