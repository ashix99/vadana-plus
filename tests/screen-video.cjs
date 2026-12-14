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
let requests=0,painted,workers=0,closed=0,large=false;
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
      if(!large||time!==0)this.send({method:'decode',timeStamp:time,imgData:{time,width:8,height:8,
        data:large?{byteLength:3840*2160*4}:new Uint8Array(256)}});
      this.pending=false;
      this.send({method:'decode'});
    },1);
  }
  terminate(){if(!this.closed){closed++;this.closed=true;}}
}
const ctx={window:{parent:{location:{href:'https://recording.example/archive/'}}},document,Worker,URL,AbortController,Uint8Array,DataView,Blob,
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
  const second=[{name:'StreamManagerId_Mainstream',time:19000},'streamAdded',
    [{streamType:'screenshare',streamId:'second',streamName:'/screenshare_2',startTime:19000}]];
  const rapid=api.create({getRecordingStopTime:()=>36,playbackMgr:{indexInfo:[...index,second]}});
  let delayed,starts=0;
  ctx.fetch=async url=>{
    starts++;
    return url.pathname.endsWith('_1.flv')?new Response(new ReadableStream({start(pipe){delayed=pipe;}})):new Response(fixture);
  };
  try{
    rapid.ready(3,{wait:true});delayed.enqueue(fixture.subarray(0,30));await wait(5);
    rapid.ready(23,{wait:true});
    for(let i=0;i<150&&!rapid.ready(23,{wait:true});i++)await wait(4);
    assert.equal(rapid.status.videoTime,23);
    delayed.error(Error('Previous transfer failed'));await wait(15);
    assert.equal(rapid.status.videoTime,23,'stale errors cannot hide the new share');
    assert.equal(rapid.status.cacheBytes,fixture.length);
    assert.equal(rapid.status.error,'');assert.equal(starts,2);
  }finally{rapid.destroy();}
  assert.equal(workers,closed);
  // Split headers and frames across reads. Simulate a 4K decoder and a file
  // above the previous 64 MiB limit, including an archived-page seek.
  large=true;
  const big=api.create({getRecordingStopTime:()=>20,playbackMgr:{indexInfo:index}});
  const padding=Buffer.alloc(1024*1024);padding[0]=18;padding.writeUIntBE(padding.length-15,1,3);
  const first=fixture.subarray(0,13+17*23),rest=fixture.subarray(first.length);
  let download,fetchCount=0;
  ctx.fetch=async()=>{
    fetchCount++;
    return new Response(new ReadableStream({start(controller){download=controller;}}),
      {headers:{'content-length':String(92*padding.length+fixture.length)}});
  };
  const show=async(time,expected)=>{
    for(let i=0;i<120;i++){
      if(big.ready(time,{wait:true,rate:4})===true){
        assert.equal(painted,expected);
        assert.equal(big.status.error,'');
        return;
      }
      await wait(3);
    }
    assert.fail(JSON.stringify(big.status));
  };
  try{
    assert.equal(big.ready(1,{wait:true}),false);
    download.enqueue(first.subarray(0,7));download.enqueue(first.subarray(7,28));download.enqueue(first.subarray(28));
    await show(1,200);
    for(let i=1;i<21;i++)await show(1.05+i*.2,i*200);
    assert.equal(big.ready(9.4,{wait:true}),false,'hold until bytes for destination arrive');
    for(let i=0;i<92;i++)download.enqueue(padding);
    download.enqueue(rest);download.close();
    await show(9.4,8400);await show(3.41,2400);
    assert.equal(big.status.cacheBytes,92*padding.length+fixture.length);
    assert.equal(big.ready(19),null);
    await show(9.4,8400);
    let packets=0;
    for await(const frame of big.framesForExport(api.screenTracks(index,20)[0],new AbortController().signal)){
      assert.equal(frame.time,packets++*200);assert.equal(frame.bytes.length,2);
    }
    assert.equal(packets,90);
    const clipped={...api.screenTracks(index,20)[0],spans:[{start:3.5,end:4},{start:13.9,end:14}]};
    const stamps=[];
    for await(const frame of big.framesForExport(clipped,new AbortController().signal))stamps.push(frame.time);
    assert.deepEqual(stamps,[2000,2200,2400,2600,2800,12000,12200,12400,12600,12800]);
    assert.equal(fetchCount,1,'returning to a large stream and exporting it both reuse the archived bytes');
    console.log('PASS progressive 92 MiB FLV, missing initial image, 4K cache pressure, cross-stream rewind and export reuse');
  }finally{big.destroy();}
  assert.equal(workers,closed);
})().catch(error=>{console.error(error);process.exitCode=1;});
