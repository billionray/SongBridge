import test from 'node:test';
import assert from 'node:assert/strict';
import {uniqueTarget,validateJob} from './policy.mjs';
import {containsSong} from './membership.mjs';
import {chooseCandidate} from './core.mjs';
test('单个同名目标继续使用，多个同名目标停止',()=>{
 assert.equal(uniqueTarget([{id:'a'}]).id,'a');assert.equal(uniqueTarget([]),null);
 assert.throws(()=>uniqueTarget([{id:'a'},{id:'b'}]),/多个同名/);
});
test('保持导出名称，拒绝空名称和错误歌曲格式',()=>{
 assert.equal(validateJob({name:'我喜欢的音乐',tracks:[{name:'晴天',artist:'周杰伦'}]}).name,'我喜欢的音乐');
 assert.throws(()=>validateJob({name:' ',tracks:[{name:'a',artist:'b'}]}));
 assert.throws(()=>validateJob({name:'a',tracks:[{name:'a'}]}));
});
test('已存在歌曲按目录 ID 确认，现场版不与原版混淆',()=>{
 const songs=[{id:'1',name:'晴天',artist:'周杰伦'}];
 assert.ok(containsSong(songs,{id:'1',name:'晴天',artist:'周杰伦'}));
 assert.equal(containsSong(songs,{id:'2',name:'晴天',artist:'周杰伦'}),false);
 assert.equal(containsSong(songs,{id:'3',name:'晴天 (Live)',artist:'周杰伦'}),false);
 assert.equal(containsSong(songs,{id:'4',name:'晴天',artist:'其他人'}),false);
});
test('翻唱与现场版本不自动替代原曲，多个版本需确认',()=>{
 const track={name:'晴天',artist:'周杰伦'};
 assert.equal(chooseCandidate(track,[{id:'1',name:'晴天 (Live)',artist:'周杰伦'}]),null);
 assert.equal(chooseCandidate(track,[{id:'1',name:'晴天',artist:'其他人'}]),null);
 assert.equal(chooseCandidate(track,[{id:'1',...track},{id:'2',...track}]),null);
});

test('继续匹配按勾选状态跳过已选和已写入的记录',async()=>{
 const {needsContinuedMatch}=await import('./policy.mjs');
 for(const e of [undefined,{status:'review'},{status:'matched',checked:false,userReviewed:true}])assert.ok(needsContinuedMatch(e));
 for(const e of [{status:'matched'},{status:'matched',checked:true},...['pending','shelved','added','existing'].map(status=>({status,checked:false}))])assert.equal(needsContinuedMatch(e),false);
});

test('从歌单详情或无侧栏页面查找目标，直接打开国区资料库',async()=>{
 const {findTarget}=await import('./membership.mjs');
 const calls=[];
 const page={goto:async url=>{calls.push(url);throw Error('已记录导航')}};
 await assert.rejects(findTarget(page,'j-pop'),/已记录导航/);
 assert.deepEqual(calls,['https://music.apple.com/cn/library/all-playlists']);
});

test('用所选版本实际命中的搜索词在两个视图重定位，仅接受原 ID',async()=>{
 const {locateSelected}=await import('./web.mjs');
 const track={name:'So Precious',artist:'亜咲花'},hit={id:'1880626445',query:'So Precious Asaka',expanded:true};
 for(const candidate of [hit,{id:hit.id}]){
  const requests=[];
  const found=await locateSelected(null,track,{candidate,candidates:[hit]},async(_,q,expanded)=>{
   requests.push([q,expanded]);return expanded?[{id:'TV Size'}]:[hit];
  });
  assert.equal(found.id,hit.id);assert.deepEqual(requests,[[hit.query,true],[hit.query,false]]);
 }
 await assert.rejects(locateSelected(null,track,{candidate:{id:hit.id}},async(_,q)=>{
  assert.equal(q,'So Precious 亜咲花');return [{id:'other'}];
 }),/暂未找到/);
});

test('只读步骤超时后最多重试一次，暂停时不再重试',async()=>{
 const {retryRead}=await import('./web.mjs');let calls=0;
 const result=await retryRead(async()=>{if(!calls++)throw Error('Timeout');return 'ok'},async()=>{});
 assert.equal(result,'ok');assert.equal(calls,2);
 await assert.rejects(retryRead(async()=>{throw Error('Timeout')},async()=>{},()=>true),/Timeout/);
});

test('目标 ID 确认已提交和搁置项；部分读取不撤销既有确认',async()=>{
 const {confirmMember}=await import('./membership.mjs');
 const target={url:'https://music.apple.com/library/playlist/p.one'};
 for(const status of ['pending','shelved','added']){
  const e={status,candidate:{id:'42'},error:'old'};assert.ok(confirmMember(e,new Set(['42']),target));
  assert.equal(e.status,'added');assert.equal(e.error,undefined);assert.equal(e.verifiedTarget,target.url);
  assert.equal(confirmMember(e,new Set(),target),false);assert.equal(e.status,'added');
 }
});

test('只清除元数据变化行的旧匹配，历史手选和已提交版本需要再次确认',async()=>{
 const {reconcile,sameTrack,selected}=await import('./policy.mjs');
 const t={id:'1',name:'A',artist:'Singer',artists:['Singer'],duration:100000,isrc:'OLD'};
 const playlist=validateJob({name:'Test',tracks:[t,t]});
 const old={status:'matched',candidate:{id:'A'}};
 for(const patch of [{isrc:'NEW'},{duration:130000},{artists:['Other']}]){
  const next=validateJob({name:'Test',tracks:[{...t,...patch},t]});
  assert.equal(sameTrack(playlist.tracks[0],next.tracks[0],0),false);
  const job={playlist,entries:{0:old,1:old}};
  const updated=reconcile(job,next,'next');
  assert.equal(updated.entries[0],undefined);
  assert.equal(updated.entries[1],old);
  for(const change of [{userReviewed:true},{status:'pending'},{status:'added'},{status:'existing'}]){
   job.entries[0]={...old,...change};
   const row=reconcile(job,next,'next').entries[0];
   assert.equal(row.previous.candidate.id,'A');
   assert.equal(selected(row),false);
   assert.equal(row.candidate,undefined);
  }
 }
});

test('只读播放器搜索允许一次超时重试，暂停后不重试',async()=>{
 const {searchPlayer}=await import('./platform-player.mjs');
 let attempts=0;
 const page={goto:async(_,opts)=>{attempts++;assert.equal(opts.timeout,45000);throw Error('Timeout')},waitForTimeout:async()=>{}};
 await assert.rejects(searchPlayer(page,'spotify','One'),/Timeout/);assert.equal(attempts,2);
 await assert.rejects(searchPlayer(page,'spotify','One',()=>true),/Timeout/);assert.equal(attempts,3);
});

test('已有目标必须来自当前资料库，重名须按 ID 选择，指定新名称不可覆盖现有歌单',async()=>{
 const {chooseDestination}=await import('./preview.mjs');
 const job={playlist:{name:'Mix'}};
 const one={name:'Mix',url:'https://music.apple.com/cn/library/playlist/p.one'};
 const two={...one,url:one.url.replace('one','two')};
 const items=[one,two];
 assert.throws(()=>chooseDestination(items,{mode:'auto'},job),/多个同名/);
 assert.throws(()=>chooseDestination(items,{mode:'existing',name:'Mix',url:'unknown'},job),/移除或改名/);
 assert.throws(()=>chooseDestination(items,{mode:'new',name:' Mix '},job),/已存在/);
 assert.deepEqual(chooseDestination(items,{mode:'existing',...two},job),{...two,ambiguous:true});
 assert.equal(chooseDestination([],{mode:'new',name:' 通勤 '},job).name,'通勤');
 const {resolveTargetButton}=await import('./web.mjs');
 const item={isVisible:async()=>true,evaluate:async()=>[]};
 const menu={last:()=>menu,getByRole:()=>menu,all:async()=>[item]};
 await assert.rejects(resolveTargetButton(menu,'Mix',{...two,ambiguous:true}),/无法区分/);
});

test('预览每个来源条目只归一类，换目标默认不重复导入上次已确认和待复核歌曲',async()=>{
 const {classify}=await import('./preview.mjs');
 const statuses=['added','existing','pending','matched','matched','matched','review','unmatched','matched'];
 const entries=statuses.map((status,i)=>({status,candidate:i===6||i===7?undefined:{id:String(i===4?3:i)},checked:i!==8}));
 const job={target:{url:'old'},playlist:{tracks:statuses},entries};
 const before=JSON.stringify(job);
 const normal=classify(job,{url:'new'},new Set(['5']));
 assert.deepEqual(normal.groups,{add:[3],existing:[5],duplicate:[4],review:[6],pending:[2],missing:[7],unselected:[0,1,8]});
 const optedIn=classify(job,{url:'new'},new Set(['5']),true);
 assert.deepEqual(optedIn.groups.add,[0,1,3]);
 const same=classify(job,{url:'old'},new Set(['0','1','5']));
 assert.deepEqual(same.retries,[2]);
 assert.deepEqual(same.groups.existing,[0,1,5]);
 assert.equal(JSON.stringify(job),before);
});

test('同一歌曲有待复核提交时，重复来源不能绕过手动重试',async()=>{
 const {classify}=await import('./preview.mjs');
 const candidate={id:'1'},target={url:'old'};
 const entries=[{status:'matched',candidate},{status:'pending',candidate,checked:false}];
 const job={target,playlist:{tracks:[{},{}]},entries};
 const result=()=>classify(job,target,new Set());
 assert.deepEqual(result().groups.add,[]);
 assert.deepEqual(result().groups.pending,[0,1]);
 entries[1].checked=true;
 assert.deepEqual(result().groups.add,[1]);
 assert.deepEqual(result().groups.duplicate,[0]);
 assert.deepEqual(result().retries,[1]);
});
