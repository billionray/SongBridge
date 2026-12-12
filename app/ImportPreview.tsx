import {useEffect,useState} from 'react';
import {ArrowRight, Check, ExternalLink, RefreshCw, X} from 'lucide-react';
import Modal from './Modal';
import {needsReview} from '../browser-helper/policy.mjs';
import type {Song} from './playlist';

const categories={
 add:'待新增',existing:'已存在',duplicate:'源内重复',review:'版本待确认',
 pending:'提交待复核',missing:'未找到或未匹配',unselected:'未勾选'
};
type Group=keyof typeof categories;
type Target={name:string;url:string|null;ambiguous?:boolean;create?:boolean};
type Preview={target:Target;token:string;memberCount:number;groups:Record<Group,number[]>;attention:number[];retries:number[];switching:boolean};
type Entry={candidate?:Song;status:string;risk?:string;reason?:string};
type Props={
 label:string;job:{hash:string;playlist:{name:string;tracks:Song[]};target?:Target;entries:Record<number,Entry>};
 current:{targets?:Target[];operation:number;preview?:Preview;running:boolean;message:string};
 busy:boolean;error:string;onDismiss:()=>void;
 action:(route:string,data:object)=>Promise<{operation:number}|undefined>;
};
const optionValue=(target:Target)=>target.url||'name:'+target.name;
function targetId(url:string){
 const link=new URL(url);
 return link.searchParams.get('list')||link.pathname.split('/').filter(Boolean).at(-1);
}
function TargetLink({target}:{target:Target}){
 return target.url?<a href={target.url} target="_blank" rel="noreferrer">
  {target.name} · {targetId(target.url)} <ExternalLink size={13} aria-hidden="true"/>
 </a>:<strong>将新建「{target.name}」</strong>;
}

export default function ImportPreview({label,job,current,busy,error,onDismiss,action}:Props){
 const {playlist,hash,entries}=job;
 const [mode,setMode]=useState<'auto'|'existing'|'new'>(job.target?'existing':'auto');
 const [name,setName]=useState(playlist.name);
 const [items,setItems]=useState<Target[]>(job.target?[job.target]:[]);
 const [url,setUrl]=useState(job.target?.url||'');
 const [includeCompleted,setIncludeCompleted]=useState(false);
 const [op,setOp]=useState<number>();
 const [group,setGroup]=useState<Group>('add');
 const [limit,setLimit]=useState(50);
 const requested=op!==undefined&&op===current.operation;
 const preview=requested&&!busy?current.preview:null;
 const chosen=items.find(item=>optionValue(item)===url);
 const completed=Object.values(entries).filter(e=>['added','existing'].includes(e.status)).length;
 const canPreview=mode==='existing'?!!chosen:mode==='new'?!!name.trim():true;
 const canSwitch=job.target&&completed>0&&(mode==='new'||mode==='existing'&&url!==job.target.url||mode==='auto'&&job.target.name!==playlist.name);
 const groups=preview?.groups;
 const rows=groups?.[group]??[];
 const add=groups?.add.length??0;
 const noChange=!add&&!groups?.existing.length;

 useEffect(()=>{
  if(!requested||!current.targets)return;
  setItems(current.targets);
  if(!current.targets.some(t=>optionValue(t)===url))setUrl('');
 },[requested,current.operation,current.targets?.length]);
 useEffect(()=>{
  if(!preview)return;
  setGroup((Object.keys(categories) as Group[]).find(key=>preview.groups[key].length>0)??'add');
  setLimit(50);
 },[preview?.token]);

 async function request(route:'/preview'|'/targets'){
  setOp(undefined);
  const choice={mode,url:mode==='existing'?chosen?.url:undefined,name:mode==='existing'?chosen?.name:name.trim(),includeCompleted:!!canSwitch&&includeCompleted};
  const result=await action(route,{hash,choice});
  setOp(result?.operation);
 }
 async function confirm(){
  if(!preview||noChange||busy)return;
  const result=await action('/import',{hash,token:preview.token});
  if(result)onDismiss();
 }
 return <Modal label="导入预览" onDismiss={onDismiss}>
  <div className="preview">
   <div className="preview-heading">
    <h2>导入预览</h2>
    <button className="icon-button" aria-label="关闭预览" onClick={onDismiss}><X size={19}/></button>
   </div>
   <div className="preview-route"><span>{playlist.name}</span><ArrowRight size={16} aria-hidden="true"/><strong>{label}</strong></div>
   {error&&<p className="notice" role="alert">{error}</p>}
   {busy&&<div className="preview-wait" role="status">
    <span>{current.message||'正在读取目标歌单…'}</span>
    {current.running&&<button onClick={()=>action('/stop',{operation:current.operation})}>暂停</button>}
   </div>}
   {!busy&&!preview&&<>
    <div className="preview-modes" role="group" aria-label="导入方式">
     {([['auto','同名歌单'],['existing','已有歌单'],['new','新建歌单']] as const).map(([value,title])=>
      <button key={value} aria-pressed={mode===value} onClick={()=>{setMode(value);setOp(undefined);setIncludeCompleted(false)}}>{title}</button>)}
    </div>
    {mode==='auto'&&<p>将查找「{playlist.name}」。若未找到，确认导入后会新建同名歌单。</p>}
    {mode==='new'&&<label>新歌单名称<input aria-label="新歌单名称" maxLength={200} value={name} onChange={e=>{setName(e.target.value);setOp(undefined)}}/></label>}
    {mode==='existing'&&<>
     <div className="preview-library"><label htmlFor="playlist-destination">目标歌单</label>
      <button onClick={()=>request('/targets')}><RefreshCw size={14}/> {items.length?'刷新资料库':'读取资料库'}</button>
     </div>
     <select id="playlist-destination" value={url} onChange={e=>{setUrl(e.target.value);setIncludeCompleted(false);setOp(undefined)}}>
      <option value="" disabled>请选择目标歌单</option>
      {items.map((t,i)=><option key={t.url||i} value={optionValue(t)}>
       {t.name} · {t.url?targetId(t.url):'预览时核对 ID'}</option>)}
     </select>
     {chosen?.url&&<div className="preview-link"><TargetLink target={chosen}/></div>}
     <small>从已登录的播放器资料库选择。遇到同名歌单，请打开链接核对 ID。</small>
    </>}
    {canSwitch&&<label className="preview-include"><input type="checkbox" checked={includeCompleted} onChange={e=>setIncludeCompleted(e.target.checked)}/> 也预览上次已确认的 {completed} 首</label>}
    {requested&&current.message&&<p role="status" className="notice">{current.message}</p>}
    <div className="actions"><button onClick={onDismiss}>返回核对</button>
     <button className="primary" disabled={!canPreview} onClick={()=>request('/preview')}>生成预览</button>
    </div>
    <small>生成预览只读取资料库，不会创建歌单或添加歌曲。</small>
   </>}
   {preview&&groups&&<>
    <div className="preview-target"><TargetLink target={preview.target}/>
     {!preview.target.create&&<small>已读取 {preview.memberCount} 首歌曲</small>}
    </div>
    {preview.target.ambiguous&&<p className="notice">资料库中存在重名歌单。提交时若无法确认所选 ID，助手将停止写入。</p>}
    {preview.switching&&<small>确认后助手将按新目标记录进度，原歌单保持不变。</small>}
    <div className="preview-summary"><strong>将新增 {add} 首</strong><span>来源共 {playlist.tracks.length} 首</span></div>
    <div className="preview-groups" role="group" aria-label="预览分类">
     {(Object.keys(categories) as Group[]).map(key=><button key={key} aria-pressed={group===key} onClick={()=>{setGroup(key);setLimit(50)}}>
      {categories[key]} <b>{groups[key].length}</b>
     </button>)}
    </div>
    {!!(preview.attention.length||preview.retries.length)&&<small className="preview-warning">{[preview.attention.length&&preview.attention.length+' 首建议核对版本',preview.retries.length&&preview.retries.length+' 首为手动重试'].filter(Boolean).join('，')}。</small>}
    <div className="preview-tracks" key={group} aria-label={categories[group]}>
     {rows.slice(0,limit).map(i=>{
      const track=playlist.tracks[i],entry=entries[i],recording=entry?.candidate;
      return <div key={i}><span>{track.entryId??i+1}</span>
       <div><strong>{track.name}</strong> · {track.artist}
        {recording&&<small>{label} · {recording.name} · {recording.artist}{recording.album?' · '+recording.album:''}</small>}
        {entry?.status==='pending'&&<small>上次提交待复核</small>}
        {entry?.reason&&needsReview(entry)&&<small className="preview-warning">{entry.reason}</small>}
       </div>
      </div>;
     })}
     {!rows.length&&<p>此分类没有歌曲</p>}
     {rows.length>limit&&<button onClick={()=>setLimit(n=>n+50)}>显示更多</button>}
    </div>
    <div className="actions">
     <button onClick={()=>setOp(undefined)}>更换目标</button>
     <button onClick={onDismiss}>返回核对</button>
     <button className="primary" disabled={noChange} onClick={confirm}><Check size={16}/>{add?'确认导入 '+add+' 首':noChange?'无需新增':'确认已有歌曲'}</button>
    </div>
   </>}
  </div>
 </Modal>;
}
