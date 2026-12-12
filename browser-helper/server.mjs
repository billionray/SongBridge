import {siteOrigins} from './origins.mjs';
import {library,inspectDestination} from './preview.mjs';
import {resolvePlayerTarget} from './target-playlist.mjs';
import {platformAction,searchPlayer,writePlayer,readList} from './platform-player.mjs';
import {importBatch,recoverUnsubmitted,markPending,TargetError,resetDestination} from './batch.mjs';
import {readPlayer} from './spotify-player.mjs';
import http from 'node:http';
import {randomBytes,createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,rename,open,unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {browserOptions,playerSession} from './platform.mjs';
import {chromium} from 'playwright-core';
import {detectProxy,browserProxy} from './proxy.mjs';
import {matchTrack,prepare,rank,durationWarning} from './matching.mjs';
import {reading} from './reading.mjs';
import {validateJob,needsContinuedMatch,protocol,reconcile,selected} from './policy.mjs';
import {findTarget,readMembers,confirmMember} from './membership.mjs';
import {search,retryRead,japaneseCatalog,locateSelected,openSongMenu,openPlaylistMenu,resolveTargetButton,createFromSong,waitForAddFeedback} from './web.mjs';
const root=path.dirname(fileURLToPath(import.meta.url)),dir=path.join(root,'.state');
await mkdir(dir,{recursive:true});
const lockPath=path.join(dir,'helper.lock');
async function acquireLock(){
 try{return await open(lockPath,'wx')}catch(e){
  if(e.code!=='EEXIST')throw e;
  const pid=Number(await readFile(lockPath,'utf8'));let alive=true;
  if(Number.isInteger(pid)&&pid>0){try{process.kill(pid,0)}catch(err){if(err.code==='ESRCH')alive=false}}
  if(alive)throw Error('助手已运行。若上次异常退出且锁文件无效，请确认没有助手运行后删除 .state/helper.lock。');
  await unlink(lockPath);return open(lockPath,'wx');
 }
}
const lock=await acquireLock();await lock.writeFile(String(process.pid));
const code=randomBytes(18).toString('base64url'),port=17321;
const origins=new Set([...siteOrigins,'http://127.0.0.1:5173','http://localhost:5173']);
let running=false,stopping=false,job=null,message='助手已启动，请在网页输入连接码。';
const platforms=['apple','spotify','ytmusic'];
let targetPlatform='apple';
const jobs=new Map();
const messages=new Map();
function jobPath(platform){
 return path.join(dir,platform==='apple'?'job.json':platform+'-job.json');
}
let saving=Promise.resolve();
function save(){
 const file=jobPath(targetPlatform);
 const snapshot=JSON.stringify(job);
 const write=saving.then(async()=>{
  await writeFile(file+'.tmp',snapshot);
  await rename(file+'.tmp',file);
 });
 saving=write.catch(()=>{});
 return write;
}
for(const platform of platforms){
 targetPlatform=platform;job=null;
 try{job=JSON.parse(await readFile(jobPath(platform),'utf8'));if(job){job.phase='paused';message='已恢复本地进度。已尝试导入的任务不会自动重复写入。'}}catch(e){if(e.code!=='ENOENT')throw e}
if(job){
 let restored=0;
 for(const [index,e] of Object.entries(job.entries)){
  if(recoverUnsubmitted(e))restored++;
  if(e.status==='pending'&&e.checked){e.checked=false;restored++}
  const track=job.playlist.tracks[index];
  if(track?.artist?.trim()==='亜咲花'&&e.candidate?.artist?.trim().toLowerCase()==='asaka'&&e.reading?.artist?.trim().toLowerCase()==='a sakihana'){
   const readingOverride={...e.reading,artist:'Asaka'};
   const p=await prepare(track,'romaji',reading,readingOverride);
   const result=await rank(track,[e.candidate],'romaji',p,reading);
   e.reading=readingOverride;e.reason=result.reason;e.risk=result.risk;
   const saved=e.candidates?.find(c=>c.id===e.candidate.id);
   if(saved)saved.matchReason=result.ordered[0]?.matchReason||result.reason;
   restored++;
  }
  if(e.status==="matched"&&!e.userReviewed&&!e.risk&&e.reason?.includes("演唱者不同或署名未确认")){
   const track=job.playlist.tracks[index];const mode=e.mode||"romaji";
   const decision=await rank(track,[e.candidate],mode,await prepare(track,mode,reading,e.reading),reading);
   e.risk=decision.risk;e.reason=decision.reason;if(!decision.candidate){e.status="review";delete e.candidate}restored++;
  }
  if(['added','existing'].includes(e.status)&&e.candidate&&(!job.target?.url||e.verifiedTarget!==job.target.url||e.verifiedId!==e.candidate.id)){
   e.status='matched';restored++;
  }
  const warning=durationWarning(track,e.candidate);
  if(warning&&e.status==='matched'&&!e.userReviewed&&(!e.risk||e.risk==='consistent')){
   e.risk='duration';e.reason=warning;restored++;
  }
 }
 if(restored){message='已恢复 '+restored+' 首旧版记录，可重新核对并导入。';await save()}
}
 jobs.set(platform,job);
}
targetPlatform='apple';job=jobs.get('apple');
function activate(platform){
 if(platform===targetPlatform)return;
 jobs.set(targetPlatform,job);messages.set(targetPlatform,message);
 targetPlatform=platform;job=jobs.get(platform);
 message=messages.get(platform)||(job?'已恢复本地进度。':'助手已连接');
}
const session=playerSession(()=>chromium.launchPersistentContext(path.join(dir,'profile'),{
 ...browserOptions(),headless:false,chromiumSandbox:true,viewport:null,proxy:browserProxy(detectProxy().url)
}));
const {getPage}=session;
let operation=0;
let inspection=null,targets=null;
const run=(fn,readOnly=false)=>{
 if(running)throw Error('正在执行，请先暂停当前操作');
 running=true;stopping=false;operation++;
 Promise.resolve().then(fn).catch(e=>{
  message=stopping?'已暂停，请核对进度后继续。':e.message;
  if(job&&!readOnly)job.phase=stopping?'paused':'error';
 }).finally(async()=>{
  if(!readOnly)await save().catch(e=>{message='保存进度失败：'+e.message});
  running=false;
 });
};
function checkActive(){
 if(stopping)throw Error('已暂停');
}
// Persist intent before an external click. A pause during the save cancels the click.
async function beforeClick(entry,creating=false){
 checkActive();
 const previous=entry&&{...entry},attempted=job.creationAttempted;
 if(entry)markPending(entry);
 if(creating)job.creationAttempted=true;
 try{
  await save();
  checkActive();
 }catch(error){
  if(entry){
   for(const key of Object.keys(entry))delete entry[key];
   Object.assign(entry,previous);
  }
  job.creationAttempted=attempted;
  throw new TargetError(error.message);
 }
}
let matching=false;
function status(platform=targetPlatform){
 const active=platform===targetPlatform;
 const tasks=platforms.flatMap(key=>{
  const saved=key===targetPlatform?job:jobs.get(key);
  return saved?[{platform:key,name:saved.playlist.name}]:[];
 });
 return {protocol,running,operation,preview:active?inspection?.preview:null,targets:active?targets:null,activePlatform:running?targetPlatform:null,tasks,matching:active&&matching,
  message:active?message:running?'助手正在处理其他平台的任务':messages.get(platform)||'助手已连接',job:active?job:jobs.get(platform)};
}
function inspect(page,choice){
 return inspectDestination(page,targetPlatform,job,choice,checkActive,(count,total)=>{
  message='正在读取目标歌单，已读取 '+count+(total?' / '+total:'')+' 首';
 });
}
async function importPlayerEntries(page,indices){
 if(!job.target){
  job.target=await resolvePlayerTarget(page,targetPlatform,job.destinationName,true,()=>beforeClick(null,true),checkActive,true);
  await save();
 }
 const target=job.target,seen=new Set(),submitted=new Set();
 await importBatch({indices,entries:job.entries,save,stopped:()=>stopping,processTrack:async(i,e)=>{
  const id=e.candidate.id;
  if(seen.has(id)){confirmMember(e,seen,target);return}
  if(submitted.has(id)){markPending(e);return}
  message='正在导入：'+job.playlist.tracks[i].name;
  const result=await writePlayer(page,targetPlatform,target.url,[id],()=>{},async()=>{
   await beforeClick(e);submitted.add(id);
  },target.name,target.ambiguous);
  seen.add(id);
  if(result.added)markPending(e);
  confirmMember(e,seen,target);
 }});
 job.phase=stopping?'paused':'complete';message=stopping?'已暂停，可继续导入。':'导入结束，请查看每首歌曲的结果。';
}

async function recheck(){
 if(targetPlatform!=='apple'){
  const page=await getPage(),target=job.target??await resolvePlayerTarget(page,targetPlatform,job.destinationName??job.playlist.name,false,undefined,checkActive);
  if(!target){message='未找到同名歌单，可以继续导入。';return}
  const list=await readList(page,targetPlatform,target.url);
  if(list.name!==target.name)throw new TargetError('目标名称已改变，请重新预览');
  job.target=target;
  const ids=new Set(list.memberIds??list.tracks.map(t=>t.id));
  for(const e of Object.values(job.entries))if(['matched','pending','shelved'].includes(e.status))confirmMember(e,ids,target);
  await save();message=list.complete?'已核对目标歌单，共 '+ids.size+' 首。':'仅核对已读取的 '+ids.size+' 首，目标清单不完整，请再试。';return;
 }
 const p=await getPage();
 let target=job.target;
 if(!target){
  await p.goto('https://music.apple.com/cn/new',{waitUntil:'domcontentloaded'});
  target=await findTarget(p,job.destinationName??job.playlist.name,undefined,checkActive);
 }
 if(!target){message='未找到同名歌单，可以继续导入。';return}
 job.target=target;
 let count=0,complete=false;
 for(const delay of [0,3500]){
  if(stopping)break;
  if(delay)await p.waitForTimeout(delay);
  await p.goto(target.url,{waitUntil:'domcontentloaded',timeout:20000});
  const result=await readMembers(p,target,n=>{message='正在核对目标歌单，已读取 '+n+' 首'},()=>stopping);
  const {members}=result;complete=result.complete;
  count=members.length;
  const ids=new Set(members.map(s=>s.id));
  for(const e of Object.values(job.entries)){
   if(['matched','pending','shelved','added','existing'].includes(e.status))confirmMember(e,ids,target);
  }
  await save();
  if(!Object.values(job.entries).some(e=>['pending','shelved'].includes(e.status)))break;
 }
 message=complete?'已核对 '+count+' 首歌曲，可以继续导入剩余项。':'仅核对已读取的 '+count+' 首，目标清单不完整，请再试。';
}
async function scan(...args){
 matching=true;
 try{await scanTracks(...args)}finally{matching=false}
}
async function scanTracks(mode,index,override,resume=false){
 job.phase='scanning';let errors=0,auto=0,review=0,missing=0,failed=0;
 const indices=job.playlist.tracks.map((_,i)=>i).filter(i=>{
  const e=job.entries[i];if(resume)return needsContinuedMatch(e,job.selectionMode);
  if(['added','existing','pending','shelved'].includes(e?.status))return false;
  if(e?.userReviewed&&index==null)return false;
  return index!=null?i===index:!e?.candidate;
 });
 if(!indices.length){job.phase='review';message='没有待匹配歌曲';return}
 for(const [position,i] of indices.entries()){
  if(stopping)break;
  const original=job.entries[i];
  if(original?.userReviewed&&original.checked!==false&&index==null)continue;
  message='正在匹配 '+(position+1)+' / '+indices.length;
  try{
   const track=job.playlist.tracks[i];
   async function* pages(term){
    if(targetPlatform!=='apple'){yield await session.read(p=>searchPlayer(p,targetPlatform,term,()=>stopping),()=>stopping);return}
    for(const expanded of [false,true]){if(stopping)return;yield await session.read(p=>search(p,term,expanded,()=>stopping),()=>stopping)}
   }
   const decision=await matchTrack(track,mode,reading,pages,override,()=>stopping,targetPlatform==='apple'?ids=>session.read(p=>japaneseCatalog(p,ids),()=>stopping):undefined);
   if(stopping)break;
   if(job.entries[i]!==original)continue;
   const {ordered,...match}=decision;
   const previous=original?.previous;
   const changed=previous?{previous,checked:false,risk:'credits',reason:'来源信息已变化，请重新核对。'+match.reason}:{};
   job.entries[i]={...match,...changed,reading:override,mode,status:decision.candidate?'matched':ordered.length?'review':'unmatched',candidates:ordered};
   if(selected(job.entries[i],job.selectionMode))auto++;else if(ordered.length)review++;else missing++;errors=0;
  }
  catch(e){if(job.entries[i]!==original)continue;failed++;if(job.entries[i]?.candidate)job.entries[i].error=e.message;else job.entries[i]={status:'search_error',error:e.message,previous:original?.previous};if(++errors>=3){await save();throw Error('连续三次搜索失败，已暂停。请检查目标播放器网页后继续匹配。')}}
  await save();
 }
 job.lastScan={mode,auto,review,missing,failed};
 job.phase='review';message=stopping?'已暂停匹配，可继续。':'本轮自动选中 '+auto+' 首，需核对 '+review+' 首，未找到 '+missing+' 首'+(failed?'，搜索失败 '+failed+' 首':'')+'。';
}
async function apply(plan){
 message='正在复核预览，尚未写入…';
 const page=await getPage();
 const {preview,signature,ids}=await inspect(page,plan.choice);
 if(signature!==plan.signature)throw new TargetError('目标歌单或曲目选择已变化，请重新预览后确认');
 checkActive();
 const {target,groups,switching}=preview;
 if(!groups.add.length&&!groups.existing.length)throw Error('没有可处理的歌曲');
 if(switching){
  resetDestination(job);
  for(const i of groups.unselected.concat(groups.pending)){
   if(job.entries[i]?.candidate)job.entries[i].checked=false;
  }
  for(const i of groups.add.concat(groups.duplicate))job.entries[i].checked=true;
 }
 if(job.destinationName!==target.name)job.creationAttempted=false;
 job.destinationName=target.name;
 job.target=target.create?null:target;
 for(const i of groups.existing)confirmMember(job.entries[i],ids,job.target);
 for(const i of groups.pending){
  const entry=job.entries[i];
  if(entry.status==='pending'){entry.status='shelved';entry.checked=false}
 }
 await save();
 if(groups.add.length){
  if(targetPlatform==='apple')await importAppleEntries(page,groups.add,ids);
  else await importPlayerEntries(page,groups.add);
 }else{
  job.phase='complete';message='已核对目标，无需新增歌曲。';
 }
 // A duplicate must never cause a second click, even if the first click failed.
 const results=new Map([...groups.add,...groups.existing].map(i=>{
  const e=job.entries[i];return [e.candidate.id,e.status];
 }));
 for(const i of groups.duplicate){
  const e=job.entries[i],id=e.candidate.id;
  if(['added','existing'].includes(results.get(id)))confirmMember(e,new Set([id]),job.target);
  else if(results.get(id)==='pending')markPending(e);
 }
}

async function importAppleEntries(p,chosen,memberIds){
 await p.goto('https://music.apple.com/cn/new',{waitUntil:'domcontentloaded'});
 await p.getByRole('button',{name:'我的账户',exact:true}).waitFor({state:'visible',timeout:45000});
 let target=job.target;
 const name=job.destinationName;
 let processed=0;
 const submitted=new Set();
 async function confirmPending(){
  if(!target)return;
  await p.goto(target.url,{waitUntil:'domcontentloaded',timeout:20000});
  const read=await readMembers(p,target,count=>{message='正在核对目标歌单，已读取 '+count+' 首'},()=>stopping);
  checkActive();
  if(!read.complete)throw new TargetError('目标歌单读取不完整，请重新核对');
  memberIds=new Set(read.members.map(t=>t.id));
  for(const e of Object.values(job.entries))if(['pending','shelved'].includes(e.status))confirmMember(e,memberIds,target);
  await save();
 }
 await importBatch({indices:chosen,entries:job.entries,save,stopped:()=>stopping,processTrack:async(i,e)=>{
   if(processed&&processed%25===0&&submitted.size&&target){
    try{await confirmPending()}catch(err){throw new TargetError('阶段核对未完成：'+err.message)}
    if(stopping)return;
   }
   message='正在处理 '+(++processed)+' / '+chosen.length+'：'+job.playlist.tracks[i].name;
   if(confirmMember(e,memberIds,target))return;
   if(submitted.has(e.candidate.id)){markPending(e);return}
   if(!target&&job.creationAttempted)throw new TargetError('已尝试创建歌单，请先核对目标再继续');
   const button=await retryRead(async()=>{
    const c=await locateSelected(p,job.playlist.tracks[i],e);
    await p.getByRole('button',{name:'我的账户',exact:true}).waitFor({timeout:16000});
    await openSongMenu(p,c);await openPlaylistMenu(p);
    await p.getByRole('button',{name:'新歌单',exact:true}).waitFor({timeout:8000});
    if(target)await p.getByRole('menu').last().getByRole('button',{name,exact:true}).first().waitFor({timeout:5000});
    return resolveTargetButton(p,name,target);
   },ms=>p.waitForTimeout(ms),()=>stopping);
   if(stopping)return;
   const beforeSubmit=async(creating=false)=>{
    await beforeClick(e,creating);
    submitted.add(e.candidate.id);
   };
   if(button){await beforeSubmit();await button.click()}
   else if(!target&&!job.creationAttempted)await createFromSong(p,name,()=>beforeSubmit(true));
   else throw new TargetError('歌单菜单未加载目标，请重新核对');
   if(button)await waitForAddFeedback(p);
   else{
     await p.getByRole('main').getByRole('heading',{name,exact:true}).waitFor({timeout:10000});
     if(/^https:\/\/music\.apple\.com\/(?:cn\/)?library\/playlist\//.test(p.url())){target={name,url:p.url()};job.target=target}
   }
 }});
 if(!stopping&&chosen.some(i=>job.entries[i].status==='pending')){
   try{
     target=target||await findTarget(p,name,undefined,checkActive);
     if(target){
       job.target=target;
       for(const delay of [1800,5000]){
        if(stopping||!chosen.some(i=>job.entries[i].status==='pending'))break;
        await p.waitForTimeout(delay);await confirmPending();
       }
     }
   }catch(err){for(const i of chosen){const e=job.entries[i];if(e.status==='pending'&&!e.error)e.error=err.message}}
 }
 const pendingCount=chosen.filter(i=>job.entries[i].status==='pending').length;
 job.phase=stopping?'paused':'complete';message=stopping?'已暂停，可继续导入。':'本批处理完成，待核对 '+pendingCount+' 首，未提交 '+chosen.filter(i=>job.entries[i].notSubmitted).length+' 首。';
}
let handlingAction=false;
const server=http.createServer(async(req,res)=>{
 const origin=req.headers.origin;const allowed=origins.has(origin);
 const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
 if(allowed){headers['Access-Control-Allow-Origin']=origin;headers.Vary='Origin';headers['Access-Control-Allow-Headers']='Content-Type, X-SongBridge-Code';headers['Access-Control-Allow-Methods']='GET, POST, OPTIONS';headers['Access-Control-Allow-Private-Network']='true'}
 const reply=(status,data)=>{res.writeHead(status,headers);res.end(JSON.stringify(data))};
 if(req.headers.host!==`127.0.0.1:${port}`||!allowed)return reply(403,{error:'不允许的来源'});
 if(req.method==='OPTIONS')return reply(204,{});
 if(req.headers['x-songbridge-code']!==code)return reply(401,{error:'连接码不正确，请使用助手窗口里的本次连接码'});
 try{
  const url=new URL(req.url,'http://localhost');
  const platform=url.searchParams.get('platform')||'apple';
  if(!platforms.includes(platform))throw Error('不支持的平台');
  req.url=url.pathname;
  if(req.method==='GET'&&req.url==='/status')return reply(200,status(platform));
  if(req.method==='GET'&&req.url==='/spotify-progress')return reply(200,{message});
  if(req.method!=='POST')return reply(404,{error:'Not found'});
  const chunks=[];let size=0;
  for await(const chunk of req){
   size+=chunk.length;
   if(size>5e6)throw Error('请求超过 5 MB');
   chunks.push(chunk);
  }
  const d=JSON.parse(Buffer.concat(chunks,size).toString('utf8')||'{}');
  if(req.url==='/stop'){
   if(platform!==targetPlatform||!running||d.operation!==operation)throw Error('运行任务已改变，请刷新进度后重试');
   stopping=true;message='正在结束当前步骤…';return reply(200,status());
  }
  if((running&&platform!==targetPlatform)||handlingAction)throw Error('助手正在处理其他操作');
  if(!running)activate(platform);
  handlingAction=true;
  try{

  if(running&&!(matching&&req.url==='/select'))throw Error('正在执行，请先暂停当前操作');
  const plan=inspection;
  inspection=null;targets=null;
  if(['/player-login','/player-read'].includes(req.url)){
   running=true;stopping=false;operation++;
   try{
    const act=p=>platformAction(p,req.url,d);
    return reply(200,await session.read(act));
   }
   finally{running=false}
  }
  if(req.url==='/spotify-player'){
   if(typeof d.id!=='string'||!/^[A-Za-z0-9]{22}$/.test(d.id))throw Error('Spotify 歌单 ID 无效');
   running=true;stopping=false;operation++;
   try{
    message='正在打开 Spotify 播放器…';
    const result=await session.read(tab=>readPlayer(tab,d.id,(n,total)=>{if(stopping)throw Error('已停止读取');message='Spotify 已读取 '+n+' / '+total+' 项'}),()=>stopping);
    message=result.warning;return reply(200,result);
   }catch(err){message=err.message;throw err}finally{running=false}
  }
  if(req.url==='/login'){run(async()=>{const p=await getPage();await platformAction(p,'/player-login',{platform:targetPlatform});message='请在播放器登录后返回网页匹配。'})}
  else if(req.url==='/targets'||req.url==='/preview'){
   if(!job||job.hash!==d.hash)throw Error('任务已改变，请刷新后重试');
   const listing=req.url==='/targets';
   message=listing?'正在读取资料库…':'正在生成导入预览…';
   run(async()=>{
    const page=await getPage();
    if(listing){
     targets=await library(page,targetPlatform,checkActive);
     message='已读取 '+targets.length+' 个歌单，请选择目标。';
    }else{
     inspection=await inspect(page,d.choice);
     message='预览已生成，尚未写入。';
    }
   },true);
  }
  else if(req.url==='/continue'){
   if(!job||d.hash!==job.hash)throw Error('任务已改变');
   run(()=>scan('auto',undefined,undefined,true));
  }else if(req.url==='/selection-mode'){
   if(!job||job.hash!==d.hash)throw Error('任务已改变');
   if(!['strict','relaxed'].includes(d.selectionMode))throw Error('请选择匹配策略');
   job.selectionMode=d.selectionMode;
   await save();
   message='已切换为'+(job.selectionMode==='strict'?'严格':'宽松')+'匹配，保留手动勾选和取消。';
  }else if(req.url==='/check'){
   if(!job||d.hash!==job.hash||typeof d.checked!=='boolean')throw Error('任务已改变');
   const e=job.entries[d.index];
   if(!['matched','pending','shelved'].includes(e?.status))throw Error('歌曲状态已改变');
   e.checked=d.checked;if(e.status!=='matched')e.status=d.checked?'pending':'shelved';
   await save();
  }else if(req.url==='/shelve'){
   if(d.hash!==job?.hash)throw Error('任务已改变');
   const e=job.entries[d.index];if(!['pending','shelved'].includes(e?.status))throw Error('歌曲状态已改变');
   e.status=d.shelved?'shelved':'pending';e.checked=!d.shelved;await save();
  }else if(req.url==='/recheck'){if(!job||d.hash!==job.hash)throw Error('任务已改变');run(recheck)
  }else if(req.url==='/scan'){
   const playlist=validateJob(d.playlist);const hash=createHash('sha256').update(JSON.stringify(playlist)).digest('hex');
   if(d.selectionMode!==undefined&&!['strict','relaxed'].includes(d.selectionMode))throw Error('请选择匹配策略');
   if(d.index!=null&&(!job||job.hash!==d.hash||!Number.isInteger(d.index)||!playlist.tracks[d.index]))throw Error('任务已改变，请重新核对');
   if(job?.hash!==hash){
    if(job)await writeFile(path.join(dir,targetPlatform+'-previous-job.json'),JSON.stringify(job));
    job=reconcile(job,playlist,hash);
   }
   if(d.selectionMode!==undefined)job.selectionMode=d.selectionMode;
   await save();run(()=>scan(['auto','smart','romaji'].includes(d.mode)?d.mode:'exact',d.index,d.reading));
  }else if(req.url==='/select'){
   if(d.hash!==job?.hash)throw Error('任务已改变，请刷新进度后重试');
   const e=job.entries[d.index];if(e&&['pending','added','existing'].includes(e.status))throw Error('这首歌曲已处理或待核对，不能更换候选');const c=e?.candidates?.find(c=>c.id===d.id);if(!c)throw Error('候选不存在');job.entries[d.index]={...e,candidate:c,status:'matched',checked:true,userReviewed:true,reason:'已手动选择',risk:'none'};await save();
  }else if(req.url==='/import'){
   if(!job||d.hash!==job.hash||plan?.platform!==platform||plan.preview.token!==d.token)throw Error('预览已失效，请重新预览后确认');
   run(()=>apply(plan));
  }
  else return reply(404,{error:'Not found'});
  reply(200,status());
  }finally{handlingAction=false}
 }catch(e){reply(400,{error:e.message})}
});
server.listen(port,'127.0.0.1',()=>console.log(`SongBridge 浏览器助手\n连接码：${code}\n保持此窗口打开，在 SongBridge 网页输入连接码。\n关闭窗口即可停止助手。`));
server.on('error',async e=>{console.error(e.message);await lock.close();await unlink(path.join(dir,'helper.lock'));process.exit(1)});
export async function close(){
 stopping=true;
 await session.close()?.catch(()=>{});
 await saving;
 await lock.close();
 await unlink(lockPath).catch(()=>{});
 server.close();
}
async function shutdown(){await close();process.exit()}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
