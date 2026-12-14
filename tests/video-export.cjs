const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const ctx={window:{parent:{location:{href:'https://recording.example/archive/'}}},location:{origin:'https://recording.example'},
  Blob,Uint8Array,DataView,performance,URL,AbortController,DOMException,setTimeout,clearTimeout};
vm.createContext(ctx);
for(const name of ['vendor/lame.min.js','screen-video.js','video-export.js'])
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension',name),'utf8'),ctx);
const api=ctx.window.VadanaVideoExport;
const indexInfo=[1,2,3].map(i=>[{name:'StreamManagerId_Mainstream',time:i*1000},'streamAdded',
  [{streamType:'screenshare',streamId:i,streamName:'screen_'+i,startTime:i*1000}]]);
const controller={getRecordingStartTime:()=>.5,getRecordingStopTime:()=>3.5,playbackMgr:{indexInfo}};
const header=Buffer.from([70,76,86,1,1,0,0,0,9,0,0,0,0]);
function frame(time,key){
  const b=Buffer.alloc(19);b[0]=9;b[3]=4;b.writeUIntBE(time,4,3);
  b[11]=key?20:36;b.writeUInt32BE(15,15);return b;
}
ctx.fetch=async (url,options)=>{
  assert.equal(url.origin,ctx.location.origin);assert.equal(options.credentials,'same-origin');
  if(url.pathname.endsWith('_1.flv'))return new Response(header);
  return new Response(Buffer.concat([header,frame(50,true),frame(360,false),frame(1010,true)]));
};
async function test(sr){
  const enc=new ctx.lamejs.Mp3Encoder(1,sr,128);
  const mp3=new Blob([enc.encodeBuffer(new Int16Array(3*sr)),enc.flush()]);
  const signal=new AbortController().signal;
  const opts={controller,signal,audio:{exportMp3:async()=>mp3}};
  const file=await api.create(opts);
  assert.equal(file.type,'video/x-flv');
  const b=Buffer.from(await file.arrayBuffer());assert.equal(b[4],5);
  const times=[],audio=[],keys=[];let last=-1,at=13;
  for(;at<b.length;){
    const type=b[at],length=b.readUIntBE(at+1,3),t=b.readUIntBE(at+4,3)+b[at+7]*0x1000000;
    assert.ok(t>=last);last=t;
    assert.equal(b.readUInt32BE(at+11+length),length+11);
    if(type===9){times.push(t);if(b[at+11]===20)keys.push(at);}
    if(type===8){assert.equal(b[at+11],46);audio.push(b.subarray(at+12,at+11+length));}
    at+=length+15;
  }
  assert.equal(at,b.length);assert.deepEqual(times,[1550,1860,2550,2860]);
  assert.ok(last>=2990&&last<3100);
  assert.deepEqual(Buffer.concat(audio),Buffer.from(await mp3.arrayBuffer()));
  const seek=b.indexOf('filepositions')+18;
  assert.equal(b.readDoubleBE(seek+1),keys[0]);assert.equal(b.readDoubleBE(seek+10),keys[1]);
  assert.equal(b.readDoubleBE(b.indexOf('duration')+9),3);
  const job=new AbortController();job.abort();
  await assert.rejects(api.create({...opts,signal:job.signal}),{name:'AbortError'});
  await assert.rejects(api.create({...opts,audio:{exportMp3:async()=>mp3.slice(0,-1)}}),/MP3/);
  await assert.rejects(api.create({...opts,controller:{...controller,playbackMgr:{indexInfo:[]}}}),/اشتراک/);
  if(sr===44100){
    const plan={duration:1,segments:[{start:2,end:2.5,offset:0},{start:3,end:3.5,offset:.5}]};
    const short=new ctx.lamejs.Mp3Encoder(1,sr,128);
    const clip=new Blob([short.encodeBuffer(new Int16Array(sr)),short.flush()]);
    const cached={...opts,plan,audio:{exportMp3:async args=>{assert.equal(args.plan,plan);return clip;}}};
    const cut=Buffer.from(await (await api.create(cached)).arrayBuffer());
    const clippedTimes=[];
    for(let i=13;i<cut.length;i+=15+cut.readUIntBE(i+1,3))if(cut[i]===9)clippedTimes.push(cut.readUIntBE(i+4,3));
    assert.deepEqual(clippedTimes,[50,360,550,860],'lossless FLV cut shares the MP3 timeline');
    assert.equal(cut.readDoubleBE(cut.indexOf('duration')+9),1);
    await assert.rejects(api.create({...opts,plan:{duration:.5,segments:[{start:2.1,end:2.6,offset:0}]}}),/H.264/);
    // Cross both the input MP3 and output FLV page boundaries. Fractional
    // millisecond frame lengths must not accumulate timestamp error.
    const copies=37,source=new Blob(Array(copies).fill(mp3));
    const duration=audio.length*1152*copies/sr;
    const output=await api.create({...opts,controller:{...controller,getRecordingStopTime:()=>.5+duration},audio:{exportMp3:async()=>source}});
    const bytes=Buffer.from(await output.arrayBuffer());
    let packets=0;
    for(let i=13;i<bytes.length;){
      const length=bytes.readUIntBE(i+1,3);
      if(bytes[i]===8){
        assert.equal(bytes.readUIntBE(i+4,3),Math.round(packets*1152000/sr));
        packets++;
      }
      i+=15+length;
    }
    assert.equal(packets,copies*audio.length);
    const cancel=new AbortController();
    await assert.rejects(api.create({...opts,signal:cancel.signal,progress(v,stage){if(stage==='video')cancel.abort();}}),{name:'AbortError'});
    await assert.rejects(api.create({...opts,screenVideo:{async *framesForExport(){}}}),/قاب/);
  }
}
(async()=>{for(const sr of [48000,44100,32000])await test(sr);
  console.log('PASS full-class FLV, blank shares, exact audio, native video timing, seek index, cancellation and truncation');
})().catch(error=>{console.error(error);process.exitCode=1;});
