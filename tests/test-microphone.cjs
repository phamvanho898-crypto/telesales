const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname,'../assets/app.js'),'utf8').replace(/^import .*;\n/gm,'');
let events, confirmResult, micPromise, stops, recorderStarts, logFails;
class Element {
  constructor(){this.textContent=''; this.className=''; this.disabled=false; this.classList={add(){},remove(){},toggle(){}}; this.listeners={};}
  addEventListener(name,fn){this.listeners[name]=fn;}
  setAttribute(){}
}
const elements=new Map();
const el=s=>{if(!elements.has(s))elements.set(s,new Element());return elements.get(s);};
const document={querySelector:el,querySelectorAll:()=>[],getElementById:id=>el('#'+id),addEventListener(){}};
const track=()=>({readyState:'live',stop(){stops++;this.readyState='ended';}});
const stream=()=>{const t=track();return {getTracks:()=>[t],getAudioTracks:()=>[t]};};
class Recorder {
  static isTypeSupported(){return true;}
  constructor(){this.state='inactive';}
  start(){this.state='recording';events.push('record');recorderStarts++;}
  stop(){this.state='inactive';}
}
const navigator={mediaDevices:{getUserMedia(){events.push('request');return micPromise;}}};
let href='';
const location={get href(){return href;},set href(val){events.push('dial');href=val;}};
const window={TELESALES_CONFIG:{},MediaRecorder:Recorder,location,confirm(){events.push('confirm');return confirmResult;}};
const context=vm.createContext({...require('../assets/call-home.js'),document,navigator,window,MediaRecorder:Recorder,STATUSES:['Chưa gọi','3. Hẹn gọi lại'],console:{warn(){},error(){}},setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,clearInterval(){},testPersist:async()=>{events.push('log');if(logFails)throw Error('DB error');}});
vm.runInContext(app+'\npersistContactUpdate=testPersist;',context);
const run=code=>vm.runInContext(code,context);
const reset=()=>{
  run("cleanupRecordingUI();state.profile={id:'staff',role:'staff'}; state.customers=[{id:'c',customer:'Mock',status:'Chưa gọi'}];state.callLaunching=false;state.micTesting=false");
  events=[];confirmResult=true;micPromise=null;stops=0;recorderStarts=0;logFails=false;href='';
};
(async()=>{
 reset();
 let grant;
 micPromise=new Promise(resolve=>grant=resolve);
 const pending=run("handleQuickCallClick('c','0900000000')");
 assert.deepEqual(events,['request']);
 await run("handleQuickCallClick('c','0900000000')");
 assert.deepEqual(events,['request']);
 grant(stream());
 await pending;
 assert.deepEqual(events,['request','record','log','dial']);
 assert.equal(href,'tel:0900000000');
 assert.equal(run('state.activeRecorder.state'),'recording');
 console.log('PASS: waits for microphone permission before logging and dialing; no duplicate launch');

 reset();
 const deny=()=>{const e=new Error('Permission denied');e.name='NotAllowedError';return Promise.reject(e);};
 micPromise=deny();confirmResult=false;
 await run("handleQuickCallClick('c','0900000000')");
 assert.deepEqual(events,['request','confirm']);
 assert.equal(href,'');
 assert.equal(run('state.recordingStarting'),false);
 assert.match(el('#microphoneStatus').textContent,/Microphone chưa được cho phép/);
 console.log('PASS: denied microphone shows durable guidance; cancel does not log or dial');

 reset();micPromise=deny();confirmResult=true;
 await run("handleQuickCallClick('c','0900000000')");
 assert.deepEqual(events,['request','confirm','log','dial']);
 assert.equal(recorderStarts,0);
 console.log('PASS: explicit confirmation allows dialing without recording');

 reset();micPromise=Promise.resolve(stream());logFails=true;
 await run("handleQuickCallClick('c','0900000000')");
 assert.deepEqual(events,['request','record','log']);
 assert.equal(stops,1);assert.equal(run('state.activeRecorder'),null);
 console.log('PASS: failed call log stops newly started microphone and does not dial');

 reset();micPromise=Promise.resolve(stream());
 await run('testMicrophone()');
 assert.deepEqual(events,['request']);assert.equal(stops,1);assert.equal(recorderStarts,0);
 assert.match(el('#microphoneStatus').textContent,/Microphone đã sẵn sàng/);
 assert.equal(el('#testMicBtn').disabled,false);
 console.log('PASS: microphone check opens and releases stream without recording, upload or call');

 reset();micPromise=deny();
 await run('testMicrophone()');
 assert.deepEqual(events,['request']);assert.equal(el('#testMicBtn').disabled,false);
 assert.match(el('#microphoneStatus').textContent,/Microphone chưa được cho phép/);
 console.log('PASS: test failure is safe and actionable');

 reset();let grantLate;micPromise=new Promise(resolve=>grantLate=resolve);
 const abandoned=run("handleQuickCallClick('c','0900000000')");
 run('cleanupRecordingUI();state.generation++;state.profile=null;state.callLaunching=false');
 grantLate(stream());await abandoned;
 assert.deepEqual(events,['request']);assert.equal(stops,1);
 console.log('PASS: delayed permission after logout releases stream; no call');
})().catch(e=>{console.error(e);process.exitCode=1;});
