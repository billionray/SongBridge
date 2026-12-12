import assert from 'node:assert/strict';
import {chromium} from '../browser-helper/node_modules/playwright-core/index.mjs';
import {browserOptions} from '../browser-helper/platform.mjs';
import {classify,chooseDestination} from '../browser-helper/preview.mjs';
import {protocol} from '../browser-helper/policy.mjs';
import worker from '../dist/server/index.js';

const browser=await chromium.launch({...browserOptions(),headless:true,chromiumSandbox:true});
try{
 const p=await browser.newPage({viewport:{width:1200,height:850}});
 p.setDefaultTimeout(6500);
 const titles=['夜に駆ける','晴天','夜に駆ける','Hello','春の歌','Missing','月光'];
 const tracks=titles.map((name,i)=>({entryId:String(i+1),name,artist:['YOASOBI','周杰伦','YOASOBI','Adele','Spitz','A','B'][i],id:String(i)}));
 const playlist={name:'我的收藏',source:{platform:'netease'},tracks};
 const entries=tracks.map((t,i)=>({status:['matched','matched','matched','review','pending','unmatched','matched'][i],
  checked:i===0?undefined:i<3,risk:i===0?'credits':'none',candidate:i===3||i===5?undefined:{...t,id:i===2?'0':t.id}}));
 const job={playlist,hash:'demo',entries};
 const library=['p.first','p.second'].map(id=>({name:'通勤歌单',url:'https://music.apple.com/cn/library/playlist/'+id}));
 let state={protocol,job,running:false,operation:0,message:'就绪'},imports=0,lastChoice;
 await p.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.port==='17321'){
   if(req.method()==='POST'){
    const d=req.postDataJSON();assert.equal(d.hash,job.hash);
    const old=state.preview;
    state={protocol,job,running:false,operation:state.operation+1};
    if(url.pathname==='/selection-mode')job.selectionMode=d.selectionMode;
    else if(url.pathname==='/targets')state.targets=library;
    else if(url.pathname==='/preview'){
     lastChoice=d.choice;
     const target=chooseDestination(library,d.choice,job);
     const ids=new Set(target.create?[]:['1']);
     state.preview={...classify(job,target,ids),memberCount:ids.size,target,token:'preview-'+state.operation};
    }else if(url.pathname==='/import'){
     assert.equal(d.token,old.token);assert.equal(d.indices,undefined);imports++;
    }else throw Error(url.pathname);
   }
   return route.fulfill({json:state});
  }
  if(url.port!=='5173')return route.abort();
  const res=await worker.fetch(new Request(url));
  await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())});
 });
 await p.goto('http://127.0.0.1:5173');
 const button=name=>p.getByRole('button',{name,exact:true});
 await p.getByLabel('助手连接码',{exact:true}).fill('demo');
 await button('恢复本地任务').click();
 const policy=p.getByLabel('匹配策略',{exact:true});
 assert.equal(await policy.inputValue(),'strict');
 await p.getByText('已勾选 2 首',{exact:true}).waitFor();
 await policy.selectOption('relaxed');
 await p.getByText('已勾选 3 首',{exact:true}).waitFor();
 await button('预览导入').click();
 const dialog=p.getByRole('dialog',{name:'导入预览'});
 await dialog.waitFor();
 await button('已有歌单').click();
 assert.ok(await button('生成预览').isDisabled());
 await button('读取资料库').click();
 await dialog.getByLabel('目标歌单',{exact:true}).selectOption(library[1].url);
 await button('生成预览').click();
 await button('确认导入 1 首').waitFor();
 assert.equal(await dialog.locator('a').getAttribute('href'),library[1].url);
 assert.equal(lastChoice.url,library[1].url);
 for(const group of ['待新增','已存在','源内重复','版本待确认','提交待复核','未找到或未匹配','未勾选']){
  assert.ok(await button(group+' 1').isVisible(),group);
 }
 if(process.env.SONGBRIDGE_TEST_SHOTS)await dialog.screenshot({path:process.env.SONGBRIDGE_TEST_SHOTS+'/desktop.png'});
 await p.setViewportSize({width:375,height:810});
 assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
 if(process.env.SONGBRIDGE_TEST_SHOTS)await dialog.screenshot({path:process.env.SONGBRIDGE_TEST_SHOTS+'/mobile.png'});
 await button('已存在 1').click();
 await dialog.getByText('晴天',{exact:true}).waitFor();
 await button('更换目标').click();
 await button('新建歌单').click();
 await dialog.getByLabel('新歌单名称').fill('   ');
 assert.ok(await button('生成预览').isDisabled());
 await dialog.getByLabel('新歌单名称').fill('旅行');
 await button('生成预览').click();
 await dialog.getByText('将新建「旅行」').waitFor();
 assert.equal(imports,0);
 await button('返回核对').click();
 assert.equal(imports,0);
 await button('预览导入').click();
 await button('生成预览').click();
 await button('确认导入 2 首').click();
 await dialog.waitFor({state:'hidden'});
 assert.equal(imports,1);
 assert.equal(lastChoice.mode,'auto');
 console.log('PASS: three destination modes, read-only preview, seven groups, mobile layout and explicit confirmation');
}finally{await browser.close()}
