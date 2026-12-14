const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const assert=require('node:assert/strict');
const sampleRate=1000;
const controller={getRecordingStartTime:()=>.125,getRecordingStopTime:()=>75};
const pcm=Int16Array.from({length:75000},(_,i)=>i%30000);
const full=new Blob([new Uint8Array(44),pcm]);
let samples;
class TestEncoder {
  constructor(){samples=[];}
  encodeBuffer(chunk){samples.push(...chunk);return Uint8Array.of(1);}
  flush(){return Uint8Array.of(2);}
}
const ctx={window:{lamejs:{Mp3Encoder:TestEncoder}},performance,Blob,DOMException,setTimeout,clearTimeout};
for(const name of ['content-cuts','mp3-export']){
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../extension',name+'.js'),'utf8'),ctx);
}
const raw=[
  {start:.125,end:1,kind:'none'},
  {start:1,end:3.721,audio:true,kind:'audio'},
  {start:3.721,end:6,audio:true,video:true,kind:'both'},
  {start:6,end:56,video:true,kind:'video'},
  {start:56,end:70,kind:'none'},
  {start:70,end:75,audio:true,kind:'audio'}
];
async function exercise(inMemory){
  const encode=ctx.window.VadanaMp3Export.create({
    controller,sampleRate,prepare(){},resident:()=>inMemory?full:null,
    openSource:()=>({readWindow:async time=>{
      const base=Math.round(time*sampleRate),end=Math.min(pcm.length,base+36000);
      return {data:pcm.slice(base,end),end:end/sampleRate};
    }})
  });
  for(const [mode,spans]of [
    ['audio',[[1000,4000],[5000,6000],[70000,75000]]],
    ['content',[[1000,4000],[5000,56000],[70000,75000]]],
    ['picture',[[3721,4000],[5000,56000]]],
    [null,[[125,75000]]]
  ]){
    const plan=mode?ctx.window.VadanaContentCuts.exportPlan(raw,mode,[{editBegin:4,editEnd:5}]):undefined;
    await encode({plan});
    assert.deepEqual(samples,spans.flatMap(([a,b])=>[...pcm.slice(a,b)]));
  }
}
(async()=>{
  await exercise(false);await exercise(true);
  console.log('PASS every sample of all three filters and full exports with edits, gaps, nonzero start and both PCM sources');
})().catch(error=>{console.error(error);process.exitCode=1;});
