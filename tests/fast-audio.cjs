const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'..','extension');
const code=fs.readFileSync(path.join(root,'fast-audio.js'),'utf8');
const vendor=fs.readFileSync(path.join(root,'vendor/soundtouch.js'),'utf8');
const turn=()=>new Promise(resolve=>setImmediate(resolve));
function flv(seconds=40) {
  const tags=[];
  for(let i=0;i<seconds*22050/1024;i++) {
    const size=257,time=Math.round(i*1024/22050*1000),a=new Uint8Array(11+size+4),v=new DataView(a.buffer);
    a[0]=8;a[3]=size&255;a[2]=size>>8;a[4]=(time>>16)&255;a[5]=(time>>8)&255;a[6]=time&255;a[11]=106;
    v.setUint32(a.length-4,11+size);tags.push(a);
  }
  const out=new Uint8Array(13+tags.reduce((n,t)=>n+t.length,0));out.set([70,76,86,1,4,0,0,0,9]);let at=13;
  for(const t of tags){out.set(t,at);at+=t.length;}return out;
}
async function harness({duration=40,tracks=1,failTrack=-1,stallFetch=false,failFetch=false,delayFetch=0,contextRate=22050,engineMode='memory',recordingStart=0,screenVideo}={}) {
  let nativeNow=0,node,created=0,closed=0,requests=0,Processor,workletCtx,nativeMediaPlaying=true;
  const source=flv(duration/tracks),sr=contextRate;
  const audio=new EventTarget();audio.currentTime=0;audio.paused=true;audio.src='';audio.load=()=>queueMicrotask(()=>audio.dispatchEvent(new Event('loadedmetadata')));
  audio.play=async()=>{if(audio.paused){audio.paused=false;queueMicrotask(()=>audio.dispatchEvent(new Event('play')));}};
  audio.pause=()=>{if(!audio.paused){audio.paused=true;queueMicrotask(()=>audio.dispatchEvent(new Event('pause')));}};
  audio.removeAttribute=()=>{audio.src='';};
  const player={isAudioPlayerInitialized:true,initializeAudioPlayer(){throw new DOMException('cannot start twice','InvalidStateError');},audioContext:{sampleRate:sr,createMediaElementSource:()=>({connect(){},disconnect(){}}),state:'running',audioWorklet:{async addModule(url){
    const js=await (await fetch(url)).text();
    workletCtx=vm.createContext({AudioWorkletProcessor:class{constructor(){this.port={onmessage:null,postMessage(m){queueMicrotask(()=>node.port.onmessage?.({data:m}));}};}},registerProcessor:(_name,C)=>{Processor=C;},Float32Array});
    vm.runInContext(js,workletCtx);
  }},resume:async()=>{}},audioScheduler:{connect(){},disconnect(){}},gainNode:{},doPlay(){}};
  class Node {
    constructor(){this.processor=new Processor();node=this;this.port={onmessage:null,postMessage:m=>this.processor.port.onmessage({data:m}),close(){}};}
    connect(){} disconnect(){}
  }
  const index=Array.from({length:tracks},(_,i)=>[
    {0:{name:'streamAdded',time:i*duration/tracks*1000},1:{0:{streamId:'cameraVoip_'+i,streamName:'/cameraVoip_'+i+'_1',streamType:'cameraVoip',startTime:i*duration/tracks*1000}}},
    {0:{name:'VoipId_Mainstream',time:(i+1)*duration/tracks*1000},1:'stopStream',2:['cameraVoip_'+i]}
  ]).flat();
  const c={currentTime:0,playState:'play',isSeeking:false,connectAudioMgr:{voipPlayback:{streamMgr:{isSyncPauseEnabled:()=>true}}},playbackMgr:{indexInfo:index},
    getRecordingStopTime:()=>duration,getRecordingStartTime:()=>recordingStart,
    updateTimeDisplay(time){this.currentTime=time===undefined?nativeNow:time;},
    pause(value,smart){if(!smart)this.playState=value?'pause':'play';nativeMediaPlaying=!value;this.updateTimeDisplay(this.currentTime);},
    forwardByTime(time){this.currentTime=time;},backwardByTime(time){this.currentTime=time+recordingStart;nativeMediaPlaying=true;},
    smartPause(){this.playStateBeforeSmartPause=this.playState;},smartResume(){this.updateTimeDisplay();},
    convertPause(){this.playStateBeforeConvertPause=this.playState;},convertResume(){this.updateTimeDisplay();},
    reconnectPause(){this.playStateBeforeReconnect=this.playState;},reconnectResume(){this.playState=this.playStateBeforeReconnect;}

  };
  const nativeWaits=new Set();
  c.streamMgr={streamHandlers:{
    cameraVoip_2:{streamType:'cameraVoip',mediaType:'audio',myStreamInfo:{netStream:{internalId:()=>'nsID_8'}}},
    screenshare_8:{streamType:'screenshare',myStreamInfo:{netStream:{internalId:()=>'nsID_9'}}}
  }};
  c.smartPauseHandler={
    get isSmartPaused(){return nativeWaits.size>0;},
    smartPause(id){if(!nativeWaits.size)c.smartPause();nativeWaits.add(id);},
    smartResume(id){if(nativeWaits.delete(id)&&!nativeWaits.size)c.smartResume();}
  };
  const originals={update:c.updateTimeDisplay,pause:c.pause,forward:c.forwardByTime,initializeAudio:player.initializeAudioPlayer};
  class Decoder {
    static EVENTS={AUDIO_DECODER_READY:'audioDecoderReady',DECODED_AUDIO:'decodedAudio'};
    static getNewInstance(){
      created++;let off=false;
      const worker={onmessage:null,postMessage(m){if(off)return;const frames=Math.floor((m.audioData.byteLength-1)/256*1024*sr/22050),pcm=new Int16Array(frames);for(let i=0;i<frames;i++)pcm[i]=12000*Math.sin(2*Math.PI*440*(i+m.timeStamp/1000*sr)/sr);queueMicrotask(()=>{if(!off)worker.onmessage({data:{method:'decode',audioPkt:pcm}});});}};
      queueMicrotask(()=>worker.onmessage({data:{method:'decoderinitialised',status:1}}));
      return {decoder:worker,terminate(){if(!off){off=true;closed++;}}};
    }
  }
  const win={parent:{location:{href:'https://example.ec.iau.ir/recording/'}},VadanaSoundTouch:null};
  class Control{constructor(){this.nodes={};this.hidden=true;}setAttribute(){}addEventListener(){}removeEventListener(){}remove(){}querySelector(k){return this.nodes[k]||=new Control();}}
  const ctx=vm.createContext({window:win,location:{origin:'https://example.ec.iau.ir'},console,document:{createElement:tag=>tag==='audio'?audio:new Control(),body:{append(){}},addEventListener(){},removeEventListener(){}},URL,Blob,DOMException,AbortController,Float32Array,Int16Array,Uint8Array,DataView,setTimeout,clearTimeout,setInterval,clearInterval,performance,AudioWorkletNode:Node,
    fetch:async(url,options)=>{requests++;if(stallFetch)return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));if(delayFetch)await new Promise(r=>setTimeout(r,delayFetch));assert.equal(options.credentials,'same-origin');assert.match(url.pathname,/^\/recording\/output\/cameraVoip_\d+_1\.flv$/);if(failFetch||url.pathname.includes('cameraVoip_'+failTrack+'_'))return new Response('',{status:403});return new Response(source);}
  });
  if(stallFetch)ctx.setTimeout=(fn,ms,...args)=>setTimeout(fn,ms===45000?15:ms,...args);
  vm.runInContext(fs.readFileSync(path.join(root,'playback-timing.js'),'utf8'),ctx);
  vm.runInContext(fs.readFileSync(path.join(root,'audio-recovery.js'),'utf8'),ctx);
  vm.runInContext(fs.readFileSync(path.join(root,'mp3-export.js'),'utf8'),ctx);
  vm.runInContext(vendor,ctx);vm.runInContext(engineMode!=='memory'?fs.readFileSync(path.join(root,'streaming-audio.js'),'utf8'):code,ctx);
  vm.runInContext(fs.readFileSync(path.join(root,'control-ui.js'),'utf8'),ctx);
  vm.runInContext(fs.readFileSync(path.join(root,'content-cuts.js'),'utf8'),ctx);
  if(engineMode==='opus')vm.runInContext(fs.readFileSync(path.join(root,'opus-audio.js'),'utf8'),ctx);
  const api=engineMode==='opus'?win.VadanaOpusAudio:engineMode==='streaming'?win.VadanaStreamingAudio:win.VadanaFastAudio;
  let notifiedPlaying;const engine=api.create({controller:c,player,requireModule:{c:{decoder:{exports:{default:Decoder}}}},screenVideo,onPlaybackState:value=>{notifiedPlaying=value;}});
  let output=[];
  async function render(seconds) {
    const blocks=Math.ceil(seconds*sr/128);
    for(let i=0;i<blocks;i++) {
      if(engineMode==='memory'&&!audio.paused){audio.currentTime=Math.min(duration,audio.currentTime+128/sr*audio.playbackRate);if(audio.currentTime>=duration){audio.paused=true;audio.dispatchEvent(new Event('ended'));}}
      const out=new Float32Array(128);if(engineMode!=='memory')node?.processor.process([],[[out]]);output.push(...out);
      c.updateTimeDisplay();nativeNow+=128/sr;await turn();
    }
    return output;
  }
  return {engine,c,player,audio,nativeAdvance(time){nativeNow=time;c.updateTimeDisplay();},createCuts:raw=>win.VadanaContentCuts.create({controller:c,getSegments:()=>raw,button:new Control()}),get notifiedPlaying(){return notifiedPlaying;},get nativeMediaPlaying(){return nativeMediaPlaying;},api,originals,render,attachEncoder(){vm.runInContext(fs.readFileSync(path.join(root,'vendor/lame.min.js'),'utf8'),ctx);win.lamejs=ctx.lamejs;},clearOutput(){output=[];},get counts(){return{created,closed,requests};}};
}
(async()=>{
  for(const mode of ['memory','streaming','opus'])for(const rate of [3,4]){
    const h=await harness({duration:40,engineMode:mode,recordingStart:.26});try{
      h.c.currentTime=18;await h.engine.setRate(rate);await h.render(.2);const checkpoint=h.engine.status.time;
      h.c.reconnectPause();h.c.timeAtConnectionFailure=h.c.currentTime-5;h.c.updateTimeDisplay(0);
      assert.equal(h.engine.status.state,'reconnecting');await h.render(.2);
      assert.ok(Math.abs(h.engine.status.time-checkpoint)<.1,'audio waits at reconnect checkpoint');
      h.c.reconnectResume();assert.ok(Math.abs(h.c.timeAtConnectionFailure-(checkpoint-.26))<.001,'restore the relative seek target without the five-second rewind');
      h.c.backwardByTime(h.c.timeAtConnectionFailure);await new Promise(r=>setTimeout(r,150));
      assert.equal(h.engine.status.state,'playing');assert.equal(h.engine.status.rate,rate);assert.ok(Math.abs(h.engine.status.time-checkpoint)<.1);
      h.c.pause(true);const paused=h.engine.status.time;h.c.reconnectPause();h.c.updateTimeDisplay(0);h.c.reconnectResume();h.c.backwardByTime(h.c.timeAtConnectionFailure);await new Promise(r=>setTimeout(r,150));
      assert.equal(h.engine.status.state,'paused');assert.ok(Math.abs(h.engine.status.time-paused)<.1);
      h.c.pause(false);await h.render(.1);const beforePause=h.engine.status.time;
      h.c.reconnectPause();h.c.pause(true);
      assert.equal(h.engine.status.state,'reconnecting','user pause changes resume intent without restarting the renderer');
      h.c.updateTimeDisplay(0);h.c.reconnectResume();h.c.backwardByTime(h.c.timeAtConnectionFailure);await new Promise(r=>setTimeout(r,150));
      assert.equal(h.engine.status.state,'paused');assert.ok(Math.abs(h.engine.status.time-beforePause)<.1);
      console.log('PASS '+mode+' '+rate+'x genuine reconnect keeps clock, rate, play/pause and native recovery');
    }finally{h.engine.destroy();}
  }
  for(const mode of ['memory','streaming','opus']){
    const late=await harness({duration:40,delayFetch:60,engineMode:mode});try{
      late.c.currentTime=18;
      const preparing=late.engine.setRate(2);
      assert.equal(late.engine.status.state,'preparing');
      late.c.pause(false);late.nativeAdvance(23);
      assert.equal(late.c.currentTime,23,'class advanced natively while audio was preparing');
      await preparing;
      assert.equal(late.engine.status.time,23,'prepared audio must take over at the latest class position, not the old start');
      assert.equal(late.c.currentTime,23,'handoff preserves the visible class position');
      assert.equal(late.engine.status.state,'playing');
      console.log('PASS '+mode+' late audio takeover preserves the moving native class position');
    }finally{late.engine.destroy();}
  }
  for(const mode of ['memory','streaming','opus']){
    const paused=await harness({duration:40,delayFetch:40,engineMode:mode});try{
      paused.c.currentTime=12;paused.c.pause(true);const pending=paused.engine.setRate(5);
      await pending;assert.equal(paused.engine.status.time,12);assert.equal(paused.c.currentTime,12);assert.equal(paused.c.playState,'pause');
      assert.equal(paused.engine.status.state,'paused');assert.equal(paused.engine.status.rate,5);
      console.log('PASS '+mode+' preparation retains a nonzero paused position at 5x');
    }finally{paused.engine.destroy();}
    const beyond=await harness({duration:100,delayFetch:60,engineMode:mode});try{
      beyond.c.currentTime=10;const pending=beyond.engine.setRate(2);beyond.c.pause(false);beyond.nativeAdvance(45);beyond.c.pause(true);
      await pending;assert.equal(beyond.engine.status.time,45);assert.equal(beyond.c.currentTime,45);assert.equal(beyond.engine.status.state,'paused');
      beyond.c.pause(false);await beyond.render(.2);assert.ok(beyond.engine.status.time>45&&beyond.engine.status.time<46);
      console.log('PASS '+mode+' handoff beyond original PCM window and pause before completion');
    }finally{beyond.engine.destroy();}
    const seek=await harness({duration:40,delayFetch:90,engineMode:mode});try{
      seek.c.currentTime=18;const pending=seek.engine.setRate(2);seek.c.backwardByTime(7,true);
      await pending;await new Promise(r=>setTimeout(r,230));
      assert.equal(seek.engine.status.time,7);assert.equal(seek.c.currentTime,7);assert.equal(seek.engine.status.state,'playing');
      console.log('PASS '+mode+' explicit seek during preparation wins over stale completion');
    }finally{seek.engine.destroy();}
  }
  for(const rate of [.1,.5,1.1,1.2,1.5,2,2.5,2.9,3,5]) {
    const h=await harness();try{
      assert.doesNotThrow(()=>h.player.initializeAudioPlayer(),'native Play interaction can initialize an already-active audio player safely');
      h.c.pause(true);
      assert.doesNotThrow(()=>{h.player.initializeAudioPlayer();h.c.pause(false);},'native Play handler must reach its resume operation');
      assert.equal(h.c.playState,'play');
      await h.engine.setRate(rate);assert.equal(h.engine.status.state,'playing');assert.equal(h.notifiedPlaying,true);
      assert.equal(h.engine.status.memoryReady,true);assert.equal(h.engine.status.progress,1);assert.equal(h.engine.status.renderer,'native-memory');assert.equal(h.engine.status.preservesPitch,true);assert.equal(h.audio.playbackRate,rate);
      assert.equal(h.counts.created,1,'decode each entire source once with continuous codec state');assert.equal(h.engine.status.fileCacheBytes,0,'release compressed source cache after memory preparation');
      const wav=await(await fetch(h.audio.src)).arrayBuffer(),view=new DataView(wav);assert.equal(view.getUint32(24,true),22050);assert.equal(view.getUint32(40,true),40*22050*2);assert.equal(wav.byteLength,44+40*22050*2);
      const countBefore=h.counts.requests;await h.engine.setRate(1.5);await h.engine.setRate(rate);assert.equal(h.counts.requests,countBefore,'rate change must reuse full memory without downloads');assert.equal(h.counts.created,1,'rate change must not restart decoder');
      const out=await h.render(7);const elapsed=h.engine.status.time;
      assert.ok(Math.abs(elapsed-7*rate)<.12,`sample clock ${rate}: ${elapsed}`);
      assert.equal(h.engine.status.stats.errors,0);
      assert.ok(h.counts.requests===1,'entire track downloaded once before playback');
      const beforeSmart=h.engine.status.time;h.c.pause(true,true);await h.render(.2);
      assert.equal(h.audio.paused,false,'native buffering cannot silently pause independent audio');
      assert.equal(h.c.playState,'play');assert.ok(h.engine.status.time>beforeSmart);
      h.c.pause(false,true);assert.equal(h.audio.paused,false);
      h.c.pause(true);assert.equal(h.notifiedPlaying,false);await h.render(.1);const time=h.engine.status.time;await h.render(.5);assert.equal(h.engine.status.time,time,'pause cannot advance rendered clock after the final in-flight report');
      h.c.pause(false);await h.render(.5);assert.ok(h.engine.status.time>time);
      h.c.pause(true);h.c.forwardByTime(20,true);h.nativeAdvance(20.2);
      await new Promise(resolve=>setTimeout(resolve,130));
      for(let i=0;i<10&&h.engine.status.state==='preparing';i++)await turn();
      assert.equal(h.engine.status.rate,rate);assert.equal(h.c.playState,'pause');
      assert.ok(Math.abs(h.engine.status.time-20)<.05,'native seek restores matching independent audio time');
      h.c.pause(false);await h.render(.3);assert.ok(h.engine.status.time>20);
      const beforeNormal=h.engine.status.time,prepared=h.audio.src;
      await h.engine.setRate(1);assert.equal(h.engine.status.state,'playing');
      assert.equal(h.engine.status.time,beforeNormal);assert.equal(h.audio.src,prepared);
      await h.engine.setRate(.5);assert.equal(h.engine.status.time,beforeNormal);assert.equal(h.audio.src,prepared);
      await h.engine.setRate(1);
      assert.equal(h.engine.status.rate,1);
      console.log(`PASS ${rate}x complete memory readiness, media clock, cached seek and seamless 1x transitions`);
    }finally{h.engine.destroy();assert.equal(h.c.updateTimeDisplay,h.originals.update);assert.equal(h.player.initializeAudioPlayer,h.originals.initializeAudio);assert.equal(h.counts.created,h.counts.closed);}
  }
  const h=await harness({duration:3});try{await h.engine.setRate(3);await h.render(1.2);assert.equal(h.c.playState,'pause');assert.equal(h.c.currentTime,3);assert.equal(h.engine.status.stats.errors,0);console.log('PASS native ended event pauses at the exact recording tail');}finally{h.engine.destroy();}
  const direct=await harness();try{
    await direct.engine.setRate(2);direct.audio.pause();await turn();
    assert.equal(direct.c.playState,'pause');assert.equal(direct.notifiedPlaying,false);
    await direct.audio.play();await turn();
    assert.equal(direct.c.playState,'play');assert.equal(direct.notifiedPlaying,true);
    direct.c.isSeekingWait=true;direct.c.forwardByTime(23);await turn();
    assert.equal(direct.audio.paused,true);
    assert.equal(direct.notifiedPlaying,true,'internal buffering does not change the playback intent');
    console.log('PASS direct audio-element play/pause updates the recording and temporary buffering keeps playback intent');
  }finally{direct.engine.destroy();}
  const denied=await harness({failFetch:true});try{await denied.engine.setRate(2);assert.equal(denied.engine.status.state,'error');assert.equal(denied.c.playState,'pause');assert.equal(denied.engine.status.rate,1);console.log('PASS unavailable source stops with an explicit error, without false accelerated playback');}finally{denied.engine.destroy();}
  const exported=await harness({duration:3});try{exported.attachEncoder();const progress=[];const blob=await exported.engine.exportMp3({progress:p=>progress.push(p)});assert.equal(blob.type,'audio/mpeg');assert.ok(blob.size>47000&&blob.size<51000);assert.equal(exported.c.playState,'pause');assert.equal(progress.at(-1),1);await exported.engine.setRate(2);await exported.engine.setRate(1);const again=await exported.engine.exportMp3();assert.ok(again.size>47000,'MP3 still works after leaving memory playback');const signal=AbortSignal.abort();await assert.rejects(exported.engine.exportMp3({signal}),{name:'AbortError'});console.log('PASS full-speed MP3 export, bounded PCM decoding, progress, paused playback and cancellation');}finally{exported.engine.destroy();}
  const warm=await harness({duration:3.01451,recordingStart:.261});try{
    await warm.engine.setRate(3);warm.attachEncoder();
    const {requests,created}=warm.counts;const stages=[];
    const blob=await warm.engine.exportMp3({progress:(value,stage)=>stages.push([value,stage])});
    assert.ok(blob.size>43000&&blob.size<46000);
    assert.equal(warm.counts.requests,requests,'export reuses the prepared waveform without network requests');
    assert.equal(warm.counts.created,created,'export never decodes the class again');
    assert.deepEqual(stages.at(-1),[1,'encode']);
    assert.equal(await warm.engine.exportMp3(),blob,'repeat download reuses the previous MP3');
    const plan={segments:[{start:.5,end:1},{start:1.75,end:2.25}]};
    const cut=await warm.engine.exportMp3({plan});
    assert.ok(cut.size>15500&&cut.size<17500);
    assert.equal(await warm.engine.exportMp3({plan}),cut);
    assert.notEqual(await warm.engine.exportMp3({plan:{segments:[{start:.75,end:1.75}]}}),cut,'equal lengths do not share cached bytes');
    assert.equal((await warm.engine.exportMp3()).size,blob.size);
    assert.equal(warm.counts.requests,requests);
    console.log('PASS prepared audio MP3 export reuses PCM and keeps the recording start offset');
  }finally{warm.engine.destroy();}
  for(const rate of [.1,.5,1.2,1.5,2,2.5,3,5]){const h=await harness({engineMode:'streaming'});try{await h.engine.setRate(rate);const out=await h.render(2);assert.equal(h.engine.status.state,'playing');assert.ok(Math.abs(h.engine.status.time-2*rate)<(2048+128)/22050*rate,'worklet clock reports within one telemetry block');assert.equal(h.engine.status.stats.underrunFrames,0);assert.ok(h.engine.status.stats.peakPcmBytes<20*1024*1024);let crossings=0;for(let i=11025;i<out.length-1;i++)if(out[i]<=0&&out[i+1]>0)crossings++;const hz=crossings/((out.length-11025)/22050);assert.ok(Math.abs(hz-440)<10,`pitch at ${rate}x: ${hz}`);const before=h.engine.status.time;await h.engine.setRate(1);assert.equal(h.engine.status.state,'playing');assert.ok(Math.abs(h.engine.status.time-before)<.01);await h.engine.setRate(.5);assert.ok(Math.abs(h.engine.status.time-before)<.01);console.log('PASS selectable streaming '+rate+'x pitch, clock and bounded PCM');}finally{h.engine.destroy();assert.equal(h.counts.created,h.counts.closed);}}
  for(const engineMode of ['memory','streaming','opus'])for(const rate of [.1,1,3]){
    const h=await harness({engineMode});
    try{
      await h.engine.setRate(rate);
      h.c.isSeekingWait=true;h.c.forwardByTime(23,true);
      h.c.smartPause();h.c.convertPause();h.nativeAdvance(26);
      assert.equal(h.engine.status.time,23);
      assert.equal(h.c.currentTime,23,'native pacing cannot eat time during a seek');
      h.c.isSeekingWait=false;
      await new Promise(resolve=>setTimeout(resolve,70));
      h.c.smartResume();
      await h.render(.25);h.nativeAdvance(27);
      assert.equal(h.c.currentTime,23,'conversion still holds time after the buffer is ready');
      h.c.convertResume();
      assert.equal(h.engine.status.time,23,'resume starts at the seek destination');
      if(rate===1){h.nativeAdvance(24);assert.equal(h.c.currentTime,24);}
      else {await h.render(.4);assert.ok(h.engine.status.time>23);}
      h.c.isSeekingWait=true;h.c.backwardByTime(15);h.c.forwardByTime(25);
      h.c.pause(true);h.c.isSeekingWait=false;
      await new Promise(resolve=>setTimeout(resolve,70));
      assert.equal(h.engine.status.time,25,'the latest target wins');
      assert.equal(h.c.playState,'pause');
      h.c.backwardByTime(10);await turn();
      assert.equal(h.nativeMediaPlaying,false,'native backward seek cannot restart paused streams');
      assert.equal(h.notifiedPlaying,false,'the button stays in its paused playback state');
      console.log(`PASS ${engineMode} ${rate}x holds the clock through asynchronous seeks, overlapping waits and rapid jumps`);
    }finally{h.engine.destroy();}
  }
  for(const engineMode of ['memory','streaming','opus']){
    let pictureReady=true;
    const h=await harness({engineMode,screenVideo:{ready:()=>pictureReady}});
    try{
      await h.engine.setRate(3);await h.render(.2);
      pictureReady=false;
      h.c.forwardByTime(23,true);
      await new Promise(resolve=>setTimeout(resolve,150));
      h.nativeAdvance(25);
      await h.render(.25);
      assert.equal(h.engine.status.time,23);
      assert.equal(h.c.currentTime,23);
      assert.equal(h.engine.status.visualWaiting,true);
      pictureReady=true;
      await new Promise(resolve=>setTimeout(resolve,90));
      assert.equal(h.engine.status.visualWaiting,false);
      assert.equal(h.engine.status.time,23);
      await h.render(.35);
      assert.ok(h.engine.status.time>23);
      console.log('PASS '+engineMode+' audio and class clock remain at the seek target until the screen frame is ready');
      h.c.pause(true);pictureReady=false;
      h.c.forwardByTime(28,true);h.c.backwardByTime(15);
      await new Promise(resolve=>setTimeout(resolve,130));
      assert.equal(h.engine.status.visualWaiting,true);
      h.c.pause(false);
      assert.equal(h.engine.status.wantsPlay,true);
      await h.render(.1);assert.equal(h.engine.status.time,15);
      pictureReady=true;await new Promise(resolve=>setTimeout(resolve,100));
      await h.render(.25);assert.equal(h.engine.status.state,'playing');assert.ok(h.engine.status.time>15);
      pictureReady=false;h.c.forwardByTime(26,true);
      await new Promise(resolve=>setTimeout(resolve,130));
      h.c.pause(true);await h.engine.setRate(4);
      assert.equal(h.engine.status.rate,4);
      pictureReady=true;await new Promise(resolve=>setTimeout(resolve,100));
      await h.render(.2);assert.equal(h.engine.status.time,26);assert.equal(h.engine.status.wantsPlay,false);
      h.c.pause(false);await h.render(.2);assert.ok(h.engine.status.time>26);
      console.log('PASS '+engineMode+' play, pause and rate changes during a pending picture survive seek completion');
    }finally{h.engine.destroy();}
  }
  const filteredRaw=[{start:0,end:.5,kind:'none',audio:false,video:false},{start:.5,end:1,kind:'audio',audio:true,video:false},{start:1,end:2,kind:'both',audio:true,video:true},{start:2,end:2.5,kind:'video',audio:false,video:true},{start:2.5,end:4,kind:'none',audio:false,video:false}];
  for(const engineMode of ['memory','streaming']){
    const h=await harness({duration:4,engineMode});let cuts;
    try{
      cuts=h.createCuts(filteredRaw);
      for(const rate of [1,2,5]){
        h.c.pause(true);await h.engine.setRate(rate);
        for(const mode of ['content','audio','picture']){
          h.c.pause(true);cuts.apply(mode);await new Promise(r=>setTimeout(r,130));
          for(const playing of [false,true]){
            h.c.pause(!playing);const result=cuts.seekOriginal(.2);await new Promise(r=>setTimeout(r,130));
            assert.equal(result.target,mode==='picture'?1:.5);assert.equal(cuts.status.mode,mode);
            assert.equal(h.c.playState,playing?'play':'pause',engineMode+' '+rate+'x '+mode+' preserves playback state');
            assert.equal(h.engine.status.rate,rate);assert.ok(Math.abs(h.engine.status.time-result.target)<.01);
          }
          h.c.pause(false);const tail=cuts.seekOriginal(3);await new Promise(r=>setTimeout(r,130));
          assert.equal(tail.ended,true);assert.equal(h.c.playState,'pause');assert.equal(h.engine.status.rate,rate);
        }
      }
      console.log('PASS '+engineMode+' message seek at 1/2/5x, all three filters, playing/paused and excluded tail');
    }finally{cuts?.destroy();h.engine.destroy();}
  }
  const highRate=await harness({duration:3,contextRate:48000});try{await highRate.engine.setRate(2);const wave=new DataView(await(await fetch(highRate.audio.src)).arrayBuffer());assert.equal(wave.getUint32(24,true),48000);assert.equal(wave.getUint32(40,true),3*48000*2);await highRate.render(.5);assert.ok(Math.abs(highRate.engine.status.time-1)<.02);console.log('PASS native 48 kHz WAV size and media clock');}finally{highRate.engine.destroy();}
  for(const mode of ['memory','streaming']){
    const smart=await harness({duration:3,delayFetch:40,engineMode:mode});try{
      const pending=smart.engine.setRate(2);smart.c.pause(true,true);
      assert.equal(smart.engine.status.state,'preparing','native smart pause cannot cancel preparation');
      await pending;assert.equal(smart.engine.status.state,'playing');
      const before=smart.engine.status.time;smart.c.pause(true,true);await smart.render(.2);
      assert.ok(smart.engine.status.time>before,'independent renderer continues through native buffering');
      smart.c.pause(true);await smart.render(.1);const paused=smart.engine.status.time;await smart.render(.2);assert.equal(smart.engine.status.time,paused,'user pause still stops audio after in-flight telemetry');
      console.log('PASS '+mode+' native smart buffering isolation during preparation and playback');
    }finally{smart.engine.destroy();}
  }
  for(const engineMode of ['memory','streaming','opus']){
    const h=await harness({duration:15,engineMode}),handler=h.c.smartPauseHandler;
    try{
      handler.smartPause('nsID_8');
      assert.ok(handler.isSmartPaused,'native audio still needs its own buffer');
      await h.engine.setRate(2.4);
      await new Promise(resolve=>setTimeout(resolve,130));
      assert.ok(!handler.isSmartPaused,'old native audio wait released on handoff');
      for(const rate of [2.4,1,5]){
        await h.engine.setRate(rate);
        const t=h.engine.status.time;
        handler.smartPause('nsID_8');
        assert.equal(handler.isSmartPaused,false);
        await h.render(.18);
        assert.ok(h.engine.status.time>t,'independent playback progresses during a muted audio wait');
        handler.smartPause('nsID_9');handler.smartResume('nsID_8');
        assert.ok(handler.isSmartPaused,'screen must still be held');
        const paused=h.engine.status.time;
        await h.render(.1);assert.equal(h.engine.status.time,paused);
        handler.smartResume('nsID_9');await h.render(.1);
        assert.ok(h.engine.status.time>paused,'screen ready resumes playback');
      }
      h.c.streamMgr.streamHandlers.cameraVoip_2.isVideoInUse=true;
      handler.smartPause('nsID_8');assert.ok(handler.isSmartPaused);
      handler.smartResume('nsID_8');
      handler.smartPause('unknown');assert.ok(handler.isSmartPaused);
      handler.smartResume('unknown');
      console.log('PASS '+engineMode+' selective smart pause at 1x, 2.4x, 5x, retaining real video waits');
    }finally{h.engine.destroy();}
  }
  const multi=await harness({duration:125,tracks:5});try{
    await multi.engine.setRate(2);assert.equal(multi.engine.status.state,'playing');assert.equal(multi.counts.requests,5);assert.equal(multi.counts.created,5);
    const pcm=new Int16Array((await(await fetch(multi.audio.src)).arrayBuffer()).slice(44));
    for(const boundary of [25,50,60,75,100,120]){const start=Math.round((boundary-.1)*22050),end=Math.round((boundary+.1)*22050);assert.ok(pcm.subarray(start,end).some(v=>Math.abs(v)>1000),'nonzero PCM across source/minute block boundary '+boundary);}
    assert.equal(multi.engine.status.stage,'ready');assert.ok(multi.engine.status.preparationMs>0);
    console.log('PASS multiple prefetched sources and PCM continuity across minute blocks');
  }finally{multi.engine.destroy();}
  const failedAhead=await harness({duration:6,tracks:3,failTrack:1});try{await failedAhead.engine.setRate(2);assert.equal(failedAhead.engine.status.state,'error');assert.match(failedAhead.engine.status.error,/HTTP 403/);console.log('PASS prefetch rejection reaches explicit error without unhandled promise');}finally{failedAhead.engine.destroy();}
  const stalled=await harness({stallFetch:true});try{await stalled.engine.setRate(2);assert.equal(stalled.engine.status.state,'error');assert.match(stalled.engine.status.error,/45 ثانیه/);console.log('PASS stalled network stops preparation with a timeout and retry message');}finally{stalled.engine.destroy();}
  const rapid=await harness({duration:3,delayFetch:40});try{const first=rapid.engine.setRate(2),last=rapid.engine.setRate(3);await Promise.all([first,last]);assert.equal(rapid.engine.status.rate,3);assert.equal(rapid.counts.requests,1);assert.equal(rapid.counts.created,1);console.log('PASS rate changes during preparation share one complete decode and keep latest choice');}finally{rapid.engine.destroy();}
  const cancelled=await harness({duration:3,delayFetch:40});try{const pending=cancelled.engine.setRate(2);await cancelled.engine.setRate(1);await pending;assert.equal(cancelled.engine.status.state,'native');assert.equal(cancelled.engine.status.memoryReady,false);assert.equal(cancelled.engine.status.rate,1);console.log('PASS returning to 1x cancels pending preparation without late playback');}finally{cancelled.engine.destroy();}
  const parser=await harness();try{assert.throws(()=>parser.api.parseFlv(new Uint8Array(20)));assert.throws(()=>parser.api.parseFlv(flv(2).slice(0,-1)));const index=[{0:{time:0},1:{streamName:'/audio1',streamId:'a',startTime:1000,streamType:'audio'}},{0:{time:3000},1:'stopStream',2:['a']},{0:{time:0},1:{streamName:'../bad',streamId:'b',startTime:0,streamType:'audio'}}];const streams=parser.api.streamsFromIndex(index,10);assert.equal(streams.length,1);assert.equal(streams[0].end,3);console.log('PASS array-like index, stream stop boundaries, unsafe filename and truncated FLV rejection');}finally{parser.engine.destroy();}
})().catch(e=>{console.error(e);process.exitCode=1;});
