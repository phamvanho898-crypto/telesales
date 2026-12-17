import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as helper from '../assets/call-home.js';
const {buildLastCalls,rememberCall,callDay,callDayLabel,matchesCallFilter,compareLastCall}=helper;
const rows=[
  {id:'1',customer_id:'a',event_type:'call',created_at:'2026-12-16T16:59:59Z'},
  {id:'2',customer_id:'b',event_type:'call',created_at:'2026-12-16T17:00:00Z'},
  {id:'3',customer_id:'b',event_type:'call',created_at:'2026-12-17T01:00:00Z'},
  {id:'4',customer_id:'c',event_type:'call',created_at:'2026-12-15T01:00:00Z'},
  {id:'5',customer_id:'d',event_type:'note',created_at:'2026-12-17T02:00:00Z'},
  {id:'6',customer_id:'e',event_type:'assignment',created_at:'2026-12-17T02:00:00Z'},
  {id:'7',customer_id:'a',event_type:'call',created_at:'invalid'}
];
const idx=buildLastCalls(rows);
assert.equal(idx.size,3);
assert.equal(idx.get('b'),'2026-12-17T01:00:00.000Z');
assert.equal(callDay('2026-12-16T16:59:59Z'),'2026-12-16');
assert.equal(callDay('2026-12-16T17:00:00Z'),'2026-12-17');
assert.equal(callDayLabel('2026-12-17','2026-12-17'),'Hôm nay — 17/12/2026');
assert.equal(callDayLabel('2026-12-16','2026-12-17'),'Hôm qua — 16/12/2026');
assert.equal(callDayLabel('2026-12-15','2026-12-17'),'15/12/2026');
assert.equal(callDayLabel('','2026-12-17'),'Chưa có nhật ký cuộc gọi');
const customers=['a','b','c','d','e','f'].map((id,i)=>({id,legacy_id:String(i+1),customer:'Company '+id,contact:id,status:'Chưa gọi',updated_at:'2026-12-17T02:00:00Z',area:'A',province:'P'}));
assert.deepEqual(customers.filter(c=>matchesCallFilter(c,idx,'CALLED','2026-12-17')).map(c=>c.id),['a','b','c']);
assert.deepEqual(customers.filter(c=>matchesCallFilter(c,idx,'TODAY','2026-12-17')).map(c=>c.id),['b']);
assert.deepEqual([...customers].sort((a,b)=>compareLastCall(a,b,idx)).map(c=>c.id),['b','a','c','d','e','f']);
assert.deepEqual([...customers].sort((a,b)=>compareLastCall(a,b,idx,true)).map(c=>c.id),['c','a','b','d','e','f']);
rememberCall(idx,{customer_id:'b',created_at:'2026-12-16T11:00:00Z'});
assert.equal(idx.get('b'),'2026-12-17T01:00:00.000Z');
console.log('PASS: 13 date/index/sort/filter assertions');

const now=Date.parse('2026-12-17T02:00:00Z');
class Clock extends Date { constructor(...args){super(...(args.length?args:[now]));} static now(){return now;} }
class El {
  constructor(){this.textContent='';this.innerHTML='';this.value='';this.checked=false;this.listeners={};this.dataset={};this.classList={add(){},remove(){},toggle(){}};}
  addEventListener(name,fn){this.listeners[name]=fn;}
  setAttribute(){}
  appendChild(){}
  reset(){}
}
const elements=new Map();
const el=s=>{if(!elements.has(s))elements.set(s,new El());return elements.get(s);};
const pills=['CALLED','TODAY','ALL','Chưa gọi'].map(x=>{const e=new El();e.dataset.statusFilter=x;return e;});
const document={querySelector:el,querySelectorAll:q=>q==='[data-status-filter]'?pills:[],getElementById:id=>el('#'+id),createElement:()=>new El(),addEventListener(){},hidden:false};
let errorMode=false, queries=[], activityRows=rows.slice(), rpcResult=null;
const mockClient={
 from(table){
   const q={table,eqs:[],select(cols){this.cols=cols;return this},eq(k,v){this.eqs.push([k,v]);return this},order(k){this.orderKey=k;return this},range(start,end){queries.push([table,this.cols,this.eqs,start,end]); if(errorMode&&table==='ts_activities')return Promise.resolve({error:{message:'history unavailable'}});let data=table==='ts_customers'?customers:table==='ts_activities'?activityRows:[]; for(const [k,v] of this.eqs)data=data.filter(x=>x[k]===v);return Promise.resolve({data:data.slice(start,end+1),error:null})},single(){return Promise.resolve({data:rpcResult,error:null})}};
   return q;
 },
 rpc:async (name,args)=>{assert.equal(name,'ts_log_activity');rpcResult={customer_id:args.p_customer_id,event_type:args.p_event_type,created_at:'2026-12-17T02:00:00Z'};return {data:args.p_id,error:null};}
};
const ctx=vm.createContext({ ...helper, window:{TELESALES_CONFIG:{}}, document, console, Date:Clock, crypto:globalThis.crypto, STATUSES:['Chưa gọi','3. Hẹn gọi lại'], setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},clientMock:mockClient});
const source=fs.readFileSync(new URL('../assets/app.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
vm.runInContext(source+'\nclient=clientMock;',ctx);
const run=s=>vm.runInContext(s,ctx);
const plain=v=>JSON.parse(JSON.stringify(v));
run("state.profile={id:'staff-a',role:'staff'}");
await run('refresh()');
assert.equal(run('state.activeFilter'),'CALLED');
assert.equal(run('state.activeSort'),'call_desc');
assert.deepEqual(plain(run('sortedCustomers().map(c=>c.id)')),['b','a','c']);
assert.equal(el('#count-called').textContent,3);
assert.equal(el('#count-today').textContent,1);
assert.ok(el('#contactsContainer').innerHTML.includes('Hôm nay — 17/12/2026'));
assert.ok(el('#contactsContainer').innerHTML.includes('Hôm qua — 16/12/2026'));
assert.ok(el('#contactsContainer').innerHTML.includes('15/12/2026'));
assert.equal((el('#contactsContainer').innerHTML.match(/Lần gọi gần nhất:/g)||[]).length,3);
assert.ok(!el('#contactsContainer').innerHTML.includes('Company d'));
assert.deepEqual(queries.find(q=>q[0]==='ts_activities')[2],[['event_type','call']]);
pills[1].listeners.click();
assert.deepEqual(plain(run('sortedCustomers().map(c=>c.id)')),['b']);
pills[2].listeners.click();
assert.deepEqual(plain(run('sortedCustomers().map(c=>c.id)')),['b','a','c','d','e','f']);
run('state.pageSize=2;state.page=0');
el('#selectAllCheckbox').listeners.change({target:{checked:true}});
assert.deepEqual(plain(run('[...state.selected]')),['b','a']);
el('#sortBySelect').listeners.change({target:{value:'call_asc'}});
assert.deepEqual(plain(run('sortedCustomers().map(c=>c.id)')),['c','a','b','d','e','f']);
pills[0].listeners.click();
assert.equal(run('state.activeSort'),'call_desc');
await run("persistContactUpdate('f','3. Hẹn gọi lại','sample',true)");
assert.deepEqual(plain(run('sortedCustomers().map(c=>c.id)')),['f','b','a','c']);
assert.equal(el('#count-today').textContent,2);
run("state.callHistoryReady=false;state.lastCalls.clear();state.activeFilter='CALLED'");
errorMode=true;await run('refresh()');
assert.equal(run('state.activeFilter'),'ALL');
assert.equal(run('sortedCustomers().length'),6);
assert.equal(el('#count-called').textContent,'—');
console.log('PASS: 21 app integration assertions (mock Supabase & DOM)');
