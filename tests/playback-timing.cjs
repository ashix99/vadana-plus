const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate){
  const end=performance.now()+1200;
  while(!predicate()&&performance.now()<end)await wait(15);
  assert.ok(predicate(),'visual wait did not reach the expected state');
}
const active=[{}],video={seeking:false,paused:true,readyState:2,currentSrc:'blob:fixture',getClientRects:()=>active};
const share={id:'connectPod17',getClientRects:()=>active,querySelectorAll:()=>[video]};
const hidden={id:'connectPod18',getClientRects:()=>[],querySelectorAll:()=>[]};
const context={window:{},document:{querySelectorAll:()=>[share,hidden]},setTimeout,clearTimeout,performance};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../extension/playback-timing.js'),'utf8'),context);

(async()=>{
  const visible={isSeeking:true,isPodAttached:()=>true,eventQCursor:0,psc:{eventQ:[],eventQBuffering:true}};
  const hiddenStream={isSeeking:true,isPodAttached:()=>true,eventQCursor:0,psc:{eventQ:[],eventQBuffering:true}};
  const flushes=[],painted=[],resumed=[];let podPauses=0,prepareCount=0,finishAudio;
  const c={
    playState:'pause',currentTime:3,playbackMgr:{indexInfo:[],indexInfoCursor:0},
    podStreamHandlerFactory:{podPlaybackTable:{17:visible,18:hiddenStream}},
    recordingPlayPause(paused){assert.equal(paused,true);podPauses++;},
    flushEventQ(){
      const time=this.currentTime;flushes.push(time);
      const cursor=this.playbackMgr.indexInfoCursor;
      if(this.playbackMgr.indexInfo[cursor]?.[0].time<=time*1000){this.playbackMgr.indexInfoCursor++;return;}
      const queue=visible.psc.eventQ;
      while(queue[visible.eventQCursor]?.time<=time*1000){
        painted.push(queue[visible.eventQCursor].frame);visible.eventQCursor++;
      }
      if(queue[visible.eventQCursor]||!visible.psc.eventQBuffering)visible.isSeeking=false;
    }
  };
  const clock=context.window.VadanaPlaybackTiming.create({
    controller:c,update:t=>{c.currentTime=t;},time:()=>c.currentTime,pauseNative:()=>{},suspend(){},
    resume(){resumed.push(c.currentTime);},change(){},fail(error){throw error;}
  });
  try{
    const seek=t=>{c.currentTime=t;};
    clock.seek(seek,[12],()=>{prepareCount++;return new Promise(resolve=>{finishAudio=resolve;});});
    assert.equal(clock.position,12);
    assert.equal(clock.visualWaiting,true);
    assert.equal(prepareCount,1,'audio begins preparing before the picture arrives');
    assert.deepEqual(flushes,[],'no expensive flush when no picture data is available');
    finishAudio();
    await wait(60);
    assert.deepEqual(resumed,[],'ready audio cannot race ahead of the visible picture');
    c.playbackMgr.indexInfo=[ [{time:11000}], [{time:11000}], [{time:13000}] ];
    visible.psc.eventQ.push({time:11900,frame:'destination'},{time:13000,frame:'future'});
    video.seeking=true;
    await until(()=>painted.length===1);
    assert.deepEqual(painted,['destination']);
    assert.ok(flushes.every(time=>time===12),'native events are flushed at the frozen seek target');
    assert.equal(c.playbackMgr.indexInfoCursor,2,'drain layout events up to the destination');
    assert.equal(clock.visualWaiting,true,'HTML video is still seeking');
    assert.ok(podPauses,'painting delayed events preserves the paused native pods');
    video.seeking=false;
    await until(()=>!clock.held);
    assert.deepEqual(resumed,[12],'the hidden video and later events do not block release');

    visible.psc.eventQ=[];visible.eventQCursor=0;visible.isSeeking=true;
    clock.seek(seek,[18],()=>{});
    clock.seek(seek,[8],()=>{});
    visible.psc.eventQ.push({time:8000,frame:'new target'},{time:18000,frame:'stale target'});
    await until(()=>!clock.held);
    assert.deepEqual(resumed,[12,8]);
    assert.deepEqual(painted,['destination','new target']);
    console.log('PASS late visual events at the frozen destination, concurrent audio preparation, paused pods, HTML video readiness and latest seek wins');
  }finally{clock.destroy();}
  let ready=false,suspends=0,starts=0;
  const coupled=context.window.VadanaPlaybackTiming.create({
    controller:c,update:t=>{c.currentTime=t;},time:()=>c.currentTime,pauseNative(){},
    suspend(){suspends++;},resume(){starts++;},change(){},fail(error){throw error;},
    screenVideo:{ready:()=>ready}
  });
  try{
    c.currentTime=12;coupled.syncPicture(true);
    assert.equal(coupled.position,12);assert.equal(coupled.visualWaiting,true);
    coupled.syncPicture(true);assert.equal(suspends,1);assert.equal(starts,0);
    ready=true;coupled.syncPicture(true);
    assert.equal(coupled.position,undefined);assert.equal(c.currentTime,12);assert.equal(starts,1);
    console.log('PASS audio clock stops during independent picture buffering and resumes at the same time');
  }finally{coupled.destroy();}
  Object.assign(video,{currentTime:7,duration:2000,playbackRate:1,readyState:4,paused:false,
    pause(){this.paused=true;},async play(){this.paused=false;}});
  let audioTime=205,rate=2;
  const movies=context.window.VadanaPlaybackTiming.create({
    controller:c,update:t=>{c.currentTime=t;},time:()=>audioTime,getRate:()=>rate,
    suspend(){},resume(){},change(){},fail(error){throw error;}
  });
  try{
    movies.startMovies();
    assert.equal(video.playbackRate,2);
    for(let i=0;i<3000;i++){
      if(i===500)rate=3;
      if(i===1000)rate=5;
      if(i===2200)rate=.5;
      if(i===2600)rate=1;
      if(i%237===0)video.playbackRate=1;
      video.currentTime+=.05*video.playbackRate*.993;
      audioTime+=.05*rate;
      movies.syncPicture(true,true);
      assert.equal(video.playbackRate,rate);
      assert.ok(Math.abs(audioTime-198-video.currentTime)<.23,'no cumulative drift in the middle of a clip');
    }
    video.readyState=1;movies.syncPicture(true,true);
    assert.equal(movies.position,audioTime);
    video.readyState=4;movies.syncPicture(true,true);
    assert.equal(movies.held,false);
    video.seeking=true;movies.syncPicture(true,true);
    assert.equal(movies.held,true,'a delayed native clip seek holds the recording clock');
    video.seeking=false;movies.syncPicture(true,true);
    assert.equal(movies.held,false);
    video.paused=true;const stopped=video.currentTime;
    audioTime+=12;movies.syncPicture(true,true);
    assert.equal(video.currentTime,stopped);assert.equal(video.paused,true);
    video.paused=false;rate=4;movies.syncPicture(true,true);
    assert.equal(video.currentTime,stopped,'a presenter pause resets the clip origin');
    movies.syncPicture(true,false);assert.equal(video.paused,true);
    movies.syncPicture(true,true);assert.equal(video.paused,false);
    assert.equal(video.playbackRate,4);
    console.log('PASS 150s continuous shared video with offset, drift, rate resets, buffering and presenter pauses');
  }finally{movies.destroy();}
  assert.equal(video.playbackRate,1);
})().catch(error=>{console.error(error);process.exitCode=1;});
