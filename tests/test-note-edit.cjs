const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../assets/app.js'),'utf8').replace(/^import .*;\n/gm,'');
let renders=0,queries=0,calls=[],holdQuery=false,releaseQuery,holdSave=false,releaseSave,failSave=false;
class El {
  constructor(){this.textContent='';this.html='';this.listeners={};this.dataset={};this.classList={add(){},remove(){},toggle(){}};}
  get innerHTML(){return this.html}
  set innerHTML(v){this.html=v;if(this===els.get('#contactsContainer'))renders++;}
  addEventListener(k,fn){this.listeners[k]=fn;}
  appendChild(){}
}
const els=new Map();
const el=s=>{if(!els.has(s))els.set(s,new El());return els.get(s);};
const doc={querySelector:el,getElementById:id=>el("#"+id),querySelectorAll:()=>[],createElement:()=>new El(),activeElement:null,hidden:false};
const textarea={dataset:{noteBlur:'a'},value:'Ghi chú cũ',defaultValue:'Ghi chú cũ',selectionStart:5,selectionEnd:10,matches:s=>s==='textarea[data-note-blur]',closest:s=>s==='[data-note-blur]'?textarea:null};
const customers=[{id:'a',customer:'Mock customer',contact:'Mock person',status:'3. Hẹn gọi lại',call_note:'Ghi chú cũ'}];
const pending=[];
const mockClient={
 from(table){return {select(){return this},eq(){return this},not(){return this},order(){return this},range(){queries++;const payload=structuredClone(table==='ts_customers'?customers:[]);
   if(table==='ts_customers'&&holdQuery){holdQuery=false;return new Promise(r=>releaseQuery=()=>r({data:payload,error:null}));}
   return Promise.resolve({data:payload,error:null});
 }}},
 rpc(name,args){assert.equal(name,'ts_log_activity');calls.push(structuredClone(args));
   const done=()=>{if(failSave){failSave=false;return {error:{message:'Mock network failure'}};}
   customers[0].call_note=args.p_note;return {data:args.p_id,error:null};};
   if(holdSave){holdSave=false;return new Promise(r=>releaseSave=()=>r(done()));}
   return Promise.resolve(done());
 }
};
const ctx=vm.createContext({...require('../assets/call-home.js'),window:{TELESALES_CONFIG:{}},document:doc,crypto:require('node:crypto').webcrypto,console:console,STATUSES:['Chưa gọi','3. Hẹn gọi lại'],setTimeout:()=>0,clearTimeout(){},setInterval:fn=>{pending.push(fn);return 0;},clearInterval(){},mockClient});
vm.runInContext(source+'\nclient=mockClient;',ctx);
const run=s=>vm.runInContext(s,ctx);
const grid=el('#contactsContainer');
const edit=value=>{doc.activeElement=textarea;textarea.value=value;grid.listeners.input({target:textarea});};
const blur=()=>{doc.activeElement=null;grid.listeners.focusout({target:textarea});};
const settle=async()=>{for(let i=0;i<20;i++){await new Promise(r=>setImmediate(r));if(!run('state.noteSaves.size'))return;}throw new Error('A note save did not settle');};
(async()=>{
 run("state.profile={id:'staff',role:'staff'};state.activeFilter='ALL'");
 await run('refresh()');
 const initialRenders=renders, initialQueries=queries;
 edit('Khách hẹn gọi lại vào thứ Sáu');
 run('renderContactCards()');
 pending[0]();
 await run('refresh()');
 assert.equal(renders,initialRenders);assert.equal(queries,initialQueries);
 assert.equal(doc.activeElement,textarea);assert.equal(textarea.selectionStart,5);assert.equal(textarea.selectionEnd,10);
 assert.equal(run("state.noteDrafts.get('a').value"),textarea.value);
 console.log('PASS: render and auto-refresh are suspended while note editor is focused');
 blur();await settle();
 assert.equal(renders,initialRenders);assert.equal(calls.length,1);assert.equal(customers[0].call_note,'Khách hẹn gọi lại vào thứ Sáu');assert.equal(run('state.noteDrafts.size'),0);assert.equal(calls[0].p_event_type,'note');assert.equal(calls[0].p_result,null);
 console.log('PASS: blur saves once without rebuilding the contact card or changing call status');
 holdQuery=true;const refreshing=run('refresh()');edit('Ghi chú khi đồng bộ đang chạy');
 releaseQuery();await refreshing;
 assert.equal(renders,initialRenders);assert.equal(doc.activeElement,textarea);assert.equal(run("state.noteDrafts.get('a').value"),textarea.value);
 blur();await settle();
 assert.equal(customers[0].call_note,'Ghi chú khi đồng bộ đang chạy');
 console.log('PASS: a refresh started before editing cannot replace the editor');
 holdQuery=true;const stale=run('refresh()');edit('Mới hơn dữ liệu đồng bộ');
 blur();await settle();releaseQuery();await stale;
 assert.equal(run('state.customers[0].call_note'),'Mới hơn dữ liệu đồng bộ');
 console.log('PASS: stale refresh cannot revert a just-saved note');
 failSave=true;edit('Chưa lưu do mất mạng');blur();await settle();
 assert.equal(run("state.noteDrafts.get('a').value"),textarea.value);assert.equal(run("state.noteDrafts.get('a').failed"),true);
 await run('refresh()');
 assert.match(grid.innerHTML,/Chưa lưu do mất mạng/);assert.match(grid.innerHTML,/Chưa lưu được/);
 doc.activeElement=textarea;blur();await settle();
 assert.equal(customers[0].call_note,'Chưa lưu do mất mạng');assert.equal(run('state.noteDrafts.size'),0);
 console.log('PASS: failed write preserves draft across sync and retries on next blur');
 holdSave=true;edit('Lần lưu thứ nhất');blur();
 assert.equal(run('state.noteSaves.size'),1);
 edit('Lần lưu thứ hai – tiếng Việt');blur();
 releaseSave();await settle();
 assert.equal(customers[0].call_note,'Lần lưu thứ hai – tiếng Việt');assert.equal(run('state.noteDrafts.size'),0);
 console.log('PASS: successive notes serialize, newest value wins');
 const prior=calls.length;
 textarea.defaultValue=textarea.value;doc.activeElement=textarea;blur();await settle();
 assert.equal(calls.length,prior);
 console.log('PASS: unchanged note does not create another history entry');
 edit('');blur();await settle();
 assert.equal(customers[0].call_note,'');await run('refresh()');assert.equal(run('state.customers[0].call_note'),'');
 console.log('PASS: intentionally cleared note stays empty after refresh');
})().catch(e=>{console.error(e);process.exitCode=1;});
