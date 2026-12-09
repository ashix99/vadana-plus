/* Keep the recording clock on the seek destination until its media can play. */
(() => {
  'use strict';
  const rates=Object.freeze({
    min:0.1,max:5,
    valid(value){return Number.isFinite(value)&&value>=this.min&&value<=this.max&&Math.abs(value*10-Math.round(value*10))<1e-7;}
  });
  const shares='[id^=connectPod]:is([data-vp-pod=share],:has([class*=shareContent]))';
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
  function create({controller:c,update,time,pauseNative,suspend,resume,change,fail,screenVideo,getRate=()=>1}){
    const waits=new Set(),originals=new Map();
    let target,bufferPosition,picturePosition,timer,revision=0,insideSeek=false,visualWaiting=false;
    const position=()=>insideSeek?undefined:target??bufferPosition??picturePosition;
    function release(){
      if(insideSeek||target!==undefined||waits.size||picturePosition!==undefined)return;
      if(bufferPosition!==undefined)update(bufferPosition);
      bufferPosition=undefined;
      resume();
      change();
    }
    function syncPicture(hold){
      if(!screenVideo||insideSeek||target!==undefined)return;
      const at=picturePosition??bufferPosition??time();
      const ready=screenVideo.ready(at,{wait:hold,rate:getRate()});
      if(hold&&ready===false&&picturePosition===undefined){
        picturePosition=at;suspend();update(at);change();
      }else if((!hold||ready!==false)&&picturePosition!==undefined){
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
      clearTimeout(timer);
      const current=++revision;
      const started=performance.now();
      const previous=position();
      picturePosition=undefined;
      const paused=c.playState!=='play';
      insideSeek=true;
      let result;
      try{result=Reflect.apply(fn,c,args);}
      catch(error){target=undefined;visualWaiting=false;throw error;}
      finally{insideSeek=false;}
      // Backward seeks clear the site's old smart-buffer tokens.
      if(c.smartPauseHandler?.isSmartPaused===false)waits.delete('smart');
      target=Number.isFinite(c.currentTime)?c.currentTime:previous;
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
      get seeking(){return target!==undefined;},
      get visualWaiting(){return visualWaiting||picturePosition!==undefined;},syncPicture,
      setPlaying(playing){
        const state=playing?'play':'pause';
        if(waits.has('smart'))c.playStateBeforeSmartPause=state;
        if(waits.has('convert'))c.playStateBeforeConvertPause=state;
      },
      destroy(){revision++;clearTimeout(timer);for(const [method,original]of originals)c[method]=original;}
    };
  }
  window.VadanaPlaybackTiming={rates,create};
})();
