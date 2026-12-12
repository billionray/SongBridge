import {browserOptions} from '../browser-helper/platform.mjs';
import {chromium} from '../browser-helper/node_modules/playwright-core/index.mjs';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
const browser=await chromium.launch({...browserOptions(),headless:true,chromiumSandbox:true});
try{
 const p=await browser.newPage();p.setDefaultTimeout(6000);
 await p.route('http://127.0.0.1:5173/**',async route=>{
  const response=await worker.fetch(new Request(route.request().url()));
  await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
 });
 await p.goto('http://127.0.0.1:5173');
 await p.getByRole('group',{name:'来源平台'}).getByRole('button',{name:'Apple Music',exact:true}).click();
 assert.equal(await p.getByRole('button',{name:'读取歌单',exact:true}).count(),1);
 assert.ok(await p.getByLabel('Apple Music 本地助手连接码').isVisible());
 await p.getByRole('group',{name:'来源平台'}).getByRole('button',{name:'YouTube Music',exact:true}).click();
 assert.equal(await p.getByRole('button',{name:'读取歌单',exact:true}).count(),1);
 assert.ok(await p.getByLabel('YouTube Music 本地助手连接码').isVisible());
 await p.getByRole('group',{name:'来源平台'}).getByRole('button',{name:'Spotify',exact:true}).click();
 assert.equal(await p.getByRole('button',{name:'读取歌单',exact:true}).count(),1);
 assert.ok(await p.getByLabel('Spotify 本地助手连接码').isVisible());
 await p.getByRole('button',{name:'读取歌单'}).click();
 assert.ok(await p.getByRole('alert').isVisible());assert.equal(await p.evaluate(()=>document.activeElement.id),'source-link');
 await p.goto('http://127.0.0.1:5173/?spotify='+'a'.repeat(22));
 assert.equal(await p.getByLabel(/Spotify 歌单链接/).inputValue(),'https://open.spotify.com/playlist/'+'a'.repeat(22));
 await p.getByRole('button',{name:'读取歌单'}).click();assert.equal(await p.evaluate(()=>document.activeElement.id),'player-code');
 await p.getByLabel(/Spotify 歌单链接/).fill('spotify:playlist:'+'a'.repeat(22));
 await p.getByLabel('Spotify 本地助手连接码').fill('demo');
 await p.route('http://127.0.0.1:17321/spotify-player',async r=>{
  assert.equal(r.request().postDataJSON().id,'a'.repeat(22));
  await r.fulfill({json:{schemaVersion:1,name:'播放器样例',source:{platform:'spotify'},tracks:[{entryId:'1',id:'track',name:'Song',artist:'Artist',album:''}],warning:'已核对 1 / 1 项'}});
 });
 await p.getByRole('button',{name:'读取歌单'}).click();await p.getByText('已核对 1 / 1 项').waitFor();
 assert.equal(await p.getByLabel('歌单名称').inputValue(),'播放器样例');
 await p.getByRole('button',{name:'更换来源'}).click();
 const file=(name,items)=>({name:name+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({playlists:[{name,items:items.map(trackName=>({track:{trackName,artistName:'Singer'}}))}]}))});
 await p.locator('input[type=file]').setInputFiles([file('First',['Apple','Missing']),file('Second',['Last'])]);
 await p.getByLabel('选择歌单').selectOption('0');assert.equal(await p.getByLabel('歌单名称').inputValue(),'First');
 let helperJob,matching=false;
 await p.route('http://127.0.0.1:17321/**',async route=>{
  if(new URL(route.request().url()).pathname.endsWith('/scan')){
   const {playlist,selectionMode}=route.request().postDataJSON();
   assert.equal(selectionMode,'strict');
   matching=true;
   helperJob={hash:'review-test',playlist,entries:{0:{status:'matched',risk:'consistent',candidates:[{id:'live',name:'Apple (Live)',artist:'Singer'}]},1:{status:'matched',risk:'credits',reason:'唯一候选，完整艺人署名对应',candidate:{id:'unique',name:'Destination',artist:'Singer'}}}};
  }
  if(new URL(route.request().url()).pathname.endsWith('/select')){
   const {index,id}=route.request().postDataJSON();assert.ok(matching);helperJob.entries[index].candidate=helperJob.entries[index].candidates.find(c=>c.id===id);matching=false;
  }
  if(new URL(route.request().url()).pathname.endsWith('/check')){
   const {index,checked}=route.request().postDataJSON();helperJob.entries[index].checked=checked;
  }
  if(new URL(route.request().url()).pathname.endsWith('/continue'))assert.equal(route.request().postDataJSON().hash,helperJob.hash);
  return route.fulfill({json:{protocol:14,job:helperJob,matching,running:matching,message:'就绪'}});
 });
 await p.getByLabel('助手连接码',{exact:true}).fill('demo');
 await p.getByRole('button',{name:'连接助手',exact:true}).click();
 const panel=p.getByRole('region',{name:'Apple Music 导入'});
 await panel.getByRole('button',{name:'开始匹配'}).click();
 await panel.getByLabel('浏览器版本 1').selectOption('live');
 await panel.getByText('Apple (Live)',{exact:true}).first().waitFor();
 await panel.getByLabel('核对视图').selectOption('review');
 assert.equal(await panel.locator('tbody tr').count(),1);
 assert.equal(await panel.getByLabel('浏览器选择 Missing').isChecked(),false);
 assert.match(await panel.locator('tbody tr').innerText(),/Destination · Singer/);
 assert.match(await panel.locator('tbody tr').innerText(),/唯一候选，完整艺人署名对应/);
 await panel.getByLabel('浏览器选择 Missing').click();
 await panel.locator('input[aria-label="浏览器选择 Missing"]:checked').waitFor();
 await panel.getByLabel('浏览器选择 Missing').click();
 await panel.locator('input[aria-label="浏览器选择 Missing"]:not(:checked)').waitFor();
 await panel.getByRole('button',{name:'继续匹配'}).click();
 await panel.getByLabel('核对视图').selectOption('unchecked');
 assert.equal(await panel.locator('tbody tr td').first().innerText(),'2');
 assert.equal(await panel.locator('tbody tr').count(),1);
 await panel.getByLabel('浏览器选择 Missing').click();
 await panel.getByText('没有未选择的歌曲').waitFor();
 assert.ok(await panel.getByRole('button',{name:'预览导入'}).isEnabled());
 await panel.getByLabel('核对视图').selectOption('all');
 assert.equal(await panel.locator('tbody tr').count(),2);
 await panel.getByLabel('浏览器选择 Missing').click();
 await panel.locator('input[aria-label="浏览器选择 Missing"]:not(:checked)').waitFor();
 await p.reload();
 await p.getByLabel('助手连接码',{exact:true}).fill('demo');
 await p.getByRole('button',{name:'恢复本地任务',exact:true}).click();
 await panel.getByRole('button',{name:'继续匹配'}).waitFor();
 assert.equal(await p.getByLabel('歌单名称').inputValue(),'First');
 assert.equal(await panel.getByLabel('浏览器选择 Missing').isChecked(),false);
 assert.equal(await p.getByRole('button',{name:'API 导入'}).count(),0);
 for(const [target,key] of [['Spotify','spotify'],['YouTube Music','ytmusic']]){
  let job=null;
  await p.route('**/*?platform='+key,async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/scan'){
    const {playlist}=route.request().postDataJSON();
    job={hash:key,playlist,entries:{1:{status:'matched',risk:'credits',reason:'唯一候选，完整艺人署名对应',candidate:{name:'Missing',artist:'Singer',id:'test'}}}};
   }
   await route.fulfill({json:{protocol:14,job,running:false,matching:false,message:'就绪'}});
  });
  await p.getByRole('group',{name:'目标平台'}).getByRole('button',{name:target,exact:true}).click();
  const pane=p.getByRole('region',{name:target+' 导入'});
  await pane.getByRole('button',{name:'开始匹配'}).click();
  await pane.getByRole('button',{name:'继续匹配'}).waitFor();
  assert.ok(await pane.getByRole('button',{name:'下载报告'}).isVisible());
  const rowText=await pane.locator('tbody tr').last().innerText();
  assert.match(rowText,/Missing · Singer/);assert.match(rowText,/唯一候选，完整艺人署名对应/);
  assert.equal(await pane.getByRole('textbox',{name:/目标歌单链接/}).count(),0);
 }
 await p.getByRole('group',{name:'目标平台'}).getByRole('button',{name:'Apple Music'}).click();
 assert.equal(await panel.getByLabel('浏览器选择 Missing').isChecked(),false);
 await p.setViewportSize({width:390,height:844});
 await panel.getByRole('button',{name:'Missing',exact:true}).click();
 await panel.getByRole('button',{name:'返回清单'}).click();
 assert.ok(await panel.getByLabel('浏览器选择 Missing').isVisible());
 // The active helper job can differ from the loaded source after a reconnect.
 // Its progress, track rows and index-based actions must all refer to the same snapshot.
 const savedTrack={id:'saved-id',name:'Helper-only track',artist:'Helper singer',album:''};
 helperJob={hash:'different-job',playlist:{...helperJob.playlist,name:'Other job',tracks:[savedTrack]},
  entries:{0:{status:'matched',risk:'consistent',checked:true,candidate:{id:'target-id',name:'Target recording',artist:'Helper singer'}}}};
 matching=true;
 await panel.getByRole('button',{name:'Helper-only track',exact:true}).waitFor();
 assert.equal(await panel.locator('tbody tr').count(),1);
 assert.equal(await panel.getByLabel('浏览器选择 Helper-only track').isChecked(),true);
 assert.equal(await p.getByLabel('歌单名称').inputValue(),'First');
 matching=false;
 await panel.getByRole('button',{name:'返回当前来源清单'}).click();
 await p.getByRole('button',{name:'Missing',exact:true}).waitFor();
 assert.equal(await panel.locator('tbody tr').count(),0);
 await panel.getByRole('button',{name:'加载助手任务清单'}).click();
 await panel.getByRole('button',{name:'Helper-only track',exact:true}).waitFor();
 assert.equal(await p.getByLabel('歌单名称').inputValue(),'Other job');
 // A running Spotify job must be reachable from the default Apple tab without another file.
 await p.reload();
 let online=true,running=true,paused=false;
 const restored={...helperJob,playlist:{...helperJob.playlist,tracks:[{...savedTrack,entryId:'4',isrc:'XX1'}]}};
 await p.route('http://127.0.0.1:17321/**',async route=>{
  if(!online)return route.abort();
  const url=new URL(route.request().url()),platform=url.searchParams.get('platform');
  if(url.pathname==='/stop'){
   assert.equal(platform,'spotify');assert.equal(route.request().postDataJSON().operation,7);
   running=false;paused=true;
  }
  await route.fulfill({json:{protocol:14,activePlatform:running?'spotify':null,operation:7,running,matching:running&&platform==='spotify',job:platform==='spotify'?restored:null}});
 });
 await p.getByLabel('助手连接码',{exact:true}).fill('demo');
 await p.getByRole('button',{name:'恢复本地任务'}).click();
 const spotify=p.getByRole('region',{name:'Spotify 导入'});
 await spotify.getByRole('button',{name:'暂停'}).waitFor();
 assert.equal(await spotify.locator('tbody td').first().innerText(),'4');
 online=false;
 await p.getByText(/助手连接已断开/).waitFor();
 assert.ok(await p.getByRole('button',{name:'连接助手',exact:true}).isEnabled());
 assert.ok(await p.getByRole('button',{name:'更换来源'}).isEnabled());
 online=true;
 await p.getByRole('button',{name:'连接助手',exact:true}).click();
 await spotify.getByRole('button',{name:'暂停'}).click();
 await spotify.locator('button:not([disabled])').filter({hasText:'开始匹配'}).waitFor();
 assert.ok(paused);
 await p.getByRole('button',{name:'更换来源'}).click();
 const updated={...restored.playlist,tracks:[{...restored.playlist.tracks[0],isrc:'XX2'}]};
 await p.locator('input[type=file]').setInputFiles({name:'updated.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(updated))});
 await spotify.getByRole('button',{name:'加载助手任务清单'}).waitFor();
 assert.equal(await spotify.getByRole('button',{name:/预览导入/}).count(),0);
 console.log('PASS: source loading, review, restore, reconnect, active platform pause, changed metadata and mobile navigation');
}finally{await browser.close()}

