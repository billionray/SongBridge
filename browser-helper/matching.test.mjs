import test from 'node:test';
import assert from 'node:assert/strict';
import {prepare,rank,originalQuery,matchTrack} from './matching.mjs';
import {reading} from './reading.mjs';
import {selected,needsReview,needsContinuedMatch} from './policy.mjs';

const song=(name,artist,extra={})=>({id:'good',name,artist,...extra});
test('唯一候选、替代版本、署名和时长差异均保留自动勾选与核对提醒',async()=>{
 const track=song('One','Alpha',{duration:180000});
 for(const candidate of [song('Other','Alpha'),song('One','Beta'),song('One (Live)','Alpha'),song('One','Alpha / Beta'),song('One','Alpha',{duration:380000})]){
  const result=await matchTrack(track,'auto',reading,async function*(){yield [candidate]});
  const e={...result,status:'matched'};
  assert.equal(e.candidate?.id,'good',candidate.name);
  assert.equal(needsReview(e),true,e.reason);
  assert.equal(selected(e),true,e.reason);
  assert.equal(needsContinuedMatch(e),false);
  assert.equal(selected({...e,checked:true}),true);
  assert.equal(selected({...e,checked:false}),false);
 }
});
test('时长差异超过四秒时继续读取展开页，优先选中时长接近的版本',async()=>{
 const track=song('One','Alpha',{album:'Wish',duration:180000});
 const distant={...track,id:'far',duration:380000};
 const near={...track,id:'near',duration:184000,album:'Another'};
 const single=await match(track,[distant]);
 assert.equal(single.risk,'duration');assert.match(single.reason,/200 秒/);
 const result=await matchTrack(track,'auto',reading,async function*(){yield [distant];yield [near]});
 assert.equal(result.candidate.id,'near');
 assert.equal(result.risk,'consistent');
});
async function match(t,list,mode='smart',override){
 const source=await prepare(t,mode,reading,override);
 return rank(t,list,mode,source,reading);
}
async function both(a,b,bad,mode){
 for(const [t,good] of [[a,b],[b,a]]){
  const result=await match(t,[{...bad,id:'bad'},good],mode);
  assert.equal(result.candidate?.id,'good',JSON.stringify([t.name,t.artist,result.reason]));
  assert.equal(result.ordered[0].id,'good');
 }
}
test('现场、伴奏、TV Size 和加速版只列为手选',async()=>{
 for(const mark of ['(Live)','- Off Vocal','- TVSize','- Sped Up Ver.','- Remix','- cover','- バンドVer.']){
  const a=song('Konobasyode '+mark,'A'),b=song('Konobasyode','A');
  for(const [source,c] of [[a,b],[b,a]]){
   const m=await match(source,[c]);assert.equal(m.candidate,undefined);assert.match(m.reason,/版本不同/);
  }
 }
});
test('日文歌名、艺人、混合文字可分别双向匹配；英文保留',async()=>{
 const a=song('RenAi Phakchi - Off Vocal','キミのね');
 const b=song(a.name,'Kimi no ne');
 await both(a,b,song('RenAi Phakchi','Kimi no ne'),'romaji');
 await both(song('夜に駆ける','YOASOBI'),song('Yoru ni Kakeru','YOASOBI'),song('Yoru ni Kakeru','Else'),'romaji');
 const localized=song('恋愛パクチー (Off Vocal)','キミのね');
 const fallback=await matchTrack(a,'auto',reading,async function*(){yield [localized]});
 assert.equal(fallback.kind,'preselected');assert.equal(fallback.ordered.length,1);
 assert.equal(originalQuery(b),'RenAi Phakchi Off Vocal Kimi no ne');
});
test('角色和声优跨字段对应，不混淆角色版',async()=>{
 const t=song('ハレ晴レユカイ～Ver.長門有希～','長門有希 (CV.茅原実里)');
 const c=song('ハレ晴レユカイ','長門有希');
 const wrong=song('ハレ晴レユカイ～Ver.キョン～','キョン (CV.杉田智和)');
 await both(t,c,wrong,'smart');
 await both(song('ハレ晴レユカイ (長門有希 (CV.茅原実里))','長門有希'),c,wrong,'smart');
 const actor=song(c.name,'茅原実里');
 assert.equal((await match(t,[actor])).candidate,undefined);
 await both({...t,album:'OST'},{...actor,album:'OST'},wrong,'smart');
 assert.equal((await match(t,[{...wrong,artist:'キョン (CV.茅原実里)'}])).candidate,undefined);
});
test('多角色配对、普通括号及 feat 跨字段',async()=>{
 const a=song('ここから、ここから','A（ＣＶ：甲） / B (声優:乙)',{artists:['A（ＣＶ：甲）','B (声優:乙)']});
 const b=song(a.name,'B、A');
 const swapped=song(a.name,'A (CV.乙) / B (CV.甲)',{id:'bad'});
 assert.equal((await match(a,[swapped,b])).candidate?.id,'good');
 assert.equal((await match(b,[swapped,a])).kind,'preselected');
 await both(a,b,song(a.name,'C'),'smart');
 await both(song('Song (feat. B)','A'),song('Song','B / A'),song('Song','C'),'smart');
 const group='屋内活動サークル(立山秋航、佐々木恵梨、亜咲花)';
 const p=await prepare(song('Konobasyode - TVSize',group),'smart',reading);
 assert.deepEqual(p.credits,[{person:group,actor:''}]);
});
test('ISRC、版本并列、长音、修正读音和候选理由',async()=>{
 const a=song('歌','歌手',{isrc:'JP123',album:'A'});
 const other=song('歌','歌手',{id:'bad',isrc:'JP222',album:'A'});
 assert.equal((await match(a,[other])).candidate,undefined);
 await both(a,song('Song','Singer',{isrc:'JP123'}),other,'smart');
 const tied=await match(a,[song('歌','歌手'),song('歌','歌手',{id:'dup'})]);assert.equal(tied.candidate.id,'good');assert.equal(tied.risk,'consistent');
 const t=song('夜に駆ける','YOASOBI');
 assert.equal((await match(t,[song('Yoru ni Kaker','YOASOBI')],'romaji')).candidate?.id,'good');
 const p=song('難読','歌手'),c=song('Tōkyō','Singer');
 assert.equal((await match(p,[c],'romaji',{name:'Toukyou',artist:'Singer'})).candidate?.id,'good');
 assert.equal((await match(song('歌（动漫片尾曲）','甲'),[song('歌','甲')])).candidate?.id,'good');
});


test('不同艺人不能仅由歌名的高相似度转写选中，优先同艺人，保留录音冲突',async()=>{
 const t=song('Hoshizora No Monogatari','Artist A');
 const close=song('Hoshizora No Monogatar','Artist B',{id:'tentative'});
 const best=await match(t,[close],'romaji');
 assert.equal(best.candidate,undefined);
 assert.equal((await match(t,[close,song(t.name,t.artist)],'romaji')).candidate?.id,'good');
 assert.equal((await match(t,[{...close,name:'Hoshizora Concert'}],'romaji')).candidate,undefined);
 assert.equal((await match(t,[{...close,name:t.name+' (Live)'}],'romaji')).candidate,undefined);
 assert.equal((await match(song('Ai','A'),[song('Ai','B')],'romaji')).candidate,undefined);
});

test('原始完整署名优先，Hello 不因同名或时长相近错选王杰',async()=>{
 const t=song('Hello','Furui Riho / knoak',{album:'Hello',duration:200000});
 const wrong=song('Hello','王杰',{id:'wrong',album:'Hello',duration:200100}),right=song('Hello','Furui Riho',{id:'1820346750'});
 const terms=[];
 const d=await matchTrack(t,'auto',reading,async function*(q){terms.push(q);yield [wrong,right]});
 assert.deepEqual(terms,['Hello Furui Riho knoak']);assert.equal(d.candidate.id,right.id);assert.equal(d.risk,'credits');
 const fallbackTerms=[];
 const fallback=await matchTrack(t,'auto',reading,async function*(term){
  fallbackTerms.push(term);yield term==='Hello Furui Riho'?[right]:[wrong];
 });
 assert.deepEqual(fallbackTerms,['Hello Furui Riho knoak','Hello Furui Riho']);
 assert.equal(fallback.candidate.id,right.id);assert.equal(fallback.risk,'credits');
 const onlyWrong=await matchTrack(t,'auto',reading,async function*(){yield [wrong]});
 assert.equal(onlyWrong.kind,'preselected');assert.equal(onlyWrong.ordered[0].id,wrong.id);
});
test('独立英文译名保留原始查询候选供手选',async()=>{
 const t=song('夜に駆ける','YOASOBI'),c=song('Into the Night','YOASOBI');
 const d=await matchTrack(t,'auto',reading,async function*(q){yield q==='夜に駆ける YOASOBI'?[c]:[]});
 assert.equal(d.kind,'preselected');assert.equal(d.ordered[0].id,c.id);assert.match(d.reason,/唯一候选/);
});

test('歌名与主艺人分别近似，短字段和双近似需要独立佐证',async()=>{
 const source=song('Aozoramonogatari','Sakurayamada',{duration:190000});
 for(const values of [
  ['Aozoramonogatali','Sakurayamada',undefined,true],
  ['Aozoramonogatari','Sakulayamada',undefined,true],
  ['Aozoramonogatali','Sakulayamada',undefined,false],
  ['Aozoramonogatali','Sakulayamada',194000,true],
  ['Aozoramonogatali','Sakulayamada',194001,false],
  ['Aozoramonogatari','Someone Else',190000,false]
 ]){
  const [name,artist,duration,selected]=values;
  for(const [a,b] of [[source,song(name,artist,{duration})],[song(name,artist,{duration}),source]]){
   const result=await match(a,[b],'romaji');assert.equal(!!result.candidate,selected);
   if(selected)assert.equal(result.risk,'spelling');
  }
 }
 for(const duration of [undefined,190000]){
  const result=await match({...source,name:'Hikari'},[song('Hikaru',source.artist,{duration})],'romaji');
  assert.equal(!!result.candidate,!!duration);
 }
});
test('原文与仅歌名查询翻页，修正读音只参与比对，手选保持原顺序',async()=>{
 const source=song('難読 (Live)','歌手 / 別名'),terms=[];
 for(const mode of ['exact','smart','romaji','auto']){
  const result=await matchTrack(source,mode,reading,async function*(term){
   terms.push(term);yield [song('Independent title','Another',{id:'first'})];
   yield [song('Unrelated','Nobody',{id:'second'})];
  },{name:'Yomikata',artist:'Singer'});
  assert.equal(result.candidate,undefined);assert.deepEqual(result.ordered.map(c=>c.id),['first','second']);
 }
 assert.deepEqual(terms,Array.from({length:4},()=>['難読 Live 歌手 別名','難読 Live 歌手','難読 Live','难読 Live 歌手 别名','难読 Live 歌手','难読 Live']).flat());assert.equal(originalQuery(song('Hello','')),'Hello');
});
test('同一录音按专辑、时长距离和原始顺序选择发行版',async()=>{
 const t=song('Hello','Furui Riho',{album:'A',duration:100000});
 const list=[['other','B',100000],['far','A',102300],['near','A',101000],['tie','A',99000]].map(([id,album,duration])=>({...t,id,album,duration}));
 const result=await match(t,list,'smart');assert.equal(result.candidate.id,'near');assert.equal(result.risk,'consistent');
});

test('艺名、角色及声优分字段换序，CV 近似标橙，完整署名优先',async()=>{
 const artist=song('Track','佐咲紗花'),roman=song('Track','Sayaka Sasaki');
 for(const [a,b] of [[artist,roman],[roman,artist]]){
  const result=await match(a,[b],'romaji');assert.equal(result.candidate?.id,b.id);assert.equal(result.risk,'consistent');
 }
 const jp=song('Koi no Uta','北白川たまこ (CV: 洲崎 綾)');
 const actor=name=>song(jp.name,'Tamako Kitashirakawa (CV: '+name+')',{id:name});
 for(const [name,risk] of [['Aya Suzaki','consistent'],['Aya Suzuki','credits']]){
  const en=actor(name);
  for(const [a,b] of [[jp,en],[en,jp]]){
   const result=await match(a,[b],'romaji');assert.equal(result.candidate?.id,b.id);assert.equal(result.risk,risk);
   if(risk==='credits')assert.match(result.reason,/CV 拼写接近/);
  }
 }
 const actual=song(jp.name,'Kitashirakawa Tamako (CV: Aya Suzuki)');
 assert.equal((await match(actual,[jp],'romaji')).risk,'credits');
 assert.equal((await match(jp,[actor('Aya Suzuki'),actor('Aya Suzaki')],'romaji')).candidate.id,'Aya Suzaki');
 assert.equal((await match(jp,[actor('Other Singer')],'romaji')).candidate,undefined);
 assert.equal((await match(jp,[song(jp.name,'Other Role (CV: Aya Suzaki)')],'romaji')).candidate,undefined);
 assert.equal((await match(song('Kitashirakawa Tamako','Artist'),[song('Tamako Kitashirakawa','Artist')],'romaji')).candidate,undefined);
});

test('So Precious 精确识别亜咲花的艺名，排除同名及 TV、伴奏版',async()=>{
 const t=song('So Precious','亜咲花');
 const full=song(t.name,'Asaka',{id:'1880626445'});
 for(const [source,correct] of [[t,full],[full,t]]){
  const result=await match(source,[song(t.name,'Askling',{id:'other'}),song(t.name+' (TV SIZE)','Asaka',{id:'tv'}),song(t.name+' (Off Vocal)','Asaka',{id:'off'}),correct],'romaji');
  assert.equal(result.candidate?.id,correct.id);assert.equal(result.risk,'consistent');
 }
});

test('仅歌名补搜可选中并按命中词定位，排除同名错误艺人',async()=>{
 const {locateSelected}=await import('./web.mjs');
 const t=song('So Precious','亜咲花');
 const wrong=song(t.name,'Askling',{id:'wrong'});
 const full=song(t.name,'Asaka',{id:'1880626445'});
 const terms=[];
 const result=await matchTrack(t,'auto',reading,async function*(term){
  terms.push(term);yield term===t.name?[wrong,full]:[wrong];
 });
 assert.deepEqual(terms,['So Precious 亜咲花','So Precious']);
 assert.equal(result.candidate.id,full.id);assert.equal(result.candidate.query,'So Precious');
 const found=await locateSelected(null,t,{candidate:result.candidate},async(_,term)=>{assert.equal(term,t.name);return [wrong,full]});
 assert.equal(found.id,full.id);
 const none=[];
 await matchTrack(song('Solo',''),'auto',reading,async function*(term){none.push(term);yield []});
 assert.deepEqual(none,['Solo']);
});

test('查询与匹配忽略星号；简称有唯一全名时才预选',async()=>{
 const t=song('もうそう☆えくすぷれす','Sasaki Sayaka');
 assert.equal(originalQuery(t),'もうそうえくすぷれす Sasaki Sayaka');
 const short=song('もうそうえくすぷれす','Sayaka',{id:'one'});
 for(const [a,b] of [[t,short],[short,t]]){
  const m=await match(a,[b],'romaji');assert.equal(m.candidate?.id,b.id);assert.equal(m.risk,'credits');
 }
 assert.equal((await match(short,[t,{...t,id:'other',artist:'Sayaka Yamada'}],'romaji')).candidate,undefined);
 assert.equal((await match(t,[{...short,name:short.name+' (Live)'}],'romaji')).candidate,undefined);
});
test('独立英文标题由同一目录 ID 的日区元数据确认，保留国区候选与查询',async()=>{
 const t=song('衛星','kakizaki yuta'),cn=song('Satellite','Kakizaki Yuta',{id:'6786947771'});
 const run=(name,id)=>matchTrack(t,'auto',reading,async function*(){yield [{...cn,name}]},undefined,undefined,async()=>[{id,name:'衛星',artist:'柿崎ユウタ'}]);
 const m=await run('Satellite',cn.id);assert.equal(m.candidate.name,'Satellite');assert.equal(m.candidate.id,cn.id);assert.match(m.reason,/日区/);
 assert.match((await run('Satellite','12345')).reason,/唯一候选/);
 assert.equal((await run('Satellite (Live)',cn.id)).candidate,undefined);
});

test('原版优先，缺原版可选母带、TV Size，伴奏不替代',async()=>{
 const t=song('Song','Singer'),tv=song('Song (TV Size)','Singer',{id:'tv'}),rem=song('Song - 2024 Remastered','Singer',{id:'rem'}),off=song('Song (Off Vocal)','Singer',{id:'off'});
 const run=(first,next=first)=>matchTrack(t,'auto',reading,async function*(term){yield term===t.name?next:first});
 assert.equal((await run([tv],[t])).candidate.id,t.id);
 assert.equal((await run([off,tv,rem])).candidate.id,'rem');
 assert.equal((await run([off,tv])).candidate.id,'tv');
 assert.equal((await run([off])).candidate,undefined);
 assert.equal((await run([{...tv,artist:'Other'}])).candidate,undefined);
});

test('中文简繁双向搜索，按原始曲名及艺人确认唯一版本',async()=>{
 const simplified=song('听海','张惠妹'),traditional=song('聽海','張惠妹');
 for(const [source,target] of [[simplified,traditional],[traditional,simplified]]){
  const search=async q=>q===originalQuery(target)?[target]:[];
  const apple=await matchTrack(source,'exact',reading,async function*(q){yield await search(q)});
  assert.equal(apple.kind,'exact');

 }
});

test('艺人别名可由同名歌曲和高相似专辑预选，保留精确模式与版本核对',async()=>{
 const t=song('三年二班','周杰伦',{album:'葉惠美',duration:240000});
 const c=song('三年二班','Jay Chou',{album:'叶惠美',duration:241000});
 const picked=await match(t,[c]);
 assert.equal(picked.candidate?.id,c.id);assert.equal(picked.kind,'preselected');assert.match(picked.reason,/100%/);
 assert.equal((await match(t,[c],'exact')).candidate,undefined);
 for(const patch of [{name:'三年二班 (Live)'},{album:'其他专辑'},{duration:300000},{name:'另一首'}]){
  assert.equal((await match(t,[{...c,...patch}])).candidate,undefined);
 }
 for(const album of ['Greatest Hits','Single','']){
  assert.equal((await match({...t,album},[{...c,album}])).candidate,undefined);
 }
 assert.equal((await match(t,[c,{...c,id:'cover',artist:'Another singer'}])).candidate,undefined);
 const jp=song('光','宇多田ヒカル',{album:'Deep River Tracks'});
 assert.ok((await match(jp,[song('光','Hikaru Utada',{album:'Deep River Track'})])).candidate);
 const stronger={...t,id:'original'};
 const result=await matchTrack(t,'auto',reading,async function*(q){yield q===t.name?[stronger]:[c]});
 assert.equal(result.candidate.id,'original');
});

test('专辑相似度大于 50% 时加分，恰好 50% 不加分',async()=>{
 const source=song('光','甲',{album:'春夏秋冬夜'});
 const candidate=album=>song('光','Artist B',{album});
 const edge=await match(source,[candidate('春夏秋晨曦')]);
 assert.equal(edge.kind,'preselected');
 assert.match(edge.reason,/60%/);
 const below=await match(source,[candidate('春夏秋晨曦曲')]);
 assert.equal(below.candidate,undefined);
});

test('自动匹配双向核对简繁专辑名与日语罗马音专辑名',async()=>{
 for(const [a,b] of [['葉惠美','叶惠美'],['東京の空','Tōkyō no Sora'],['東京の空','Tokyo no Soraa']]){
  for(const [left,right] of [[a,b],[b,a]]){
   const source=song('Signal','甲',{album:left}),candidate=song('Signal','Alias',{album:right});
   const result=await matchTrack(source,'auto',reading,async function*(){yield [candidate]});
   assert.equal(result.candidate?.id,'good',left+' → '+right);
   assert.equal(result.risk,'credits');
  }
 }
 const a=song('Signal','甲',{album:'東京の空 2'});
 assert.equal((await match(a,[song('Signal','Alias',{album:'Tokyo no Sora 3'})],'romaji')).candidate,undefined);
});

test('九组已核对的跨平台署名均能从目标标题搜回，双向确认并排除同名翻唱',async()=>{
 const pairs=[
  [song('ぼなぺてぃーと▽S','BLEND-A'),song('ぼなぺてぃーと▽S','ブレンド・A')],
  [song('Lost Princess','ペコリーヌ (CV: M・A・O) / コッコロ (CV: 伊藤美来) / キャル (CV: 立花理香)'),song('Lost Princess','Pecorine (CV: M·A·O)、Kokkoro (CV: Miku Ito)、Karyl (CV: Rika Tachibana)')],
  [song('プレパレード','逢坂大河・櫛枝実乃梨・川嶋亜美(釘宮理恵、堀江由衣、喜多村英梨)'),song('プレパレード','逢坂大河(釘宮理恵)、櫛枝実乃梨(堀江由衣)、川嶋亜美(喜多村英梨)')],
  [song('ぴゅあぴゅあはーと','Ho - Kago Tea Time'),song('ぴゅあぴゅあはーと','放課後ティータイム')],
  [song('明日なき暴走！クラウンピースを追い詰めろ','IOSYS'),song('Ashita naki Boso! ClownPiece wo Oitsumero','IOSYS')],
  [song('NadeNade','Shirayuki Fuma (CV:Koinu)'),song('なでなで','白雪 風真(CV:こいぬ)')],
  [song('Uki Uki New My Way','Hirasara Ui (CV: Madoka Yonezawa)'),song('ウキウキNew! My Way','平沢憂(CV:米澤円)')],
  [song('カサネテク','Chihiro Nakamura'),song("Kasaneteku - Japanese Girl's Strategy",'Chihiro Nakamura')],
  [song('ギブス','Sheena Ringo'),song('Gips','椎名林檎')]
 ];
 for(const [a,b] of pairs)for(const [source,target] of [[a,b],[b,a]]){
  const result=await matchTrack(source,'auto',reading,async function*(term){
   yield term===originalQuery({name:target.name})?[{...target,id:'cover',artist:'Other Singer'},target]:[];
  });
  assert.equal(result.candidate?.id,'good',source.name+' → '+target.name+' '+result.reason);
  assert.equal(result.candidate.query,originalQuery({name:target.name}));
 }
});

test('所有查询及比对忽略符号，纯符号标题不会提供身份证据',async()=>{
 for(const [a,b] of [['S☆S','SS'],['S▽S','S△S'],['C++','C'],['星☆空','星空']]){
  for(const [source,target] of [[a,b],[b,a]]){
   const result=await matchTrack(song(source,'A+B'),'auto',reading,async function*(term){
    assert.doesNotMatch(term,/[\p{P}\p{S}]/u);yield [song(target,'AB')];
   });
   assert.equal(result.kind,'exact',source);
  }
 }
 assert.equal((await match(song('☆','A'),[song('★','A')])).candidate,undefined);
});
test('片假名外来词使用英文原拼写双向补搜，并核对艺人',async()=>{
 for(const [a,b] of [['チョコレート','Chocolate'],['Chocolate','チョコレート']]){
  const result=await matchTrack(song(a,'Singer'),'auto',reading,async function*(term){
   yield term.toLowerCase()===b.toLowerCase()?[song(b,'Other',{id:'wrong'}),song(b,'Singer')]:[];
  });
  assert.equal(result.candidate?.id,'good');
 }
});

test('未登记的罗马字歌名和片假名可双向补搜，保留声优冲突',async()=>{
 const kana=song('キラキラ','Unknown Band'),roman=song('Kirakira','Unknown Band');
 for(const [source,target] of [[kana,roman],[roman,kana]]){
  const decision=await matchTrack(source,'auto',reading,async function*(term){
   yield term.toLowerCase().replaceAll(' ','')===target.name.toLowerCase()?[target]:[];
  });
  assert.equal(decision.candidate?.id,'good');
 }
 const a=song('曲▽','甲・乙(声甲、声乙)');
 const b=song('曲▽','甲(声乙)、乙(声甲)');
 assert.equal((await match(a,[b],'romaji')).candidate,undefined);
 assert.equal((await reading('星☆空')).includes('☆'),true);
});

test('词典能同时转换未登记的歌名和组合艺名，只有目标完整查询返回候选',async()=>{
 const english=song('Symphony','Ocean Guitar'),kana=song('シンフォニー','オーシャン・ギター');
 for(const [source,target] of [[english,kana],[kana,english]]){
  const result=await matchTrack(source,'auto',reading,async function*(q){
   yield q.toLowerCase()===originalQuery(target).toLowerCase()?[{...target,id:'wrong',artist:'Other'},target]:[];
  });
  assert.equal(result.candidate?.id,'good');
  assert.equal(result.kind,'preselected');
  assert.match(result.reason,/词典/);
  const wrong=await match(source,[{...target,artist:'Different Singer'}],'romaji');
  assert.equal(wrong.candidate,undefined);
  assert.equal((await match(source,[{...target,name:target.name+' (Live)'}],'romaji')).candidate,undefined);
 }
});

test('七组手选的双向结果和核对原因，按 ID 合并重复页面',async()=>{
 const pairs=[
  [song('RenAi Phakchi - Off Vocal','キミのね',{album:'Laid Back Journey'}),song('恋愛パクチー (Off Vocal)','キミのね'),'credits'],
  [song('止マレ!','涼宮ハルヒ (CV.平野 綾)',{album:'止マレ!'}),song('止マレ!','Aya Hirano、Minori Chihara、後藤邑子',{album:'涼宮ハルヒの完奏～コンプリートサウンドトラック～',duration:234000}),'credits',/平野 綾.*Aya Hirano|Aya Hirano.*平野 綾/],
  [song('Enter Enter MISSION! - 最終章ver.','あんこうチーム',{album:'Enter Enter MISSION! (最終章ver.)'}),song('Enter Enter MISSION!','あんこうチーム'),'credits',/未标注最終章/],
  [song('Odore glockenspiel','Sharou',{album:'Odore glockenspiel'}),song('おどれグロッケンシュピール','しゃろう'),'credits'],
  [song('どう考えても私は悪くない','Kuroneko',{album:'7S'}),song('どう考えても私は悪くない','96猫'),'consistent'],
  [song('Let There Be Light Again','落日飛車 Sunset Rollercoaster',{album:'Let There Be Light Again'}),song('Let There Be Light Again','落日飞车',{album:'Let There Be Light Again - Single',duration:227000}),'consistent'],
  [song('Hello Alone','Yukinoshitayukino(CV.HayamiSaori) / Yuigahamayui(CV.ToyamaNao)',{album:'Hello Alone'}),song('Hello Alone','雪ノ下雪乃(CV.早見沙織)、由比ヶ浜結衣(CV.東山奈央)',{album:'Hello Alone',duration:279000}),'consistent']
 ];
 for(const [a,b,risk,reason] of pairs)for(const [source,target] of [[a,b],[b,a]]){
  const result=await matchTrack(source,'auto',reading,async function*(){yield [target];yield [target]});
  assert.equal(result.candidate?.id,target.id,source.name+' '+result.reason);
  assert.equal(result.risk,risk,source.name+' '+result.reason);
  if(reason)assert.match(result.reason,reason);
 }
});
test('唯一候选回退只使用完整搜索，排除无关结果、明确冲突和精确模式',async()=>{
 const track=song('One','Alpha'),other=song('Other','Alpha');
 const run=(source,candidate,mode='auto')=>matchTrack(source,mode,reading,async function*(){yield [candidate]});
 for(const [source,candidate] of [[track,song('Other','Beta')],[song('One (Off Vocal)','Alpha'),track],
  [song('One','Role (CV: Anna)'),song('One','Role (CV: Dora)')],
  [{...track,isrc:'XX1'},{...track,isrc:'XX2'}]]){
  assert.equal((await run(source,candidate)).candidate,undefined);
 }
 assert.equal((await run(track,other,'exact')).candidate,undefined);
 const broken=await matchTrack(track,'auto',reading,async function*(){yield [other];throw Error('search interrupted')});
 assert.equal(broken.candidate,undefined);
 let stop=false;
 const stopped=await matchTrack(track,'auto',reading,async function*(){yield [other];stop=true},undefined,()=>stop);
 assert.equal(stopped.candidate,undefined);
 const tied=await match(track,[{...track,isrc:'XX1'},{...track,id:'other',isrc:'XX2'}]);
 assert.equal(tied.kind,'preselected');
});
