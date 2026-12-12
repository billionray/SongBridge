import {createHash,randomBytes} from 'node:crypto';
import {playlistId} from './web.mjs';
import {selected,needsReview} from './policy.mjs';
import {listAppleTargets,findTarget,readMembers} from './membership.mjs';
import {listPlayerTargets} from './target-playlist.mjs';
import {readDestination} from './platform-player.mjs';

export async function library(page,platform,checkActive){
 const items=platform==='apple'?await listAppleTargets(page,checkActive):await listPlayerTargets(page,platform,checkActive);
 checkActive();
 return items;
}

function sameURL(a,b){
 return a===b||!!playlistId(a)&&playlistId(a)===playlistId(b);
}

export function chooseDestination(items,choice,job){
 const mode=choice?.mode;
 if(!['auto','existing','new'].includes(mode))throw Error('请选择导入方式');
 if(mode==='existing'){
  const named=items.filter(t=>t.name===choice.name);
  if(!choice.url){
   if(named.length!==1||named[0].url)throw Error('无法确认唯一歌单，请刷新资料库并核对 ID');
   return named[0];
  }
  const found=items.find(t=>sameURL(t.url,choice.url))??(named.length===1&&!named[0].url?named[0]:undefined);
  if(!found||found.name!==choice.name)throw Error('选择的歌单已移除或改名，请刷新资料库并重新预览');
  return {...found,ambiguous:items.some(t=>t.name===found.name&&t.url!==found.url)};
 }
 const name=mode==='auto'?job.playlist.name.trim():choice.name?.trim();
 if(!name||name.length>200)throw Error('歌单名称需要 1–200 个字符');
 const matches=items.filter(t=>t.name===name);
 if(mode==='new'&&matches.length)throw Error('已存在同名歌单。请选择已有歌单或换一个名称');
 if(matches.length>1)throw Error('资料库有多个同名歌单，请切换到「已有歌单」并按 ID 选择');
 const previousName=job.destinationName??job.playlist.name;
 if(!matches.length&&job.creationAttempted&&previousName===name)throw Error('此前已尝试创建此歌单，请在播放器核对结果后重试');
 if(!matches.length&&mode==='auto'&&job.target?.name===name)throw Error('上次目标已不在资料库，请重新选择');
 return matches[0]??{name,url:null,create:true};
}

// Each source row appears once. Reusing previously completed rows on another
// destination requires an explicit choice in the preview.
export function classify(job,target,ids,includeCompleted=false){
 const groups={add:[],existing:[],duplicate:[],review:[],pending:[],missing:[],unselected:[]};
 const seen=new Set(),attention=[],retries=[];
 const switching=!!job.target&&!sameURL(target.url,job.target.url);
 // A second source row must not silently retry an unconfirmed click for the same recording.
 const unresolved=new Set(),approvedRetries=new Set();
 if(!switching)for(const e of Object.values(job.entries)){
  if(!['pending','shelved'].includes(e.status)||!e.candidate?.id||ids.has(e.candidate.id))continue;
  unresolved.add(e.candidate.id);
  if(selected(e))approvedRetries.add(e.candidate.id);
 }
 for(const [i] of job.playlist.tracks.entries()){
  const e=job.entries[i],id=e?.candidate?.id;
  const completed=['added','existing'].includes(e?.status);
  const uncertain=['pending','shelved'].includes(e?.status);
  let group;
  if(!id)group=e?.status==='review'?'review':'missing';
  else if(!switching&&ids.has(id)&&(completed||uncertain))group='existing';
  else if(uncertain&&(switching||!selected(e)))group='pending';
  else if(!(selected(e,job.selectionMode)||switching&&completed&&includeCompleted)){
   group=e.status==='matched'&&e.checked==null&&needsReview(e)?'review':'unselected';
  }
  else if(unresolved.has(id)&&!approvedRetries.has(id))group='pending';
  else if(seen.has(id)||approvedRetries.has(id)&&!uncertain)group='duplicate';
  else{
   seen.add(id);
   group=ids.has(id)?'existing':'add';
   if(group==='add'){
    if(uncertain)retries.push(i);
    if(needsReview(e))attention.push(i);
   }
  }
  groups[group].push(i);
 }
 return {groups,attention,retries,switching};
}

export async function inspectDestination(page,platform,job,choice,checkActive,progress){
 const items=await library(page,platform,checkActive);
 let target=chooseDestination(items,choice,job);
 if(!target.create&&!target.url){
  target=await findTarget(page,target.name,items,checkActive);
  if(!target?.url)throw Error('未能确认目标歌单 ID');
 }
 if(choice.mode==='existing'&&choice.url&&!sameURL(target.url,choice.url))throw Error('歌单 ID 已变化，请刷新资料库');
 if(choice.mode==='auto'&&job.target?.name===target.name&&!sameURL(target.url,job.target.url)){
  throw Error('同名歌单 ID 已改变，请明确选择已有歌单');
 }
 checkActive();
 let members=[];
 if(!target.create){
  if(platform==='apple'){
   const read=await readMembers(page,target,progress,()=>{checkActive();return false});
   if(!read.complete)throw Error('目标歌单读取不完整，请重新核对');
   members=read.members.map(t=>t.id);
  }else{
   const read=await readDestination(page,platform,target.url,target.name);
   members=read.members;
  }
 }
 checkActive();
 const ids=new Set(members);
 const plan=classify(job,target,ids,choice.includeCompleted===true);
 const rows=job.playlist.tracks.map((_,i)=>{
  const e=job.entries[i];
  return [e?.status,e?.candidate?.id,e?.checked,e?.risk];
 });
 const signature=createHash('sha256').update(JSON.stringify([platform,job.hash,job.selectionMode,choice,target,rows,members])).digest('hex');
 const preview={...plan,target,memberCount:members.length,token:randomBytes(18).toString('base64url')};
 return {preview,signature,choice,ids,platform};
}
