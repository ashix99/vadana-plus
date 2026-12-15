/* Keep the recording clock on the seek destination until its media can play. */
(() => {
  'use strict';
  function numberText(value){
    return String(value).trim().replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776))
      .replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[٫,]/g,'.');
  }
  const rates=Object.freeze({
    min:0.1,max:5,
    parse(value){
      const text=numberText(value).replace(/[x×]$/i,'').trim();
      if(!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text))return null;
      const n=Number(text);
      return this.valid(n)?Math.round(n*10)/10:null;
    },
    valid(value){return Number.isFinite(value)&&value>=this.min&&value<=this.max&&Math.abs(value*10-Math.round(value*10))<1e-7;}
  });
  const shares='[id^=connectPod]:is([data-vp-pod=share],:has([class*=shareContent]))';
  // A movie shared in a pod has its own time origin. The presenter can start
  // it partway through the lesson, pause it or seek within that file.
  function sharedMovies(){
    const active=new Map();
    function restore(video,entry,resume){
      if(video.playbackRate===entry.applied)video.playbackRate=entry.original;
      if(resume&&entry.suspended&&video.paused&&!video.ended)video.play().catch(()=>{});
      active.delete(video);
    }
    function sync(at,rate,playing){
      const visible=new Set();
      let waiting=false;
      for(const pod of document.querySelectorAll?.(shares)||[]){
        if(!pod.getClientRects().length)continue;
        for(const video of pod.querySelectorAll('video')){
          if(!video.getClientRects().length||video.error||video.srcObject||!video.currentSrc||
            !Number.isFinite(video.currentTime)||!Number.isFinite(video.duration)||video.ended)continue;
          visible.add(video);
          let entry=active.get(video);
          if(!entry||entry.src!==video.currentSrc){
            entry={original:entry?.original??video.playbackRate,src:video.currentSrc};
            active.set(video,entry);
          }
          if(video.playbackRate!==rate)video.playbackRate=rate;
          entry.applied=rate;
          if(video.seeking){
            if(!entry.correcting)entry.offset=undefined;
            waiting ||= playing&&!video.paused;
            continue;
          }
          entry.correcting=false;
          if(video.paused&&!entry.suspended){
            // Respect the presenter's pause. Re-anchor when this clip plays.
            if(playing)entry.offset=undefined;
            continue;
          }
          if(!playing){
            if(!video.paused){entry.suspended=true;video.pause();}
            continue;
          }
          if(entry.suspended){
            entry.suspended=false;
            if(video.paused)video.play().catch(()=>{});
          }
          entry.offset??=video.currentTime-at;
          if(video.readyState<3&&video.currentTime<video.duration-.1){waiting=true;continue;}
          const target=Math.min(video.duration,Math.max(0,at+entry.offset));
          // Use rate for normal playback. Correct a stalled decoder locally,
          // without restarting the recording, chat or the audio renderer.
          if(Math.abs(target-video.currentTime)>Math.max(.16,rate*.045)){
            video.currentTime=target;
            entry.correcting=true;
          }
        }
      }
      for(const [video,entry]of active)if(!visible.has(video))restore(video,entry,playing);
      return waiting;
    }
    return {sync,reset(){
      for(const entry of active.values()){
        entry.offset=undefined;entry.correcting=false;entry.suspended=false;
      }
    },
      destroy(resume){for(const [video,entry]of active)restore(video,entry,resume);}};
  }
  function visualState(c,target){
    const table=c.podStreamHandlerFactory?.podPlaybackTable;
    const index=c.playbackMgr?.indexInfo?.[c.playbackMgr.indexInfoCursor];
    const indexTime=typeof index?.[0]==='string'?index[1]:index?.[0]?.time;
    const mainBehind=Number.isFinite(indexTime)&&indexTime<=target*1000;
    let flush=mainBehind,pending=mainBehind;
    for(const pod of document.querySelectorAll?.(shares)||[]){
      if(!pod.getClientRects().length)continue;
      const handler=table?.[pod.id.slice('connectPod'.length)];
      const stream=handler?.psc,queue=stream?.eventQ;
      if(handler?.isPodAttached?.()&&Array.isArray(queue)){
        const time=queue[handler.eventQCursor]?.time;
        const hasEvent=Number.isFinite(time)&&time<=target*1000;
        // The native handler emits seek-stop after it reaches a later event
        // or the end of a complete queue, even if no picture changed.
        const closesSeek=handler.isSeeking&&(Number.isFinite(time)||stream.eventQBuffering===false);
        flush ||= hasEvent||closesSeek;
        pending ||= hasEvent||handler.isSeeking&&(stream.eventQBuffering===true||closesSeek);
      }
      for(const video of pod.querySelectorAll('video')){
        if(video.getClientRects().length&&!video.error&&(video.currentSrc||video.getAttribute('src'))){
          pending ||= video.seeking||(!video.paused&&video.readyState<2);
        }
      }
    }
    return {flush,pending};
  }
  // The Adobe worker may still report starvation for its muted VoIP track.
  // Filter at the stream token, before Adobe combines audio and visual waits.
  function audioWaits(c,source,repair){
    const handler=c.smartPauseHandler;
    const start=handler?.smartPause,stop=handler?.smartResume;
    if(typeof start!=='function'||typeof stop!=='function')return;
    let pending,series;
    function audioOnly(id){
      if(typeof id!=='string'||!id)return false;
      try{
        return Object.values(c.streamMgr?.streamHandlers||{}).some(s=>
          s?.streamType==='cameraVoip'&&s.mediaType==='audio'&&!s.isVideoInUse&&
          s.myStreamInfo?.netStream?.internalId?.()===id);
      }catch{return false;}
    }
    function pause(id){
      if(audioOnly(id)){
        if(source()==='local')return;
        if(!pending)pending={id,since:performance.now(),native:source()==='native'&&c.playState==='play'};
      }
      return Reflect.apply(start,this,arguments);
    }
    function resume(id){
      const entry=pending?.id===id?pending:null;
      if(entry)pending=undefined;
      const result=Reflect.apply(stop,this,arguments);
      if(entry?.native&&source()==='native'&&c.playState==='play'&&!handler.isSmartPaused&&audioOnly(id)){
        const now=performance.now(),at=c.currentTime;
        if(!series||series.id!==id||now-series.since>25000||at<series.at||at-series.at>8)
          series={id,since:entry.since,at,count:0,waiting:0};
        series.count++;
        series.waiting+=now-entry.since;
      }
      return result;
    }
    handler.smartPause=pause;
    handler.smartResume=resume;
    function clear(){pending=series=undefined;}
    return {
      clear,
      tick(){
        if(source()==='local'){
          series=undefined;
          // Complete a token accepted before the independent renderer took over.
          if(pending&&audioOnly(pending.id))handler.smartResume(pending.id);
          return;
        }
        if(!series||pending||source()!=='native'||series.count<2||series.waiting<3500)return;
        const now=performance.now(),at=c.currentTime;
        const burst=series;series=undefined;
        // A same-position backward seek rebuilds stale native streams. Do it
        // only after resume, once per minute at most, never across a user seek.
        if(now-repair.last<60000||now-burst.since>25000||!Number.isFinite(at)||at<burst.at||at-burst.at>8||
           c.playState!=='play'||handler.isSmartPaused||c.isSeeking||c.isSeekingWait||!audioOnly(burst.id)||
           !window.VadanaContentCuts?.toNativeBackwardTime||typeof c.backwardByTime!=='function')return;
        const position=window.VadanaContentCuts.toNativeBackwardTime(c,at);
        if(!Number.isFinite(position)||position<0)return;
        repair.last=now;
        c.backwardByTime(position);
      },
      destroy(){
        if(handler.smartPause===pause)handler.smartPause=start;
        if(handler.smartResume===resume)handler.smartResume=stop;
      }
    };
  }
  function create({controller:c,update,time,pauseNative,suspend,resume,change,fail,screenVideo,getRate=()=>1,audioSource}){
    const repair={last:-Infinity};
    let audioGuard,watched;
    function bindAudioWaits(){
      if(!audioSource||watched===c.smartPauseHandler)return;
      audioGuard?.destroy();
      watched=c.smartPauseHandler;
      audioGuard=audioWaits(c,audioSource,repair);
    }
    bindAudioWaits();
    const waits=new Set(),originals=new Map(),movies=sharedMovies();
    let target,bufferPosition,picturePosition,timer,revision=0,insideSeek=false,visualWaiting=false;
    const position=()=>insideSeek?undefined:target??bufferPosition??picturePosition;
    function release(){
      if(insideSeek||target!==undefined||waits.size||picturePosition!==undefined)return;
      if(bufferPosition!==undefined)update(bufferPosition);
      bufferPosition=undefined;
      resume();
      change();
    }
    function syncPicture(hold,playing=c.playState==='play'){
      if(insideSeek||target!==undefined)return;
      bindAudioWaits();
      if((!waits.size&&picturePosition===undefined)||(hold&&waits.has('smart')))audioGuard?.tick();
      if(insideSeek||target!==undefined)return;
      const at=picturePosition??bufferPosition??time();
      const rate=getRate();
      const ready=screenVideo?.ready(at,{wait:hold,rate,continuous:hold&&playing&&!waits.size});
      const movieWaiting=hold&&movies.sync(at,rate,playing&&!waits.size&&ready!==false);
      if(!hold)movies.destroy(c.playState==='play');
      if(hold&&(ready===false||movieWaiting)&&picturePosition===undefined){
        picturePosition=at;suspend();update(at);change();
      }else if((!hold||ready!==false&&!movieWaiting)&&picturePosition!==undefined){
        update(picturePosition);picturePosition=undefined;release();
      }
    }
    for(const [kind,pause,unpause]of [['smart','smartPause','smartResume'],['convert','convertPause','convertResume']]){
      if(typeof c[pause]!=='function'||typeof c[unpause]!=='function')continue;
      const start=c[pause],stop=c[unpause];
      originals.set(pause,start);originals.set(unpause,stop);
      c[pause]=function(){
        if(!waits.size){bufferPosition=target??time();suspend();}
        waits.add(kind);
        const result=Reflect.apply(start,this,arguments);
        if(position()!==undefined)update(position());
        change();
        return result;
      };
      c[unpause]=function(){
        if(position()!==undefined)update(position());
        const result=Reflect.apply(stop,this,arguments);
        waits.delete(kind);release();
        return result;
      };
    }
    function seek(fn,args,prepare){
      audioGuard?.clear();
      clearTimeout(timer);
      movies.reset();
      const current=++revision;
      const started=performance.now();
      const previous=position();
      const requested=window.VadanaContentCuts?.requestedTime?.(c);
      picturePosition=undefined;
      const paused=c.playState!=='play';
      insideSeek=true;
      let result;
      try{result=Reflect.apply(fn,c,args);}
      catch(error){target=undefined;visualWaiting=false;throw error;}
      finally{insideSeek=false;}
      // Backward seeks clear the site's old smart-buffer tokens.
      if(c.smartPauseHandler?.isSmartPaused===false)waits.delete('smart');
      target=requested??(Number.isFinite(c.currentTime)?c.currentTime:previous);
      bufferPosition=waits.size?target:undefined;
      visualWaiting=false;
      // The legacy backward routine restarts streams even from a paused UI.
      if(paused){pauseNative();update(target);}
      change();
      let prepared=false,preparing=false;
      function stop(error){
        if(current!==revision)return;
        clearTimeout(timer);
        visualWaiting=false;
        fail(error);
        target=undefined;
      }
      function finish(){
        if(current!==revision)return;
        if(c.isSeeking||c.isSeekingWait){
          if(performance.now()-started>30000){
            stop(Error('جابه‌جایی زمان کامل نشد؛ دوباره پخش را امتحان کنید'));return;
          }
          timer=setTimeout(finish,25);
          return;
        }
        let visuals=visualState(c,target);
        if(visuals.flush&&typeof c.flushEventQ==='function'){
          if(c.currentTime!==target)update(target);
          try{c.flushEventQ();}catch(error){stop(error);return;}
          if(current!==revision)return;
          visuals=visualState(c,target);
          if(!visuals.flush&&c.playState!=='play')c.recordingPlayPause?.(true);
        }
        visuals.pending ||= screenVideo?.ready(target,{wait:true,rate:getRate()})===false;
        if(visualWaiting!==visuals.pending){visualWaiting=visuals.pending;change();}
        if(!preparing){
          preparing=true;
          Promise.resolve(prepare(target)).then(()=>{
            if(current!==revision)return;
            prepared=true;clearTimeout(timer);finish();
          },stop);
        }
        if(prepared&&!visuals.pending){
          update(target);target=undefined;
          if(waits.size)change();else release();
        }else if(visuals.pending){
          // Keep dispatching picture events at the exact position even if
          // pausing the recording stopped Adobe's normal pacing interval.
          timer=setTimeout(finish,performance.now()-started<3000?40:140);
        }
      }
      finish();
      return result;
    }
    return {
      seek,get position(){return position();},get held(){return position()!==undefined;},
      // Apply the media rate in the very same task as the audio start.
      // Waiting for the first watchdog sample biases the clip's time origin.
      startMovies(){if(position()===undefined&&!insideSeek)movies.sync(time(),getRate(),true);},
      get seeking(){return target!==undefined;},
      get visualWaiting(){return visualWaiting||picturePosition!==undefined;},syncPicture,
      setPlaying(playing){
        if(!playing)audioGuard?.clear();
        const state=playing?'play':'pause';
        if(waits.has('smart'))c.playStateBeforeSmartPause=state;
        if(waits.has('convert'))c.playStateBeforeConvertPause=state;
      },
      destroy(){revision++;audioGuard?.destroy();clearTimeout(timer);movies.destroy(c.playState==='play');for(const [method,original]of originals)c[method]=original;}
    };
  }
  window.VadanaPlaybackTiming={rates,numberText,create};
})();
