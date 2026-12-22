const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../assets/app.js'),'utf8').replace(/^import .*;\n/gm,'');
let plays=0,pauses=0,signs=[],readCalls=[],delaySign=null,blockAutoplay=false;
class El {
  constructor(){this.textContent='';this.innerHTML='';this.className='';this.listeners={};this.dataset={};this.hidden=false;this.src='';this.classList={add:x=>{if(x==='hidden')this.hidden=true;},remove:x=>{if(x==='hidden')this.hidden=false;},toggle(){}};}
  setAttribute(){} removeAttribute(k){if(k==='src')this.src='';}
  addEventListener(k,fn){this.listeners[k]=fn;}
  pause(){pauses++;}
  load(){}
  play(){plays++;return blockAutoplay?Promise.reject(new Error('Autoplay')):Promise.resolve();}
  appendChild(){}
}
const els=new Map();
const el=s=>{if(!els.has(s))els.set(s,new El());return els.get(s);};
const document={querySelector:el,querySelectorAll:()=>[],getElementById:id=>el('#'+id),createElement:()=>new El(),addEventListener(){}};
const customers=[{id:'a',customer:'Company A',contact:'Person A',status:'Chưa gọi'},{id:'b',customer:'Company B',status:'Chưa gọi'},{id:'c',customer:'Company C',status:'Chưa gọi'}];
let rows=[
{id:'1',customer_id:'a',created_at:'2026-12-21T05:00:00Z',event_type:'call',attachment_path:'a/owner/old.webm'},
{id:'2',customer_id:'a',created_at:'2026-12-22T05:00:00Z',event_type:'note',attachment_path:'a/owner/new.webm'},
{id:'3',customer_id:'a',created_at:'2026-12-22T06:00:00Z',event_type:'call',attachment_path:null},
{id:'4',customer_id:'b',created_at:'2026-12-22T05:10:00Z',event_type:'call',attachment_path:'b/owner/b.webm'}];
const mock={
 from(table){
  const q={table,eqs:[],nonNull:false,select(cols){this.cols=cols;return this},eq(k,v){this.eqs.push([k,v]);return this},not(k,op,v){assert.equal(k,'attachment_path');assert.equal(op,'is');assert.equal(v,null);this.nonNull=true;return this},order(){return this},limit(){return this},get(){let a=table==='ts_customers'?customers:table==='ts_activities'?rows:[];for(const [k,v] of this.eqs)a=a.filter(x=>x[k]===v);return a.filter(x=>!this.nonNull||x.attachment_path)},range(start,end){return Promise.resolve({data:this.get().slice(start,end+1),error:null})},maybeSingle(){readCalls.push([this.eqs,this.nonNull]);return Promise.resolve({data:[...this.get()].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id.localeCompare(a.id))[0]||null,error:null})}};
  return q;
 },
 storage:{from(bucket){assert.equal(bucket,'telesales-audio'); return {createSignedUrl(path,expiration){signs.push([path,expiration]);return delaySign||Promise.resolve({data:{signedUrl:'https://example.invalid/signed/'+path},error:null});}};}}
};
const ctx=vm.createContext({...require('../assets/call-home.js'),window:{TELESALES_CONFIG:{}},document,console,STATUSES:['Chưa gọi'],setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,clearInterval(){},mockClient:mock});
vm.runInContext(source+'\nclient=mockClient;',ctx);
const run=s=>vm.runInContext(s,ctx);
(async()=>{
 run("state.profile={id:'staff',role:'staff'};state.activeFilter='ALL'");
 await run('refresh()');
 assert.equal(run("state.latestRecordings.get('a').id"),'2');
 assert.equal(run('state.latestRecordings.size'),2);
 assert.match(el('#contactsContainer').innerHTML,/data-play-latest-audio="a"/);
 assert.match(el('#contactsContainer').innerHTML,/data-play-latest-audio="b"/);
 assert.doesNotMatch(el('#contactsContainer').innerHTML,/data-play-latest-audio="c"/);
 assert.equal(signs.length,0);
 console.log('PASS: recording buttons only for contacts with files; latest attached note included; no pre-signed batch');
 await run("playLatestRecording('a')");
 assert.deepEqual(signs,[['a/owner/new.webm',3600]]);
 assert.equal(readCalls[0][1],true);
 assert.equal(plays,1);assert.equal(el('#quickAudioPanel').hidden,false);
 assert.match(el('#quickAudioCustomer').textContent,/Person A/);
 assert.equal(run('state.quickAudioActivityId'),'2');
 const url=el('#audioPlayer').src;
 await run('refresh()');
 assert.equal(el('#audioPlayer').src,url);assert.equal(plays,1);
 console.log('PASS: validates latest recording, plays private signed URL; auto-refresh preserves player');
 blockAutoplay=true;await run("playLatestRecording('b')");
 assert.match(el('#quickAudioStatus').textContent,/Bấm nút Play/);
 assert.equal(run('state.quickAudioActivityId'),'4');
 blockAutoplay=false;
 run('closeQuickAudio()');
 assert.equal(el('#audioPlayer').src,'');
 assert.equal(el('#quickAudioPanel').hidden,true);
 console.log('PASS: browser autoplay fallback and close');
 let resolve;
 delaySign=new Promise(r=>resolve=r);
 const pending=run("playLatestRecording('a')");
 await new Promise(r=>setImmediate(r));
 run('closeQuickAudio()');
 resolve({data:{signedUrl:'https://example.invalid/late'},error:null});
 await pending;delaySign=null;
 assert.equal(el('#audioPlayer').src,'');assert.equal(el('#quickAudioPanel').hidden,true);
 console.log('PASS: stale playback response cannot reopen closed player');
 await run("playLatestRecording('b')");
 rows=rows.filter(a=>a.id!=='4');
 await run('refresh()');
 assert.equal(el('#quickAudioPanel').hidden,true);
 assert.doesNotMatch(el('#contactsContainer').innerHTML,/data-play-latest-audio="b"/);
 console.log('PASS: deleted recording invalidates card button and active player');
 run("state.activeRecorder={state:'recording'}");
 const count=signs.length;
 await run("playLatestRecording('a')");
 assert.equal(signs.length,count);
 console.log('PASS: cannot play while recording');
 run("state.activeRecorder=null");
 const before=plays;
 await run("playLatestRecording('c')");
 assert.match(el('#quickAudioStatus').textContent,/chưa có file ghi âm/);
 assert.equal(plays,before);
 console.log('PASS: no-file state is safe');
})().catch(e=>{console.error(e);process.exitCode=1;});
