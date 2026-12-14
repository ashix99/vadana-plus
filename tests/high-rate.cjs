// Deterministic clock and compressed fixture, no real-time sleeps or large RGBA allocations.
const assert=require('node:assert/strict'),path=require('node:path');
const fs=require('node:fs'),vm=require('node:vm');
async function simulate(rate,w,h,fps,cost,interval=50) {
let now=0,id=0,queue=new Map(),paused=false,at=0,holds=0,auto=0,freeze=0;
const later=(fn,ms)=>{queue.set(++id,{fn,at:now+ms});return id};
async function advance(ms) {
const end=now+ms;
for(;;) {
await new Promise(r=>setImmediate(r));
const pair=[...queue].filter(([_,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
if(!pair)break;
const [key,t]=pair;queue.delete(key);now=t.at;t.fn();
}now=end
}
const index=[[{name:'StreamManagerId_Mainstream',time:0},'streamAdded',[{streamType:'screenshare',streamId:'first',streamName:'/screenshare_1',startTime:0}]]];
const head=Buffer.from([70,76,86,1,1,0,0,0,9,0,0,0,0]);
const packet=(i)=>{const b=Buffer.alloc(17),time=Math.round(i*1000/fps);
b[0]=9;b[3]=2;b[4]=(time>>16)&255;b[5]=(time>>8)&255;b[6]=time&255;
b[11]=(i%10===0?16:32)+4;b[12]=1;b.writeUInt32BE(13,13);return b};
const fixture=Buffer.concat([head,...Array.from({length:fps*100},(_,i)=>packet(i))]);
const rect={left:5,top:15,width:w,height:h},pod={querySelectorAll:()=>[],getClientRects:()=>[rect],getBoundingClientRect:()=>rect};
const document={querySelectorAll:selector=>selector.endsWith(' canvas')?[]:[pod],body:{append(){}},
  createElement:()=>({style:{},setAttribute(){},remove(){},getContext:()=>({putImageData(image){}})})};
class Worker{
  constructor(){later(()=>this.send({method:'ready'}),1);}
  send(data){if(!this.closed)this.onmessage?.({data});}
  postMessage(message){if(message.method==='open'){later(()=>this.send({method:'open',returnValue:1}),1);return;}
    const time=message.videoBuffer.timeStamp;
    later(()=>{this.send({method:'decode',timeStamp:time,imgData:{time,width:w,height:h,data:{byteLength:w*h*4}}});this.send({method:'decode'});},cost);}
  terminate(){this.closed=true;}
}
const ctx={window:{parent:{location:{href:'https://recording.example/archive/'}}},document,Worker,URL,AbortController,Uint8Array,DataView,Blob,
  location:{origin:'https://recording.example',href:'https://recording.example/common/meetinghtml/index.html'},setTimeout:later,clearTimeout:i=>queue.delete(i),
  async fetch(){return new Response(fixture)}};
for(const file of ['screen-video','playback-timing'])vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../extension',file+'.js'),'utf8'),ctx);
const c={playState:'play',getRecordingStopTime:()=>100,playbackMgr:{indexInfo:index}};
const screenVideo=ctx.window.VadanaScreenVideo.create(c);
const clock=ctx.window.VadanaPlaybackTiming.create({controller:c,screenVideo,getRate:()=>rate,time:()=>at/1000,suspend(){paused=true;holds++},resume(){paused=false;auto++},change(){},update(t){},fail(e){throw e}});
for(let i=0;i<20;i++){if(screenVideo.ready(0,{wait:true,rate}))break;await advance(25);}
await advance(500);
if(screenVideo.status.cacheBytes!==fixture.length)throw Error('not cached');
for(let i=0;i<200;i++){
await advance(interval);if(paused)freeze+=interval;else at+=interval*rate;
clock.syncPicture(true,true);
}
assert.equal(screenVideo.status.error,'');
assert.equal(screenVideo.status.frameBudget,(rate>=5?160:48)*1024*1024);
assert.ok(at/1000-screenVideo.status.videoTime<.55);
assert.ok(holds-auto<=1);
screenVideo.ready(at/1000,{wait:true,rate:2});
assert.equal(screenVideo.status.frameBudget,48*1024*1024);
clock.destroy();screenVideo.destroy();
return {holds,freeze};}
(async()=>{
  for(const [w,h,fps,cost,interval]of [[3840,2160,5,4,50],[1920,1080,5,4,50],[2560,1440,10,4,65]]){
    assert.equal((await simulate(5,w,h,fps,cost,interval)).holds,0);
  }
  assert.equal((await simulate(4,3840,2160,5,4)).holds,0);
  const overloaded=await simulate(5,1920,1080,10,22);
  assert.ok(overloaded.holds<=3&&overloaded.freeze<=1000);
  console.log('PASS 5x screen buffer, late decode recovery, 4K playback and budget reduction',overloaded);
})().catch(error=>{console.error(error);process.exitCode=1;});
