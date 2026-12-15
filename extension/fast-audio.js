/* Complete in-memory recording audio, with native browser pitch preservation. Uses the site's authorized FLV files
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
  function create({controller:c, player:p, requireModule:req, onChange, onPlaybackState,screenVideo}) {
    const context=p.audioContext;
    // Keep the native rate normally. Long sessions still fit the WAV container
    // at 32 kHz (above the 22.05 kHz legacy speech source rate).
    const sr=Math.ceil(c.getRecordingStopTime()*context.sampleRate)*2>0xffffffff-44?32000:context.sampleRate;
    const original={update:c.updateTimeDisplay,pause:c.pause,forward:c.forwardByTime,backward:c.backwardByTime,initializeAudio:p.initializeAudioPlayer};
    const streamMgr=c.connectAudioMgr?.voipPlayback?.streamMgr;
    const originalSync=streamMgr?.isSyncPauseEnabled;
    let node, connected=false, dead=false, generation=0, memoryUrl, memoryPromise, memoryReady=false, progress=0, playRevision=0;
    let rate=1, wantedRate=1, state='native', error='', intendedPlaying=false;
    let memoryBytes=0,stage='idle',preparationStarted=0,preparationMs=0;
    let preparedWav;
    let abort,preparePromise,rendererShouldPlay=false;
    const files=new Map(), loading=new Map(), decoders=new Set();
    const stats={decodedFrames:0,downloadedBytes:0,peakFileBytes:0,peakPcmBytes:0,errors:0};
    const controlsAudio=()=>state!=='native'&&state!=='error';
    const wantsPlay=()=>controlsAudio()?intendedPlaying:c.playState==='play';
    function currentTime() {
      if(recovery?.checkpoint!==undefined)return recovery.checkpoint;
      if(clock.position!==undefined)return clock.position;
      if(state==='preparing')return c.currentTime;
      return connected ? Math.min(c.getRecordingStopTime(), node?.currentTime ?? c.currentTime) : c.currentTime;
    }
    function notify() { onPlaybackState?.(wantsPlay()); onChange?.(); }
    const clock=timing.create({controller:c,time:currentTime,update:t=>original.update.call(c,t),pauseNative:()=>original.pause.call(c,true),change:notify,fail,screenVideo,getRate:()=>wantedRate,
      audioSource:()=>connected&&['ready','playing','paused','buffering'].includes(state)?'local':state==='native'?'native':'switching',
      suspend(){stopRenderer();if(state==='playing')state='buffering';},
      resume(){if(connected&&intendedPlaying&&['ready','buffering'].includes(state))resumeRenderer();}});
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
          console.warn('Vadana decoder:',m.description||'unknown');const failure=Error('رمزگشایی صوت ناموفق بود'); readyReject(failure);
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
      const request=new AbortController(),parentSignal=abort.signal;
      const cancelRequest=()=>request.abort();parentSignal.addEventListener('abort',cancelRequest,{once:true});
      let networkTimer=setTimeout(cancelRequest,45000);
      try {
      const response=await fetch(url,{credentials:'same-origin',signal:request.signal});
      if(!response.ok)throw Error('دریافت صوت مجاز ضبط ناموفق بود (HTTP '+response.status+')');
      const reader=response.body.getReader(),chunks=[];let size=0;
      while(true){const {done,value}=await reader.read();if(done)break;clearTimeout(networkTimer);networkTimer=setTimeout(cancelRequest,45000);size+=value.length;if(size>64*1024*1024){await reader.cancel();throw Error('این قطعهٔ صوت برای بافر محدود بیش از حد بزرگ است');}chunks.push(value);assertLive(g);}
      const bytes=new Uint8Array(size);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length;}
      assertLive(g);const file={...parseFlv(bytes),used:performance.now()};files.set(stream.name,file);stats.downloadedBytes+=size;
      let total=[...files.values()].reduce((n,f)=>n+f.bytes.length,0);stats.peakFileBytes=Math.max(stats.peakFileBytes,total);
      for(const [name,f]of [...files].sort((a,b)=>a[1].used-b[1].used)){if(total<=24*1024*1024)break;if(name!==stream.name){files.delete(name);total-=f.bytes.length;}}
      return file;
      } catch(e) {if(request.signal.aborted&&!parentSignal.aborted)throw Error('دریافت صوت بیش از 45 ثانیه بدون پیشرفت ماند؛ دوباره امتحان کنید');throw e;}
      finally{clearTimeout(networkTimer);parentSignal.removeEventListener('abort',cancelRequest);}
    }
    function primeFile(start,g) {
      // Request the next compressed track well before its first PCM window.
      // This is one file ahead, not an unbounded download of the whole lesson.
      const upcoming=streamsFromIndex(c.playbackMgr.indexInfo,c.getRecordingStopTime()).find(s=>s.start>start&&s.start<start+180&&!files.has(s.name));
      if(upcoming)loadFile(upcoming,g).catch(()=>{}); // Surface errors only if this source is actually needed.
    }
    async function buildWindow(start,g,seconds) {
      assertLive(g);
      const end=Math.min(c.getRecordingStopTime(),start+seconds);
      const data=new Float32Array(Math.max(0,Math.ceil((end-start)*sr)));
      const tracks=streamsFromIndex(c.playbackMgr.indexInfo,c.getRecordingStopTime()).filter(s=>s.start<end&&s.end>start);
      primeFile(start,g);
      const negative=tracks.length>1?new Float32Array(data.length):null;
      stats.peakPcmBytes=Math.max(stats.peakPcmBytes,data.byteLength*(negative?2:1));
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
    function ensureNode() {
      if(node)return;
      node=document.createElement('audio');node.preload='auto';node.preservesPitch=true;node.webkitPreservesPitch=true;
      const output=context.createMediaElementSource(node);
      node._output=output;
      node.addEventListener('ended',()=>{
        if(!connected||dead)return;
        intendedPlaying=false;original.pause.call(c,true);original.update.call(c,c.getRecordingStopTime());state='paused';notify();
      });
      node.addEventListener('waiting',()=>{if(connected&&state==='playing'){state='buffering';notify();}});
      node.addEventListener('playing',()=>{if(connected&&intendedPlaying&&!clock.held&&!node.paused){state='playing';notify();}});
      // Some browser media controls act directly on the audio element.
      node.addEventListener('pause',()=>{
        if(connected&&!dead&&rendererShouldPlay&&node.paused&&!node.ended)c.pause(true);
      });
      node.addEventListener('play',()=>{
        if(!connected||dead||rendererShouldPlay||node.paused)return;
        if(clock.held||recovery?.checkpoint!==undefined)stopRenderer();
        c.pause(false);
      });
      node.addEventListener('error',()=>{if(!dead&&node.src)fail(Error('پخش صوت آماده‌شده ناموفق بود'));});
    }
    function stopRenderer(){rendererShouldPlay=false;node?.pause();}
    function startRenderer(){
      if(clock.held||recovery?.checkpoint!==undefined||!connected||!intendedPlaying)return;
      if(context.state==='suspended')context.resume().catch(fail);
      p.doPlay();
      const revision=++playRevision;
      rendererShouldPlay=true;
      clock.startMovies();
      state='buffering';notify();
      node.play().then(()=>{
        if(revision===playRevision&&!clock.held&&intendedPlaying&&!node.paused){state='playing';notify();}
      },error=>{if(revision===playRevision)fail(error);});
    }
    function resumeRenderer(){
      if(c.playState!=='play')original.pause.call(c,false);
      startRenderer();
    }
    function connect(){if(connected)return;p.audioScheduler.disconnect(p.gainNode);node._output.connect(p.gainNode);connected=true;}
    function disconnect(){if(!connected)return;node._output.disconnect(p.gainNode);p.audioScheduler.connect(p.gainNode);connected=false;}
    async function buildMemory(g){
      preparationStarted=performance.now();stage='download';
      const end=c.getRecordingStopTime(),length=Math.ceil(end*sr);
      if(length*2>0xffffffff-44)throw Error('مدت ضبط برای فایل صوتی حافظه بیش از حد طولانی است');
      // One continuous decoder per source track: codec state is never restarted
      // at arbitrary playback windows. No WSOLA chunks are stitched together.
      const blockSize=sr*60,blocks=new Map(); let pcmBytes=0;
      function blockFor(pos){const key=Math.floor(pos/blockSize);if(!blocks.has(key)){const block=new Int16Array(Math.min(blockSize,length-key*blockSize));blocks.set(key,block);pcmBytes+=block.byteLength;}return blocks.get(key);}
      const tracks=streamsFromIndex(c.playbackMgr.indexInfo,end);
      let done=0;const total=tracks.reduce((n,t)=>n+Math.max(0,t.end-t.start),0)||1;
      // Two tracks ahead; every rejection is handled immediately, even before
      // its turn. Do not download an unlimited number of sources at once.
      const prefetch=new Map();
      const requestFile=i=>{if(i<tracks.length&&!prefetch.has(i))prefetch.set(i,loadFile(tracks[i],g).then(file=>({file}),error=>({error})));};
      requestFile(0);requestFile(1);
      let lastUi=0,lastYield=performance.now();
      for(let streamIndex=0;streamIndex<tracks.length;streamIndex++){
        const stream=tracks[streamIndex];
        stage='download';notify();const result=await prefetch.get(streamIndex);prefetch.delete(streamIndex);if(result.error)throw result.error;
        requestFile(streamIndex+2);assertLive(g);stage='decode';const file=result.file,decoder=await codec(g);let previousEnd;
        try{
          const tags=file.tags.filter(t=>t.time<stream.end-stream.start);
          for(let i=0;i<tags.length;){
            assertLive(g);const first=tags[i];let j=i+1,bytes=first.size;
            while(j<tags.length&&tags[j].header===first.header&&tags[j].time-first.time<.4&&tags[j].time-tags[j-1].time<.1){bytes+=tags[j].size-1;j++;}
            const input=new Uint8Array(bytes);input[0]=first.header;let at=1;
            for(let k=i;k<j;k++){const t=tags[k],payload=file.bytes.subarray(t.offset+1,t.offset+t.size);input.set(payload,at);at+=payload.length;}
            const decoded=await decoder.decode(input.buffer,first.time*1000);assertLive(g);stats.decodedFrames+=decoded.length;
            let pts=stream.start+first.time;
            if(previousEnd!==undefined&&Math.abs(pts-previousEnd)<.015)pts=previousEnd;
            previousEnd=pts+decoded.length/sr;
            const dest=Math.round(pts*sr),limit=Math.min(decoded.length,length-dest,Math.ceil((stream.end-pts)*sr));
            for(let k=Math.max(0,-dest);k<limit;){
              const pos=dest+k,block=blockFor(pos),offset=pos%blockSize,n=Math.min(limit-k,block.length-offset);
              for(let j=0;j<n;j++)block[offset+j]=Math.max(-32768,Math.min(32767,block[offset+j]+decoded[k+j]));k+=n;
            }
            stats.peakPcmBytes=Math.max(stats.peakPcmBytes,pcmBytes);
            progress=Math.min(.98,(done+Math.min(stream.end-stream.start,first.time))/(total)*.98);i=j;
            const now=performance.now();if(now-lastUi>=150){notify();lastUi=now;}
            // Worker responses already yield. Avoid one throttled setTimeout
            // per 0.4 s packet in background tabs; yield only for long bursts.
            if(now-lastYield>=80){await new Promise(r=>setTimeout(r,0));lastYield=performance.now();}
          }
        }finally{decoder.close();}
        done+=Math.max(0,stream.end-stream.start);
      }
      assertLive(g);
      stage='assemble';progress=.99;notify();
      const header=new ArrayBuffer(44),v=new DataView(header);
      function text(at,t){for(let i=0;i<t.length;i++)v.setUint8(at+i,t.charCodeAt(i));}
      text(0,'RIFF');v.setUint32(4,36+length*2,true);text(8,'WAVE');text(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,sr,true);v.setUint32(28,sr*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);text(36,'data');v.setUint32(40,length*2,true);
      const parts=[header],silence=new Int16Array(blockSize);
      for(let at=0;at<length;at+=blockSize)parts.push(blocks.get(Math.floor(at/blockSize))||silence.subarray(0,Math.min(blockSize,length-at)));
      const blob=new Blob(parts,{type:'audio/wav'});blocks.clear();
      preparedWav=blob;
      if(memoryUrl)URL.revokeObjectURL(memoryUrl);memoryBytes=blob.size;memoryUrl=URL.createObjectURL(blob);node.src=memoryUrl;
      stage='metadata';notify();
      await new Promise((resolve,reject)=>{
        const cleanup=()=>{node.removeEventListener('loadedmetadata',ready);node.removeEventListener('error',bad);clearTimeout(timer);abort.signal.removeEventListener('abort',cancelled);};
        const ready=()=>{cleanup();resolve();},bad=()=>{cleanup();reject(Error('خواندن صوت آماده‌شده ناموفق بود'));},cancelled=()=>{cleanup();reject(abortError());};
        const timer=setTimeout(bad,30000);node.addEventListener('loadedmetadata',ready);node.addEventListener('error',bad);abort.signal.addEventListener('abort',cancelled,{once:true});node.load();
      });
      assertLive(g);memoryReady=true;progress=1;stage='ready';preparationMs=performance.now()-preparationStarted;files.clear();notify();
    }
    function cancel(){playRevision++;generation++;abort?.abort();for(const d of [...decoders])d.close();loading.clear();memoryPromise=undefined;}
    async function prepare(time,requested,playing){
      wantedRate=requested;intendedPlaying=playing;state='preparing';stopRenderer();original.pause.call(c,true);original.update.call(c,time);error='';notify();
      const g=generation,revision=++playRevision;
      try{
        ensureNode();abort ||= new AbortController();
        if(abort.signal.aborted)abort=new AbortController();
        if(!memoryReady){memoryPromise ||= buildMemory(g);await memoryPromise;}
        assertLive(g);if(revision!==playRevision)return;
        // Play can resume the native lesson while the WAV is being built.
        // Its latest clock, not the snapshot at preparation start, owns the
        // handoff. Pause it atomically before switching clock/audio sources.
        const resumeAt=Math.max(0,Math.min(c.getRecordingStopTime(),clock.position??c.currentTime));
        original.pause.call(c,true);original.update.call(c,resumeAt);
        node.preservesPitch=true;node.playbackRate=wantedRate;node.currentTime=resumeAt;
        rate=wantedRate;connect();state='ready';
        if(intendedPlaying&&!clock.held)resumeRenderer();
        else {if(!intendedPlaying)state='paused';notify();}
      }catch(e){if(e.name!=='AbortError'&&g===generation)fail(e);}
    }
    async function pump(){if(intendedPlaying&&state==='ready'&&!clock.held)resumeRenderer();}
    function fail(e) {
      if(dead||e.name==='AbortError')return;
      const time=currentTime();stats.errors++;error=e.message;stopRenderer();cancel();disconnect();rate=wantedRate=1;state='error';if(!memoryReady&&memoryUrl){URL.revokeObjectURL(memoryUrl);memoryUrl=undefined;preparedWav=undefined;}
      original.pause.call(c,true);original.update.call(c,time);notify();
    }
    function beginSeek(fn,args) {
      if(controlsAudio()){
        playRevision++;stopRenderer();state='seeking';notify();
      }
      try{return clock.seek(fn,args,time=>{
        if(controlsAudio())return preparePromise=prepare(time,wantedRate,intendedPlaying);
      });}catch(error){fail(error);}
    }
    c.updateTimeDisplay=function(time) {
      if(!arguments.length&&clock.position!==undefined)return original.update.call(this,clock.position);
      if(!arguments.length&&connected&&state!=='preparing'&&state!=='seeking')return original.update.call(this,currentTime());
      return Reflect.apply(original.update,this,arguments);
    };
    c.pause=function(paused,smart) {
      // Native stream buffering must not pause an independent, ready renderer.
      // A smart pause leaves playState='play' and can otherwise strand silent
      // audio behind a Pause icon. Explicit user pause still follows below.
      if(smart&&controlsAudio())return true;
      if(!smart&&recovery?.setPlaying?.(!paused)){intendedPlaying=!paused;notify();return true;}
      if(!smart)clock.setPlaying(!paused);
      if(controlsAudio()) {
        if(!smart)intendedPlaying=!paused;
        if(paused)stopRenderer();
        const result=paused||!clock.held?Reflect.apply(original.pause,this,arguments):true;
        // Audio can be prepared while seek still waits for the picture.
        // Retain the latest play/pause request until the clock releases it.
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
      if(connected&&!clock.held&&state!=='seeking'&&state!=='preparing'&&state!=='reconnecting')original.update.call(c,currentTime());
    },50);
    return {
      async setRate(value) {
        if(!timing.rates.valid(value)||dead)return;
        if(value===wantedRate&&(connected||state==='native'))return;
        const time=currentTime(),playing=controlsAudio()?intendedPlaying:c.playState==='play';
        if((connected||value!==1)&&((clock.seeking&&['preparing','seeking'].includes(state))||recovery?.checkpoint!==undefined)){wantedRate=value;notify();return;}
        if(connected){rate=wantedRate=value;node.playbackRate=value;if(state==='playing')clock.startMovies();notify();return;}
        if(state==='preparing'&&value!==1){wantedRate=value;notify();await preparePromise;return;}
        if(value===1&&!memoryReady){
          stopRenderer();cancel();disconnect();rate=wantedRate=1;state='native';error='';
          original.update.call(c,time);
          if(node)clock.seek(original.forward,[time,true],()=>{original.pause.call(c,!playing);original.update.call(c,time);});
          notify();return;
        }
        preparePromise=prepare(time,value,playing);await preparePromise;
      },
      exportMp3:window.VadanaMp3Export?.create({
        controller:c,sampleRate:sr,prepare(){c.pause(true);if(!memoryReady)return memoryPromise;},
        resident:()=>memoryReady?preparedWav:undefined,
        openSource(){
          if(!abort||abort.signal.aborted)abort=new AbortController();
          const g=generation;
          return {check:()=>assertLive(g),readWindow:time=>buildWindow(time,g,36)};
        }
      }),
      get status(){return {rate,wantedRate,wantsPlay:wantsPlay(),state,error,mediaWaiting:clock.held,visualWaiting:clock.visualWaiting,time:currentTime(),progress,stage,preparationMs,renderer:'native-memory',memoryReady,memoryBytes,preservesPitch:node?.preservesPitch===true,mediaRate:node?.playbackRate||1,mediaPaused:node?.paused??true,queuedSeconds:memoryReady?Math.max(0,c.getRecordingStopTime()-currentTime()):0,stats:{...stats},fileCacheBytes:[...files.values()].reduce((n,f)=>n+f.bytes.length,0)};},
      destroy(){
        const time=currentTime();dead=true;clock.destroy();stopRenderer();cancel();clearInterval(watchdog);disconnect();if(node){node._output.disconnect();node.removeAttribute('src');node.load();}if(memoryUrl)URL.revokeObjectURL(memoryUrl);memoryUrl=undefined;preparedWav=undefined;memoryReady=false;files.clear();
        recovery?.destroy();c.updateTimeDisplay=original.update;c.pause=original.pause;c.forwardByTime=original.forward;c.backwardByTime=original.backward;
        if(typeof original.initializeAudio==='function')p.initializeAudioPlayer=original.initializeAudio;
        if(typeof originalSync==='function')streamMgr.isSyncPauseEnabled=originalSync;
        original.update.call(c,time);rate=1;
      }
    };
  }
  window.VadanaFastAudio={create,streamsFromIndex,parseFlv};
})();
