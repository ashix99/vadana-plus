const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
class El {
  constructor(){this.attrs={};this.events={};this.children={};this.classes=new Set();this.classList={
    toggle:(k,v)=>v?this.classes.add(k):this.classes.delete(k),remove:k=>this.classes.delete(k)};}
  addEventListener(k,f){this.events[k]=f;} removeEventListener(k){delete this.events[k];}
  setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return this.attrs[k]??null;}removeAttribute(k){delete this.attrs[k];}
  querySelector(k){return this.children[k]??=new El();}
  querySelectorAll(){return this.times=[{parentElement:new El()},{parentElement:new El()}];}
  after(e){this.label=e;e.isConnected=true;}remove(){this.isConnected=false;}
}
const bar=new El(),native=new El(),queue=new Map();let ticket=0;
const enqueue=fn=>{queue.set(++ticket,fn);return ticket;};
function flush(){while(queue.size){const [id,fn]=queue.entries().next().value;queue.delete(id);fn();}}
const env={window:{VadanaControls:{close(){}}},document:{body:{append(){}},createElement:()=>new El(),querySelector:()=>native},
  setInterval(){},clearInterval(){},requestAnimationFrame:enqueue,cancelAnimationFrame:id=>queue.delete(id),setTimeout:enqueue,clearTimeout:id=>queue.delete(id)};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../extension/content-cuts.js'),'utf8'),env);
const api=env.window.VadanaContentCuts;
const calls=[],audio={state:'paused'};let cursor;
const c={currentTime:42,playState:'pause',getRecordingStartTime:()=>2,getRecordingStopTime:()=>102,
  currentEditedTime(){return this.currentTime-2;},
  forwardByTime(t){calls.push(['forward',t,api.requestedTime(c)]);this.isSeeking=true;},
  backwardByTime(t){calls.push(['back',t,api.requestedTime(c)]);this.isSeeking=true;}};
const cuts=api.create({controller:c,button:new El(),getPlayback:()=>audio,paintCursor:r=>{cursor=r;},
  getSegments:()=>[{start:2,end:12},{start:12,end:92,audio:true,video:true},{start:92,end:102}]});
cuts.bind(bar);cuts.apply('audio');
const times=()=>native.label.times.map(e=>e.textContent);
cuts.seekOriginal(57);
assert.deepEqual(times(),['00:00:45 / 00:01:20','00:00:55 / 00:01:40']);
assert.equal(cursor,45/80);assert.equal(calls.length,0,'paint before native work');
cuts.seekBy(15);cuts.update();
assert.equal(bar.attrs['aria-valuenow'],'60');assert.equal(cursor,.75);
flush();assert.deepEqual(calls,[['forward',72,72]]);
cuts.update();assert.equal(times()[0],'00:01:00 / 00:01:20');
cuts.seekOriginal(27);flush();
assert.deepEqual(calls.at(-1),['back',25,27]);
c.currentTime=72;c.isSeeking=false;audio.visualWaiting=true;cuts.update();
assert.deepEqual(times(),['00:00:15 / 00:01:20','00:00:25 / 00:01:40'],'stale clock must not flash');
audio.visualWaiting=false;audio.state='buffering';cuts.update();assert.equal(cuts.pendingTime,27);
audio.state='playing';c.currentTime=28;cuts.update();assert.equal(cuts.pendingTime,undefined);
assert.equal(times()[0],'00:00:16 / 00:01:20');
cuts.seekOriginal(5);assert.equal(cuts.pendingTime,12);assert.equal(cursor,0);
flush();c.isSeeking=false;c.currentTime=12;cuts.update();cuts.apply(null);
assert.equal(native.label.hidden,true);
cuts.seekOriginal(52);assert.equal(cursor,.5);assert.equal(times()[0],'00:00:50 / 00:01:40');
assert.ok(native.label.times[1].parentElement.hidden);flush();
assert.ok(native.classes.has('vp-native-time-hidden'));
c.isSeeking=false;c.currentTime=52;cuts.update();assert.equal(native.label.hidden,true);
assert.ok(!native.classes.has('vp-native-time-hidden'));
cuts.seekOriginal(72);cuts.destroy();flush();
assert.equal(calls.at(-1)[1],52,'destroy cancels queued seek');
console.log('PASS immediate seek clocks, rapid jumps, filtered destinations, stale callbacks, native mode and teardown');

// Keep accumulating on the filtered bar when the underlying player still
// reports the old time, including jumps over several gaps and edited ranges.
const sparse=[
  {start:2,end:12,audio:true},{start:12,end:60,video:true},
  {start:60,end:65,audio:true},{start:65,end:80},
  {start:80,end:100,audio:true},{start:100,end:102}
];
c.currentTime=85;c.isSeeking=false;c.editMgr={getEditList:()=>[{editBegin:82,editEnd:84}]};
c.pause=()=>{c.playState='pause';};
const repeated=api.create({controller:c,button:new El(),getSegments:()=>sparse,
  getJumpSeconds:()=>7,getPlayback:()=>audio,paintCursor:r=>{cursor=r;}});
repeated.bind(bar);repeated.apply('audio');
assert.equal(repeated.seekBy(-15),-15);
assert.equal(repeated.pendingTime,5);
assert.equal(times()[0],'00:00:03 / 00:00:33');
flush();
assert.equal(repeated.seekBy(7),7);
assert.equal(repeated.pendingTime,60);
bar.events.keydown({type:'keydown',key:'ArrowRight',preventDefault(){},stopImmediatePropagation(){}});
assert.equal(repeated.pendingTime,84);
assert.equal(times()[0],'00:00:17 / 00:00:33');
for(let i=0;i<100;i++){
  repeated.seekBy(-15);assert.equal(repeated.pendingTime,4);
  repeated.seekBy(15);assert.equal(repeated.pendingTime,84);
  if(i%5===0)flush();
  repeated.update();assert.equal(cursor,17/33);
}
assert.equal(repeated.seekBy(100),16);
assert.equal(repeated.pendingTime,100);
assert.equal(repeated.seekBy(-100),-33);
assert.equal(repeated.pendingTime,2);
flush();assert.deepEqual(calls.at(-1),['back',0,2]);
repeated.destroy();
console.log('PASS 200 repeated jumps across removed audio gaps and recording edits while loading');
