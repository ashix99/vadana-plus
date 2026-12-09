const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const index=[
  [{name:'StreamManagerId_Mainstream',time:1000},'streamAdded',[{streamType:'screenshare',streamId:'first',streamName:'/screenshare_1',startTime:1000}]],
  [{name:'StreamManagerId_Mainstream',time:19000},'streamRemoved',[{streamType:'screenshare',streamId:'first',streamName:'/screenshare_1'}]]
];
const head=Buffer.from([70,76,86,1,1,0,0,0,9,0,0,0,0]);
const packet=(i,codec=4)=>{
  const b=Buffer.alloc(17),time=200*i;
  b[0]=9;b[3]=2;b[4]=(time>>16)&255;b[5]=(time>>8)&255;b[6]=time&255;
  b[11]=(i%10===0?16:32)+codec;b[12]=1;b.writeUInt32BE(13,13);
  return b;
};
const fixture=Buffer.concat([head,...Array.from({length:90},(_,i)=>packet(i))]);
let requests=0,painted,workers=0,closed=0;
const rect={left:5,top:15,width:400,height:300},pod={getClientRects:()=>[rect],getBoundingClientRect:()=>rect};
const document={querySelectorAll:selector=>selector.endsWith(' canvas')?[]:[pod],body:{append(){}},
  createElement:()=>({style:{},setAttribute(){},remove(){},getContext:()=>({putImageData(image){painted=image.time;}})})};
class Worker{
  constructor(url){assert.equal(url.origin,'https://recording.example');workers++;setTimeout(()=>this.send({method:'ready'}),1);}
  send(data){if(!this.closed)this.onmessage?.({data});}
  postMessage(message){
    if(message.method==='open'){setTimeout(()=>this.send({method:'open',returnValue:1}),1);return;}
    assert.ok(!this.pending,'do not advance on the worker’s frame message');
    this.pending=true;
    const time=message.videoBuffer.timeStamp;
    setTimeout(()=>{
      this.send({method:'decode',timeStamp:time,imgData:{time,width:8,height:8,data:new Uint8Array(256)}});
      this.pending=false;
      this.send({method:'decode'});
    },1);
  }
  terminate(){if(!this.closed){closed++;this.closed=true;}}
}
const ctx={window:{parent:{location:{href:'https://recording.example/archive/'}}},document,Worker,URL,AbortController,Uint8Array,DataView,
  location:{origin:'https://recording.example',href:'https://recording.example/common/meetinghtml/index.html'},setTimeout,clearTimeout,
  async fetch(url,options){
    assert.equal(url.pathname,'/archive/output/screenshare_1.flv');
    assert.equal(options.credentials,'same-origin');requests++;
    await wait(50);
    return new Response(fixture,{headers:{'Content-Length':String(fixture.length)}});
  }};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../extension/screen-video.js'),'utf8'),ctx);
const api=ctx.window.VadanaScreenVideo;
assert.equal(api.screenTracks(index,20)[0].end,19);
assert.throws(()=>api.videoTags(Buffer.concat([head,packet(0,7)])),/Unsupported/);
assert.equal(api.frameAt(api.videoTags(fixture),493),2);
(async()=>{
  const screen=api.create({getRecordingStopTime:()=>20,playbackMgr:{indexInfo:index}});
  const render=async time=>{
    for(let i=0;i<80;i++){if(screen.ready(time,{wait:true,rate:3})===true)return;await wait(5);}
    assert.fail('Timed out waiting for screen frame');
  };
  try{
    assert.equal(screen.ready(9.4,{wait:true}),false,'cold screen loading holds the selected time');
    await render(9.4);assert.equal(painted,8400);assert.equal(screen.status.videoTime,9.4);
    await render(12.51);assert.equal(painted,11400);
    await render(9.4);assert.equal(painted,8400);
    assert.equal(requests,1,'backward and forward seeks use the compressed in-memory cache');
    assert.equal(screen.status.cacheBytes,fixture.length);
    assert.equal(screen.ready(19),null,'end of screen share leaves the native content visible');
  }finally{screen.destroy();}
  assert.equal(workers,closed);
  console.log('PASS screen-share bounds, VP6 keyframe lookup, paused Share placeholder, cached backward/forward seeks and disposal');
})().catch(error=>{console.error(error);process.exitCode=1;});
