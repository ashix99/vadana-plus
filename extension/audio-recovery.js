/* Preserve an independent audio clock across the site's genuine reconnect.
   Network recovery still runs; only the automatic five-second rewind is replaced. */
(() => {
  'use strict';
  function create({controller:c,active,time,isPlaying=()=>c.playState==='play',update,suspend,recover}){
    const pause=c.reconnectPause,resume=c.reconnectResume;let checkpoint,playing;
    if(typeof pause!=='function'||typeof resume!=='function')return {destroy(){}};
    c.reconnectPause=function(){
      if(active()&&checkpoint===undefined) {checkpoint=time();playing=isPlaying();suspend();}
      const result=Reflect.apply(pause,this,arguments);
      if(checkpoint!==undefined){
        c.playStateBeforeReconnect=playing?'play':'pause';
        update(checkpoint);
      }
      return result;
    };
    c.reconnectResume=function(){
      const position=checkpoint;
      checkpoint=undefined;
      const result=Reflect.apply(resume,this,arguments);
      if(position!==undefined){
        // onPlaybackReady calls backwardByTime immediately after this method.
        c.timeAtConnectionFailure=window.VadanaContentCuts.toNativeBackwardTime(c,position);
        update(position);
        if(active())recover(playing);
      }
      return result;
    };
    return {
      get checkpoint(){return checkpoint;},
      setPlaying(value){
        if(checkpoint===undefined)return false;
        playing=value;
        c.playStateBeforeReconnect=value?'play':'pause';
        if(c.setPlayState)c.setPlayState(c.playStateBeforeReconnect);
        else c.playState=c.playStateBeforeReconnect;
        return true;
      },
      destroy(){c.reconnectPause=pause;c.reconnectResume=resume;}
    };
  }
  window.VadanaAudioRecovery={create};
})();
