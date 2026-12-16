const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ROOT = path.resolve(__dirname,'..');
const source = fs.readFileSync(path.join(ROOT,'assets/app.js'),'utf8').replace(/^import .*;\n/,'');
const html = fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
const sql = fs.readFileSync(path.join(ROOT,'supabase/UPGRADE_V1_1.sql'),'utf8');

let now = Date.parse('2026-12-16T08:00:00Z'); // 15:00 ICT
class Clock extends Date {
  constructor(...args){super(...(args.length ? args : [now]));}
  static now(){return now;}
}
class El {
  constructor(){this.textContent='';this.innerHTML='';this.className='';this.value='';this.open=false;this.disabled=false;this.checked=false;this.indeterminate=false;this.listeners={};this.classList={add(){},remove(){},toggle(){}};}
  addEventListener(event, f){this.listeners[event]=f;}
  showModal(){this.open=true;}
  close(){this.open=false;this.listeners.close?.();}
  reset(){}
}
const els = new Map();
const el = selector => {
  if (!els.has(selector)) els.set(selector,new El());
  return els.get(selector);
};
const doc={querySelector:el,querySelectorAll:()=>[],getElementById:id=>el('#'+id),addEventListener(){},hidden:false};
let confirmResult=true;
let removed=[],rpcCalls=[],activities=[],storageError=null,rpcError=null;
let signedError=null,calledRows=[],todayError=null,rangeCalls=[];
const client = {
   from(table) {
     assert.equal(table,'ts_activities');
     let customer;
     return {select(){return this},eq(col,v){assert.equal(col,'customer_id');customer=v;return this;},order(){return Promise.resolve({data:activities.filter(a=>a.customer_id===customer).map(a=>({...a})),error:null});}};
   },
   storage:{from(bucket){assert.equal(bucket,'telesales-audio');return {
     createSignedUrl:async()=>signedError?{error:signedError}:{data:{signedUrl:'https://storage.example.test/signed'}},
     remove:async(paths)=>{removed.push(paths);return {error:storageError,data:storageError?null:[]};}
   }}},
   rpc(name,args){
     rpcCalls.push([name,args]);
     if(name==='ts_today_calls') return {order(){return this},range(start,end){rangeCalls.push([start,end]);return Promise.resolve(todayError?{error:todayError}:{data:calledRows.slice(start,end+1),error:null});}};
     assert.equal(name,'ts_finalize_audio_delete');
     if(rpcError)return Promise.resolve({error:rpcError});
     const a=activities.find(x=>x.id===args.p_activity_id);
     if(a){a.attachment_path=null;a.attachment_deleted_at='2026-12-16T08:00:00Z';}
     return Promise.resolve({data:true,error:null});
   }
};
const context=vm.createContext({
  Date:Clock, console:{warn(){},error(){},log(){}}, window:{TELESALES_CONFIG:{},confirm:()=>confirmResult, location:{href:''}},
  document:doc, setTimeout:()=>0, clearTimeout(){},setInterval:()=>0,clearInterval(){},
  STATUSES:['Chưa gọi','3. Hẹn gọi lại'], testClient:client, Blob, crypto:require('node:crypto').webcrypto
});
vm.runInContext(source+'\nclient = testClient;',context);
const evaluate = code=>vm.runInContext(code,context);
const eq = (v,w)=>assert.deepEqual(JSON.parse(JSON.stringify(v)),w);
const act=(id,customer,actor,note,path)=>({id,customer_id:customer,actor_id:actor,actor_name:'Nhân viên',event_type:'call',result:'3. Hẹn gọi lại',note,attachment_path:path,created_at:'2026-12-16T07:30:00Z'});
let passed=0;
async function test(name,fn){await fn();passed++;console.log('PASS '+name);}
(async()=>{
 evaluate(`state.profile={id:'staff-a',role:'staff'}; state.customers=[
  {id:'a',legacy_id:'1',customer:'A',contact:'a',status:'Chưa gọi'},
  {id:'b',legacy_id:'2',customer:'B',contact:'b',status:'3. Hẹn gọi lại'},
  {id:'c',legacy_id:'3',customer:'C',contact:'c',status:'3. Hẹn gọi lại'},
  {id:'d',legacy_id:'4',customer:'D',contact:'d',status:'Chưa gọi'}];
  state.todayDate=dateVN(Date.now());state.todayLoaded=true;
  state.todayCalls=new Map([['b','2026-12-16T07:30:00Z'],['c','2026-12-16T07:45:00Z']]);`);
 await test('1. Default: called today first, latest first',()=>{eq(evaluate('sortedCustomers().map(c=>c.id)'),['c','b','a','d']);});
 await test('2. Daily called filter',()=>{evaluate("state.activeTodayFilter='called'");eq(evaluate('sortedCustomers().map(c=>c.id)'),['c','b']);});
 await test('3. Daily uncalled filter',()=>{evaluate("state.activeTodayFilter='uncalled'");eq(evaluate('sortedCustomers().map(c=>c.id)'),['a','d']);});
 await test('4. Alternative sort remains available',()=>{evaluate("state.activeTodayFilter='all';state.activeSort='company_asc'");eq(evaluate('sortedCustomers().map(c=>c.id)'),['a','b','c','d']);evaluate("state.activeSort='today_desc'");});
 await test('5. UI count and two green labels',()=>{evaluate('renderContactCards()');assert.equal(el('#todayCallsBadge').textContent,'Đã gọi hôm nay: 2');assert.equal((el('#contactsContainer').innerHTML.match(/Đã gọi hôm nay ·/g)||[]).length,2);assert.equal(el('#todayFilterSelect').disabled,false);});
 await test('6. Select page uses sorted order',()=>{evaluate('state.pageSize=2;state.page=0');el('#selectAllCheckbox').listeners.change({target:{checked:true}});eq(evaluate('[...state.selected]'),['c','b']);evaluate('state.pageSize=20;state.selected.clear()');});
 await test('7. 00:00 Vietnam resets readiness and prevents stale labels',()=>{now=Date.parse('2026-12-16T17:00:00Z');assert.equal(evaluate('todayReady()'),false);evaluate('renderContactCards()');assert.equal(el('#todayFilterSelect').disabled,true);assert.equal((el('#contactsContainer').innerHTML.match(/Đã gọi hôm nay ·/g)||[]).length,0);now=Date.parse('2026-12-16T08:00:00Z');});
 await test('8. Confirmed call immediately reorders customer',()=>{evaluate("markCallToday('a')");assert.equal(evaluate('sortedCustomers()[0].id'),'a');});
 await test('9. Supabase daily paging beyond 1000 unique customers',async()=>{calledRows=Array.from({length:1005},(_,i)=>({customer_id:String(i),last_call_at:'2026-12-16T06:00:00Z'}));let result=await evaluate('fetchTodayCalls()');assert.equal(result.calls.size,1005);eq(rangeCalls,[[0,999],[1000,1999]]);});
 await test('10. Daily API error not silently converted to zero calls',async()=>{todayError=new Error('API unavailable');await assert.rejects(evaluate('fetchTodayCalls()'),/API unavailable/);todayError=null;evaluate('state.todayLoaded=false;renderContactCards()');assert.equal(el('#todayFilterSelect').disabled,true);assert.match(el('#todayCallsBadge').textContent,/Chưa tải/);evaluate('state.todayLoaded=true;');});
 activities=[act('own-audio','a','staff-a','Ghi chú cần giữ','a/staff-a/clip.webm'),act('other-audio','a','staff-b','Ghi chú khác','a/staff-b/clip.webm'),act('b-audio','b','staff-a','Kết quả B','b/staff-a/clip.webm')];
 await test('11. Staff sees delete only for own recording',async()=>{await evaluate("openHistoryModal('a')");assert.match(el('#historyTimeline').innerHTML,/data-delete-audio="own-audio"/);assert.doesNotMatch(el('#historyTimeline').innerHTML,/data-delete-audio="other-audio"/);});
 await test('12. Decline confirm makes no destructive request',async()=>{confirmResult=false;let before=removed.length;await evaluate("deleteAudioAttachment('own-audio')");assert.equal(removed.length,before);confirmResult=true;});
 await test('13. UI denies staff delete of another actor',async()=>{let before=removed.length;await evaluate("deleteAudioAttachment('other-audio')");assert.equal(removed.length,before);});
 await test('14. Delete storage then finalize exact activity/path; historical note stays',async()=>{await evaluate("deleteAudioAttachment('own-audio')");eq(removed.at(-1),['a/staff-a/clip.webm']);eq(rpcCalls.at(-1),['ts_finalize_audio_delete',{p_activity_id:'own-audio',p_attachment_path:'a/staff-a/clip.webm'}]);assert.equal(activities[0].note,'Ghi chú cần giữ');assert.equal(activities[0].attachment_path,null);assert.match(el('#historyTimeline').innerHTML,/Đã xóa ghi âm/);assert.match(el('#historyActionStatus').textContent,/Đã xóa ghi âm/);});
 await test('15. Admin sees delete for another staff member',async()=>{evaluate("state.profile.role='admin'");await evaluate("openHistoryModal('a')");assert.match(el('#historyTimeline').innerHTML,/data-delete-audio="other-audio"/);evaluate("state.profile.role='staff'");});
 await test('16. Broken signed URL still permits authorized cleanup',async()=>{signedError=new Error('missing file');await evaluate("openHistoryModal('b')");assert.match(el('#historyTimeline').innerHTML,/Không mở được file ghi âm/);assert.match(el('#historyTimeline').innerHTML,/data-delete-audio="b-audio"/);signedError=null;});
 await test('17. Failed finalize stays retryable and does not claim success',async()=>{rpcError=new Error('File ghi âm vẫn còn trong Storage');storageError=new Error('Storage denied');await evaluate("deleteAudioAttachment('b-audio')");assert.equal(activities[2].attachment_path,'b/staff-a/clip.webm');assert.match(el('#historyActionStatus').textContent,/Chưa hoàn tất/);rpcError=null;storageError=null;});
 await test('18. History does not change active recorder customer',async()=>{evaluate("state.currentRecordingContactId='a'");await evaluate("openHistoryModal('b')");assert.equal(evaluate('state.currentRecordingContactId'),'a');assert.equal(evaluate('state.historyCustomerId'),'b');});
 await test('19. Cancel recording stops recorder and mic without uploading',()=>{evaluate("state.activeRecorder={state:'recording',stop(){this.state='inactive'}};state.activeRecordingStream={getTracks(){return [{stop(){}}]}};state.currentRecordingContactId='a';state.recordedChunks=['test'];");const before=removed.length;evaluate('cancelVoiceRecording()');assert.equal(evaluate('state.activeRecorder'),null);assert.equal(evaluate('state.activeRecordingStream'),null);assert.equal(evaluate('state.currentRecordingContactId'),null);assert.equal(evaluate('state.recordedChunks.length'),0);assert.equal(removed.length,before);assert.equal(evaluate('state.historyCustomerId'),'b');});
 await test('20. Block dialing a different customer while recording',async()=>{evaluate("state.activeRecorder={state:'recording',stop(){this.state='inactive'}};state.currentRecordingContactId='a'");const before=rpcCalls.length;await evaluate("handleQuickCallClick('b','0901234567')");assert.equal(rpcCalls.length,before);assert.equal(context.window.location.href,'');evaluate('cancelVoiceRecording()');});
 await test('21. UI markup has controls and versioned module',()=>{assert.match(html,/id="todayFilterSelect"/);assert.match(html,/value="today_desc" selected/);assert.match(html,/id="historyActionStatus"/);assert.match(html,/Hủy ghi âm/);assert.match(html,/app\.js\?v=1\.1/);});
 await test('22. SQL contract: scoped policy, invoker RPCs, no delete of rows',()=>{assert.match(sql,/for delete to authenticated/i);assert.match(sql,/bucket_id = 'telesales-audio'/);assert.match(sql,/a\.actor_id = \(select auth\.uid\(\)\)/);assert.match(sql,/telesales_private\.can_access\(a\.customer_id\)/);assert.match(sql,/security invoker set search_path = ''/i);assert.match(sql,/if exists \(\s*select 1 from storage\.objects/);assert.match(sql,/set attachment_path = null/);assert.doesNotMatch(sql,/delete\s+from\s+(?:public\.ts_activities|storage\.objects|public\.ts_customers)/i);assert.match(sql,/Asia\/Ho_Chi_Minh/);});
 console.log(`\n${passed}/22 checks passed (VM and mocked Supabase; no live database).`);
})().catch(err=>{console.error(err);process.exitCode=1;});
