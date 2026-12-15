/* Independent, bounded recording audio. Uses the site's authorized FLV files
   and its own codec worker; no session values, audio or chat are persisted. */
(() => {
  'use strict';
  const timing=window.VadanaPlaybackTiming;
  const abortError = () => new DOMException('Cancelled', 'AbortError');
  function streamsFromIndex(index, duration) {
    const streams = new Map(), seen = new WeakSet(), stops = [];
    function walk(value) {
      if (!value || typeof value !== 'object' || seen.has(value)) return;
      seen.add(value);
      if (typeof value.streamName === 'string' && Number.isFinite(value.startTime) &&
          /cameraVoip|voip|telephony|audio/i.test(value.streamType || value.streamName)) {
        const name = value.streamName.replace(/^\/+/, '');
        if (/^[a-z\d_.-]+$/i.test(name) && !name.includes('..')) streams.set(name, {
          name, id: value.streamId, start: value.startTime / 1000, end: duration
        });
      }
      for (const child of Object.values(value)) walk(child);
    }
    walk(index);
    for (const event of Array.from(index || [])) {
      if (event?.[1] === 'stopStream' && Number.isFinite(event[0]?.time)) {
        const ids = event[2];
        const values=ids && Number.isFinite(ids.length) ? Array.from(ids) : Object.values(ids || {});
        for (const id of values) stops.push({id, time: event[0].time / 1000});
      }
    }
    const list = [...streams.values()].sort((a,b) => a.start-b.start);
    for (const s of list) {
      const next = list.find(t => t.id === s.id && t.start > s.start);
      const stop = stops.find(t => t.id === s.id && t.time > s.start);
      s.end = Math.min(duration, next?.start ?? duration, stop?.time ?? duration);
    }
    return list;
  }
  function parseFlv(bytes) {
    if (bytes.length < 13 || bytes[0] !== 70 || bytes[1] !== 76 || bytes[2] !== 86) throw Error('فایل صوتی معتبر دریافت نشد');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tags = [];
    let p = view.getUint32(5) + 4;
    while (p + 11 <= bytes.length) {
      const size = (bytes[p+1] << 16) | (bytes[p+2] << 8) | bytes[p+3];
      if (p + 11 + size + 4 > bytes.length) throw Error('فایل صوتی ناقص است');
      const time = (bytes[p+7] * 0x1000000 + (bytes[p+4] << 16) + (bytes[p+5] << 8) + bytes[p+6]) / 1000;
      if (bytes[p] === 8 && size > 1) {
        const header = bytes[p+11], codec = header >> 4;
        if (![2,4,5,6].includes(codec)) throw Error('قالب صوت این ضبط با رمزگشای موجود سازگار نیست');
        tags.push({time, offset:p+11, size, header});
      }
      p += 11 + size + 4;
    }
    return {bytes, tags};
  }
  // Runs in the AudioWorklet global. The clock advances only for samples that
  // were actually rendered, including intentional silence in the recording.
  function rendererBoot(processorName) {
    class RecordingRenderer extends AudioWorkletProcessor {
      constructor() {
        super(); this.reset(0); this.reportAt = 0;
        this.port.onmessage = ({data:m}) => {
          if (m.type === 'reset') {this.reset(m.epoch);this.total=m.total;}
          else if (m.epoch === this.epoch) {
            if (m.type === 'chunk') { this.queue.push(m.audio); this.queued += m.audio.length; }
            if (m.type === 'play') this.playing = m.value;
          }
        };
      }
      reset(epoch) { this.epoch=epoch; this.queue=[]; this.head=0; this.queued=0; this.consumed=0; this.total=Infinity; this.playing=false; this.missing=0; this.starved=false; this.energy=0; this.peak=0; }
      process(_inputs, outputs) {
        const out=outputs[0][0]; out.fill(0);
        if (this.playing) {
          let written=0;
          while (written<out.length && this.queue.length) {
            const a=this.queue[0], n=Math.min(out.length-written,a.length-this.head);
            out.set(a.subarray(this.head,this.head+n),written); written+=n; this.head+=n; this.queued-=n;
            if (this.head===a.length) { this.queue.shift(); this.head=0; }
          }
          this.consumed+=written;
          for(let i=0;i<written;i++){this.energy+=out[i]*out[i];this.peak=Math.max(this.peak,Math.abs(out[i]));}
          if (written<out.length) {
            if(this.consumed<this.total){this.missing+=out.length-written;this.starved=true;}
            this.playing=false;
          }
        }
        this.reportAt+=out.length;
        if (this.reportAt>=1024 || this.starved) {
          this.reportAt=0;
          this.port.postMessage({epoch:this.epoch,consumed:this.consumed,queued:this.queued,missing:this.missing,starved:this.starved,rms:Math.sqrt(this.energy/Math.max(1,this.consumed)),peak:this.peak});
          this.starved=false;
        }
        return true;
      }
    }
    registerProcessor(processorName,RecordingRenderer);
  }
  function create({controller:c, player:p, requireModule:req, onChange, onPlaybackState,screenVideo}) {
    const context=p.audioContext, sr=context.sampleRate;
    const original={update:c.updateTimeDisplay,pause:c.pause,forward:c.forwardByTime,backward:c.backwardByTime,initializeAudio:p.initializeAudioPlayer};
    const streamMgr=c.connectAudioMgr?.voipPlayback?.streamMgr;
    const originalSync=streamMgr?.isSyncPauseEnabled;
    let node, nodePromise, connected=false, dead=false, epoch=0, generation=0;
    let rate=1, wantedRate=1, state='native', error='', intendedPlaying=false;
    let anchor=0, consumed=0, sent=0, stretch, source, next, nextPromise, sourceOffset=0, tailPadding=0;
    let abort,pumpBusy=false,lastWindow;
    const files=new Map(), loading=new Map(), decoders=new Set();
    const stats={decodedFrames:0,renderedFrames:0,underrunFrames:0,bufferWaits:0,downloadedBytes:0,peakFileBytes:0,peakPcmBytes:0,errors:0,rms:0,peak:0};
    const controlsAudio=()=>state!=='native'&&state!=='error';
    const wantsPlay=()=>controlsAudio()?intendedPlaying:c.playState==='play';
    function currentTime() {
      if(recovery?.checkpoint!==undefined)return recovery.checkpoint;
      if(clock.position!==undefined)return clock.position;
      if(state==='preparing')return c.currentTime;
      return connected ? Math.min(c.getRecordingStopTime(),anchor+consumed*rate/sr) : c.currentTime;
    }
    function notify() { onPlaybackState?.(wantsPlay()); onChange?.(); }
    const clock=timing.create({controller:c,time:currentTime,update:t=>original.update.call(c,t),pauseNative:()=>original.pause.call(c,true),change:notify,fail,screenVideo,getRate:()=>wantedRate,
      audioSource:()=>connected&&['ready','playing','paused','buffering'].includes(state)?'local':state==='native'?'native':'switching',
      suspend(){stopRenderer();if(state==='playing')state='buffering';},
      resume(){pump().catch(fail);}});
    const recovery=window.VadanaAudioRecovery?.create({controller:c,active:()=>connected,time:currentTime,isPlaying:()=>intendedPlaying,update:t=>original.update.call(c,t),
      suspend(){stopRenderer();state='reconnecting';notify();},recover(playing){intendedPlaying=playing;state='ready';notify();}});
    // The legacy VOD initializer starts the same oscillator on every call.
    // A later native user-interaction callback may invoke it after initialization
    // (for example after preparing fast playback). Starting it twice throws and
    // prevents the original Play button from ever reaching controller.pause(false).
    if(typeof original.initializeAudio==='function')p.initializeAudioPlayer=function(){
      if(p.isAudioPlayerInitialized===true){
        if(context.state==='suspended')context.resume().catch(fail);
        return;
      }
      return Reflect.apply(original.initializeAudio,this,arguments);
    };
    function assertLive(g) { if(dead || g!==generation || abort?.signal.aborted) throw abortError(); }
    function recordingRoot() {
      const u=new URL(window.parent.location.href);
      if (u.origin!==location.origin || !/^\/[a-z\d_-]+\/$/i.test(u.pathname)) throw Error('نشانی اصلی ضبط پیدا نشد');
      u.search=''; u.hash=''; return u;
    }
    function findDecoder() {
      for (const m of Object.values(req.c || {})) {
        const C=m.exports?.default || m.exports;
        try { if (C?.EVENTS?.AUDIO_DECODER_READY==='audioDecoderReady' && C.EVENTS.DECODED_AUDIO==='decodedAudio' && typeof C.getNewInstance==='function') return C; } catch { /* unrelated getter */ }
      }
      throw Error('رمزگشای صوت ضبط پیدا نشد');
    }
    async function codec(g) {
      const C=findDecoder(), instance=C.getNewInstance('vadana-fast-'+g+'-'+Math.random().toString(36).slice(2),'ondemand');
      const worker=instance.decoder;
      let pending, readyResolve, readyReject, closed=false;
      const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
      const readyTimeout=setTimeout(()=>readyReject(Error('رمزگشای صوت آماده نشد')),15000);
      worker.onmessage=({data:m})=>{
        if(m.method==='decoderinitialised') { clearTimeout(readyTimeout); m.status===1 ? readyResolve() : readyReject(Error('آماده‌سازی رمزگشا ناموفق بود')); }
        else if(m.method==='decode' && pending) { const job=pending;pending=undefined;clearTimeout(job.timer);job.resolve(m.audioPkt); }
        else if(m.method==='error') {
          const failure=Error('رمزگشایی صوت ناموفق بود'); readyReject(failure);
          if(pending){clearTimeout(pending.timer);pending.reject(failure);pending=undefined;}
        }
      };
      worker.onerror=()=>{const e=Error('خطا در پردازش صوت');readyReject(e);if(pending){clearTimeout(pending.timer);pending.reject(e);pending=undefined;}};
      const adapter={
        close(){if(closed)return;closed=true;clearTimeout(readyTimeout);readyReject(abortError());if(pending){clearTimeout(pending.timer);pending.reject(abortError());pending=undefined;}instance.terminate();decoders.delete(adapter);},
        decode(audioData,timeStamp){assertLive(g);return new Promise((resolve,reject)=>{pending={resolve,reject,timer:setTimeout(()=>{pending=undefined;reject(Error('پردازش صوت بیش از حد طول کشید'));},10000)};worker.postMessage({method:'decode',sampleRate:sr,audioData,streamId:'vadana-fast',timeStamp},[audioData]);});}
      };
      decoders.add(adapter);
      try{await ready;assertLive(g);return adapter;}catch(e){adapter.close();throw e;}
    }
    async function loadFile(stream,g) {
      if(files.has(stream.name)) {const f=files.get(stream.name);f.used=performance.now();return f;}
      const existing=loading.get(stream.name);
      if(existing?.generation===g)return existing.promise;
      const job={generation:g};job.promise=fetchFile(stream,g).finally(()=>{if(loading.get(stream.name)===job)loading.delete(stream.name);});
      loading.set(stream.name,job);return job.promise;
    }
    async function fetchFile(stream,g) {
      const url=new URL('output/'+encodeURIComponent(stream.name)+'.flv',recordingRoot());
      const response=await fetch(url,{credentials:'same-origin',signal:abort.signal});
      if(!response.ok)throw Error('دریافت صوت مجاز ضبط ناموفق بود (HTTP '+response.status+')');
      const reader=response.body.getReader(),chunks=[];let size=0;
      while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>64*1024*1024){await reader.cancel();throw Error('این قطعهٔ صوت برای بافر محدود بیش از حد بزرگ است');}chunks.push(value);assertLive(g);}
      const bytes=new Uint8Array(size);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length;}
      assertLive(g);const file={...parseFlv(bytes),used:performance.now()};files.set(stream.name,file);stats.downloadedBytes+=size;
      let total=[...files.values()].reduce((n,f)=>n+f.bytes.length,0);stats.peakFileBytes=Math.max(stats.peakFileBytes,total);
      for(const [name,f]of [...files].sort((a,b)=>a[1].used-b[1].used)){if(total<=24*1024*1024)break;if(name!==stream.name){files.delete(name);total-=f.bytes.length;}}
      return file;
    }
    function primeFile(start,g) {
      // Request the next compressed track well before its first PCM window.
      // This is one file ahead, not an unbounded download of the whole lesson.
      const upcoming=streamsFromIndex(c.playbackMgr.indexInfo,c.getRecordingStopTime()).find(s=>s.start>start&&s.start<start+180&&!files.has(s.name));
      if(upcoming)loadFile(upcoming,g).catch(()=>{}); // Surface errors only if this source is actually needed.
    }
    async function buildWindow(start,g,seconds=Math.max(18,wantedRate*10)) {
      assertLive(g);
      const end=Math.min(c.getRecordingStopTime(),start+seconds);
      const data=new Float32Array(Math.max(0,Math.ceil((end-start)*sr)));
      const tracks=streamsFromIndex(c.playbackMgr.indexInfo,c.getRecordingStopTime()).filter(s=>s.start<end&&s.end>start);
      primeFile(start,g);
      const negative=tracks.length>1?new Float32Array(data.length):null;
      const retained=new Set([source,lastWindow]);
      stats.peakPcmBytes=Math.max(stats.peakPcmBytes,data.byteLength*(negative?2:1)+[...retained].reduce((n,w)=>n+(w?.data.byteLength||0),0));
      for(const stream of tracks) {
        const file=await loadFile(stream,g);assertLive(g);
        const a=Math.max(0,start-stream.start-.75), b=Math.min(end,stream.end)-stream.start;
        const tags=file.tags.filter(t=>t.time>=a&&t.time<b);
        if(!tags.length)continue;
        const decoder=await codec(g);let previousEnd;
        try {
          for(let i=0;i<tags.length;){
            assertLive(g);const first=tags[i];let j=i+1,bytes=first.size;
            while(j<tags.length && tags[j].header===first.header && tags[j].time-first.time<.4 && tags[j].time-tags[j-1].time<.1){bytes+=tags[j].size-1;j++;}
            const input=new Uint8Array(bytes);input[0]=first.header;let at=1;
            for(let k=i;k<j;k++){const t=tags[k],payload=file.bytes.subarray(t.offset+1,t.offset+t.size);input.set(payload,at);at+=payload.length;}
            const decoded=await decoder.decode(input.buffer,first.time*1000);assertLive(g);stats.decodedFrames+=decoded.length;
            let pts=stream.start+first.time;
            if(previousEnd!==undefined && Math.abs(pts-previousEnd)<.015)pts=previousEnd;
            previousEnd=pts+decoded.length/sr;
            const dest=Math.round((pts-start)*sr), limit=Math.min(decoded.length,data.length-dest,Math.ceil((stream.end-pts)*sr));
            for(let k=Math.max(0,-dest);k<limit;k++){
              const value=decoded[k]>=0?decoded[k]/32767:decoded[k]/32768, pos=dest+k;
              if(negative){if(value>=0)data[pos]=Math.max(data[pos],value);else negative[pos]=Math.min(negative[pos],value);}
              else data[pos]=value;
            }
            i=j;
          }
        }finally{decoder.close();}
      }
      if(negative)for(let i=0;i<data.length;i++)data[i]+=negative[i];
      return {start,end,data};
    }
    async function ensureNode() {
      if(node)return node;
      nodePromise ||= (async()=>{
        if(!context.audioWorklet || typeof AudioWorkletNode!=='function')throw Error('مرورگر برای پخش پیوسته به AudioWorklet نیاز دارد');
        const processorName='vadana-recording-renderer-'+Math.random().toString(36).slice(2);
        const blob=URL.createObjectURL(new Blob(['('+rendererBoot.toString()+')('+JSON.stringify(processorName)+')'],{type:'text/javascript'}));
        try{await context.audioWorklet.addModule(blob);}finally{URL.revokeObjectURL(blob);}
        if(dead)throw abortError();
        node=new AudioWorkletNode(context,processorName,{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[1]});
        node.port.onmessage=({data:m})=>{
          if(dead||m.epoch!==epoch)return;
          consumed=m.consumed;stats.renderedFrames=m.consumed;stats.underrunFrames=m.missing;
          stats.rms=m.rms;stats.peak=m.peak;
          if(m.starved && state==='playing'){state='buffering';stats.bufferWaits++;notify();}
          pump().catch(fail);
        };
        return node;
      })();
      return nodePromise;
    }
    function resetRenderer(time) {
      epoch++;anchor=time;consumed=0;sent=0;tailPadding=0;
      node.port.postMessage({type:'reset',epoch,total:Math.max(0,Math.round((c.getRecordingStopTime()-time)*sr/wantedRate))});
      stretch=new window.VadanaSoundTouch.SoundTouch();stretch.stretch.setParameters(sr,0,0,8);stretch.tempo=wantedRate;
    }
    function startRenderer() {
      if(clock.held||recovery?.checkpoint!==undefined||!connected||!intendedPlaying)return;
      if(context.state==='suspended')context.resume().catch(fail);
      if(c.playState!=='play')original.pause.call(c,false);
      clock.startMovies();
      p.doPlay();node.port.postMessage({type:'play',value:true,epoch});state='playing';notify();
    }
    function stopRenderer() {node?.port.postMessage({type:'play',value:false,epoch});}
    function connect() {
      if(connected)return;
      p.audioScheduler.disconnect(p.gainNode);node.connect(p.gainNode);connected=true;
    }
    function disconnect() {
      if(!connected)return;
      node.disconnect(p.gainNode);p.audioScheduler.connect(p.gainNode);connected=false;
    }
    function prefetch(g) {
      if(nextPromise||next||!source||source.end>=c.getRecordingStopTime())return;
      nextPromise=buildWindow(source.end,g).then(value=>{assertLive(g);next=value;}).catch(e=>{if(e.name!=='AbortError'&&g===generation)fail(e);}).finally(()=>{if(g===generation)nextPromise=undefined;});
    }
    async function pump() {
      if(dead||pumpBusy||!source||!connected||state==='preparing'||state==='seeking'||state==='reconnecting'||state==='error')return;
      pumpBusy=true;const g=generation;
      try {
        const target=sr*1.5;
        const expected=Math.max(0,Math.round((c.getRecordingStopTime()-anchor)*sr/rate));
        while(sent-consumed<target){
          assertLive(g);
          if(sent>=expected)break;
          let tail=false;
          if(sourceOffset>=source.data.length){
            if(next){source=next;next=undefined;sourceOffset=0;}
            else if(source.end>=c.getRecordingStopTime()){if(tailPadding>=sr)break;tail=true;}
            else{prefetch(g);break;}
          }
          if(!tail&&source.data.length-sourceOffset < sr*rate*6)prefetch(g);
          const batch=Math.max(2048,Math.min(8192,Math.ceil(sr*rate*.35)));
          const count=tail?batch:Math.min(batch,source.data.length-sourceOffset);
          if(!count)break;
          const stereo=new Float32Array(count*2);
          if(tail)tailPadding+=count;
          else {for(let i=0;i<count;i++)stereo[2*i]=stereo[2*i+1]=source.data[sourceOffset+i];sourceOffset+=count;}
          stretch.inputBuffer.putSamples(stereo,0,count);stretch.process();
          const n=stretch.outputBuffer.frameCount;
          if(n){const stereoOut=new Float32Array(n*2),take=Math.min(n,expected-sent),out=new Float32Array(take);stretch.outputBuffer.receiveSamples(stereoOut,n);for(let i=0;i<take;i++)out[i]=stereoOut[2*i];node.port.postMessage({type:'chunk',epoch,audio:out},[out.buffer]);sent+=take;}
        }
        prefetch(g);
        const remaining=expected-consumed;
        if(intendedPlaying&&remaining>0&&sent-consumed>=Math.min(sr*.3,remaining)&&['ready','buffering','paused'].includes(state))startRenderer();
        if(source.end>=c.getRecordingStopTime()&&sent>=expected&&consumed>=expected){
          intendedPlaying=false;stopRenderer();original.pause.call(c,true);original.update.call(c,c.getRecordingStopTime());state='paused';notify();
        }
      }finally{pumpBusy=false;}
    }
    function cancel() {
      if(source)lastWindow=source;
      generation++;abort?.abort();for(const d of [...decoders])d.close();loading.clear();next=undefined;nextPromise=undefined;source=undefined;sourceOffset=0;
    }
    async function prepare(time, requested, playing,afterSeek=false) {
      cancel();const g=generation;abort=new AbortController();wantedRate=requested;intendedPlaying=playing;
      const initialSeconds=afterSeek?Math.max(2,requested*1.25):undefined;
      const covers=(w,t)=>w&&t>=w.start&&Math.min(c.getRecordingStopTime(),t+Math.max(.5,wantedRate*.5))<=w.end;
      state='preparing';stopRenderer();original.pause.call(c,true);original.update.call(c,time);error='';notify();
      try {
        const media=covers(lastWindow,time)?lastWindow:buildWindow(time,g,initialSeconds);
        const [windowDataAtStart]=await Promise.all([media,ensureNode()]);assertLive(g);
        let windowData=windowDataAtStart;
        // A user may play natively during download/decode. Align the bounded
        // source and renderer to the latest lesson clock at the handoff.
        let resumeAt;
        while(true){
          resumeAt=Math.max(0,Math.min(c.getRecordingStopTime(),clock.position??c.currentTime));
          original.pause.call(c,true);original.update.call(c,resumeAt);
          if(resumeAt>=windowData.start&&resumeAt<=windowData.end)break;
          windowData=await buildWindow(resumeAt,g,initialSeconds);assertLive(g);
        }
        source=windowData;rate=wantedRate;resetRenderer(resumeAt);
        sourceOffset=Math.min(source.data.length,Math.max(0,Math.round((resumeAt-source.start)*sr)));
        connect();state=intendedPlaying?'ready':'paused';notify();
        await pump();assertLive(g);
      }catch(e){if(e.name!=='AbortError'&&g===generation)fail(e);}
    }
    function fail(e) {
      if(dead||e.name==='AbortError')return;
      const time=currentTime();stats.errors++;error=e.message;stopRenderer();cancel();disconnect();rate=wantedRate=1;state='error';
      original.pause.call(c,true);original.update.call(c,time);notify();
    }
    function beginSeek(fn,args) {
      if(controlsAudio()){
        stopRenderer();cancel();state='seeking';notify();
      }
      try{return clock.seek(fn,args,time=>{
        if(controlsAudio())return prepare(time,wantedRate,intendedPlaying,true);
      });}catch(error){fail(error);}
    }
    c.updateTimeDisplay=function(time) {
      if(!arguments.length&&clock.position!==undefined)return original.update.call(this,clock.position);
      if(!arguments.length&&connected&&state!=='preparing'&&state!=='seeking')return original.update.call(this,currentTime());
      return Reflect.apply(original.update,this,arguments);
    };
    c.pause=function(paused,smart) {
      // This renderer owns its buffering; native FLV smart pauses do not.
      if(smart&&controlsAudio())return true;
      if(!smart&&recovery?.setPlaying?.(!paused)){intendedPlaying=!paused;notify();return true;}
      if(!smart)clock.setPlaying(!paused);
      if(controlsAudio()) {
        if(!smart)intendedPlaying=!paused;
        if(paused)stopRenderer();
        const result=paused||!clock.held?Reflect.apply(original.pause,this,arguments):true;
        if(state!=='preparing'&&state!=='seeking'){
          state=paused?'paused':'ready';
          if(!paused&&!clock.held)pump().catch(fail);
        }
        notify();
        return result;
      }
      return Reflect.apply(original.pause,this,arguments);
    };
    c.forwardByTime=function(){return beginSeek(original.forward,arguments);};
    c.backwardByTime=function(){return beginSeek(original.backward,arguments);};
    if(typeof originalSync==='function')streamMgr.isSyncPauseEnabled=function(){return connected?false:Reflect.apply(originalSync,this,arguments);};
    const watchdog=setInterval(()=>{
      if(dead)return;
      if(state!=='reconnecting')clock.syncPicture(connected,intendedPlaying&&(state==='playing'||clock.visualWaiting));
      if(connected&&!clock.held&&state==='playing')original.update.call(c,currentTime());
      if(connected)pump().catch(fail);
    },50);
    return {
      async setRate(value) {
        if(!timing.rates.valid(value)||dead)return;
        if(value===wantedRate&&(connected||state==='native'))return;
        const time=currentTime(),playing=controlsAudio()?intendedPlaying:c.playState==='play';
        if((connected||value!==1)&&((clock.seeking&&['preparing','seeking'].includes(state))||recovery?.checkpoint!==undefined)){wantedRate=value;notify();return;}
        if(value===1&&!connected){
          stopRenderer();cancel();disconnect();rate=wantedRate=1;state='native';error='';
          original.update.call(c,time);
          if(node)clock.seek(original.forward,[time,true],()=>{original.pause.call(c,!playing);original.update.call(c,time);});
          notify();return;
        }
        await prepare(time,value,playing);
      },
      exportMp3:window.VadanaMp3Export?.create({
        controller:c,sampleRate:sr,prepare:()=>{c.pause(true);},
        openSource(){
          if(!abort||abort.signal.aborted)abort=new AbortController();
          const g=generation;
          return {check:()=>assertLive(g),readWindow:time=>buildWindow(time,g,36)};
        }
      }),
      get status(){return {rate,wantedRate,wantsPlay:wantsPlay(),state,error,mediaWaiting:clock.held,visualWaiting:clock.visualWaiting,time:currentTime(),queuedSeconds:Math.max(0,sent-consumed)/sr,stats:{...stats},fileCacheBytes:[...files.values()].reduce((n,f)=>n+f.bytes.length,0)};},
      destroy(){
        const time=currentTime();dead=true;clock.destroy();stopRenderer();cancel();lastWindow=undefined;clearInterval(watchdog);disconnect();node?.port.close();node?.disconnect();files.clear();
        recovery?.destroy();c.updateTimeDisplay=original.update;c.pause=original.pause;c.forwardByTime=original.forward;c.backwardByTime=original.backward;
        if(typeof original.initializeAudio==='function')p.initializeAudioPlayer=original.initializeAudio;
        if(typeof originalSync==='function')streamMgr.isSyncPauseEnabled=originalSync;
        original.update.call(c,time);rate=1;
      }
    };
  }
  window.VadanaStreamingAudio={create,streamsFromIndex,parseFlv};
})();
