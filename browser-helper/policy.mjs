export const protocol = 14;

export function validateJob(d){
 if(!d||typeof d.name!=='string'||!d.name.trim()||d.name.length>200||!Array.isArray(d.tracks)||!d.tracks.length||d.tracks.length>10000||d.tracks.some(t=>!t||typeof t.name!=='string'||!t.name.trim()||typeof t.artist!=='string'))throw Error('歌单格式不正确，需要名称及 1–10000 首歌曲');
 const entries=new Set();
 const tracks=d.tracks.map((t,i)=>{
  const entryId=String(t.entryId??i+1);
  if(entries.has(entryId))throw Error('歌单条目标识重复');
  entries.add(entryId);
  return {entryId,id:String(t.id??''),name:t.name,artist:t.artist,album:String(t.album??''),
   ...(Array.isArray(t.artists)&&t.artists.every(a=>typeof a==='string')?{artists:t.artists}:{}),
   ...(typeof t.isrc==='string'?{isrc:t.isrc}:{}),...(Number.isFinite(t.duration)?{duration:t.duration}:{})};
 });
 return {name:d.name,source:{platform:d.source?.platform??'netease',...(d.source?.url?{url:d.source.url}:{})},tracks,
  ...(typeof d.warning==='string'?{warning:d.warning}:{}),
  ...(Number.isInteger(d.total)?{total:d.total}:{}),
  ...(Array.isArray(d.missingIds)?{missingIds:d.missingIds.map(String)}:{})};
}

export function sameList(a,b){
 return !!a&&(a.source?.platform??'netease')===b.source.platform&&
  (a.source?.url||'')===(b.source.url||'')&&a.name===b.name&&a.tracks.length===b.tracks.length;
}

export function sameTrack(a,b,index){
 return String(a.entryId??index+1)===String(b.entryId??index+1)&&
  String(a.id??'')===String(b.id??'')&&a.name===b.name&&a.artist===b.artist&&
  (a.album??'')===(b.album??'')&&a.duration===b.duration&&(a.isrc??'')===(b.isrc??'')&&
  JSON.stringify(a.artists??[])===JSON.stringify(b.artists??[]);
}

export function reconcile(job,playlist,hash){
 if(!sameList(job?.playlist,playlist))return {hash,playlist,entries:{},creationAttempted:false,phase:'ready'};
 const entries={};
 for(const [key,entry] of Object.entries(job.entries)){
  const i=Number(key);
  if(sameTrack(job.playlist.tracks[i],playlist.tracks[i],i))entries[i]=entry;
  else if(entry.userReviewed||entry.previous||['added','existing','pending','shelved'].includes(entry.status)){
   // Keep a record of the previous decision without transferring consent to a different recording.
   const {status,candidate,verifiedTarget,verifiedId}=entry;
   const previous=candidate?{status,candidate,verifiedTarget,verifiedId,source:job.playlist.tracks[i]}:entry.previous;
   entries[i]={status:'review',checked:false,previous,reason:'来源信息已变化，请重新核对'};
  }
 }
 return {...job,hash,playlist,entries};
}
export function needsReview(entry){
 return ['credits','spelling','conflict','duration'].includes(entry?.risk)||entry?.kind==='preselected'&&!entry.userReviewed;
}
// Keep user decisions separate from automatic suggestions, including after a mode change.
export function selected(entry,selectionMode='strict'){
 if(entry?.status==='pending')return entry.checked===true;
 if(entry?.status!=='matched')return false;
 return entry.checked??(selectionMode==='relaxed'||!needsReview(entry));
}

export function uniqueTarget(matches){if(matches.length>1)throw Error('存在多个同名歌单，请先在 Apple Music 区分名称');return matches[0]||null}

export function needsContinuedMatch(entry,selectionMode){
 if(['added','existing','pending','shelved'].includes(entry?.status))return false;
 return !selected(entry,selectionMode);
}
