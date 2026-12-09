/* Encode the existing recording PCM off the playback thread. */
(() => {
  'use strict';
  const cancelled=()=>new DOMException('Cancelled','AbortError');
  const batchFrames=1152*8;
  async function abortable(promise,signal){
    if(!signal)return promise;
    if(signal.aborted){Promise.resolve(promise).catch(()=>{});throw cancelled();}
    let onAbort;
    const abort=new Promise((_,reject)=>{
      onAbort=()=>reject(cancelled());signal.addEventListener('abort',onAbort,{once:true});
    });
    try{return await Promise.race([promise,abort]);}
    finally{signal.removeEventListener('abort',onAbort);}
  }
  function toPCM(data){
    if(data.BYTES_PER_ELEMENT===2)return data;
    const samples=new Int16Array(data.length);
    for(let i=0;i<samples.length;i++){
      const value=Math.max(-1,Math.min(1,data[i]));
      samples[i]=Math.round(value*(value<0?32768:32767));
    }
    return samples;
  }
  function workerLoop(){
    let encoder;
    self.onmessage=({data})=>{
      try{
        if(data.type==='start'){
          encoder=new lamejs.Mp3Encoder(1,data.sampleRate,128);
          self.postMessage({});
          return;
        }
        const bytes=data.type==='finish'?encoder.flush():encoder.encodeBuffer(data.samples);
        self.postMessage({bytes},[bytes.buffer]);
      }catch(error){self.postMessage({error:error.message});}
    };
  }
  async function encode({sampleRate,frames,read,signal,check=()=>{},progress=()=>{}}){
    const codec=window.lamejs;
    if(!codec?.Mp3Encoder)throw Error('رمزگذار MP3 بارگذاری نشده است');
    let worker,url,pending,encoder;
    const parts=[];
    function assertLive(){if(signal?.aborted)throw cancelled();check();}
    function closeWorker(){
      worker?.terminate();worker=undefined;
      if(url){URL.revokeObjectURL(url);url=undefined;}
    }
    function failPending(error){
      if(pending){pending.reject(error);pending=undefined;}
    }
    function onAbort(){closeWorker();failPending(cancelled());}
    function request(message,transfer=[]){
      assertLive();
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>failPending(Error('رمزگذار MP3 پاسخ نداد')),15000);
        pending={
          resolve(value){clearTimeout(timer);resolve(value);},
          reject(error){clearTimeout(timer);reject(error);}
        };
        try{worker.postMessage(message,transfer);}catch(error){failPending(error);}
      });
    }
    assertLive();
    signal?.addEventListener('abort',onAbort,{once:true});
    try{
      if(typeof Worker==='function'&&typeof codec==='function'){
        try{
          const source='const lamejs = ('+Function.prototype.toString.call(codec)+'); lamejs(); ('+workerLoop.toString()+')();';
          url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
          worker=new Worker(url);
          worker.onerror=event=>{event.preventDefault();failPending(Error('پردازشگر MP3 متوقف شد'));};
          worker.onmessage=({data})=>{
            if(data.error){failPending(Error(data.error));return;}
            const complete=pending;pending=undefined;complete?.resolve(data.bytes);
          };
          await request({type:'start',sampleRate});
          URL.revokeObjectURL(url);url=undefined;
        }catch(error){closeWorker();if(error.name==='AbortError')throw error;}
      }
      if(!worker)encoder=new codec.Mp3Encoder(1,sampleRate,128);
      const batchSize=worker?sampleRate*4:batchFrames;
      let written=0,lastReport=-Infinity,lastYield=performance.now();
      for await(const data of read()){
        assertLive();
        const samples=toPCM(data);
        for(let offset=0;offset<samples.length;offset+=batchSize){
          assertLive();
          const batch=samples.subarray(offset,offset+batchSize);
          const length=batch.length;
          let bytes;
          if(worker){
            const transfer=batch.slice();
            bytes=await request({type:'encode',samples:transfer},[transfer.buffer]);
          }else{
            bytes=encoder.encodeBuffer(batch);
            if(performance.now()-lastYield>=25){
              if(typeof globalThis.scheduler?.yield==='function')await globalThis.scheduler.yield();
              else await new Promise(resolve=>setTimeout(resolve,0));
              lastYield=performance.now();
            }
          }
          if(bytes?.length)parts.push(bytes);
          written+=length;
          if(performance.now()-lastReport>=180){
            lastReport=performance.now();progress(Math.min(.999,written/frames),'encode');
          }
        }
      }
      assertLive();
      const tail=worker?await request({type:'finish'}):encoder.flush();
      assertLive();
      if(tail?.length)parts.push(tail);
      if(!written||!parts.length||written!==frames)throw Error('تبدیل صدای کامل کلاس به MP3 انجام نشد');
      progress(1,'encode');
      return new Blob(parts,{type:'audio/mpeg'});
    }finally{
      closeWorker();signal?.removeEventListener('abort',onAbort);
    }
  }
  function create({controller,sampleRate,prepare,resident,openSource}){
    let completed;
    return async function exportMp3({signal,progress=()=>{}}={}){
      if(signal?.aborted)throw cancelled();
      if(completed){progress(1,'encode');return completed;}
      const waitForAudio=prepare();
      if(waitForAudio){
        progress(0,'prepare');
        await abortable(waitForAudio,signal);
      }
      if(signal?.aborted)throw cancelled();
      const end=controller.getRecordingStopTime(), start=Number(controller.getRecordingStartTime?.()??controller.recordingStartTime)||0;
      const firstSample=Math.max(0,Math.round(start*sampleRate)),lastSample=Math.ceil(end*sampleRate);
      const wav=resident?.();
      const {check=()=>{},readWindow}=wav?{}:openSource();
      async function* read(){
        if(wav){
          const readFrames=sampleRate*4;
          for(let offset=firstSample;offset<lastSample;offset+=readFrames){
            if(signal?.aborted)throw cancelled();
            const bytes=wav.slice(44+offset*2,44+Math.min(lastSample,offset+readFrames)*2);
            yield new Int16Array(await abortable(bytes.arrayBuffer(),signal));
          }
        }else{
          for(let offset=firstSample;offset<lastSample;){
            if(signal?.aborted)throw cancelled();
            check();progress(Math.min(.999,(offset-firstSample)/(lastSample-firstSample)),'read');
            const pcm=await abortable(readWindow(offset/sampleRate),signal);
            const next=pcm.end>=end?lastSample:Math.round(pcm.end*sampleRate);
            if(next<=offset)throw Error('پیشرفت دریافت صوت متوقف شد');
            yield pcm.data.subarray(0,next-offset);
            offset=next;
          }
        }
      }
      completed=await encode({sampleRate,frames:lastSample-firstSample,read,signal,check,progress});
      return completed;
    };
  }
  window.VadanaMp3Export={create};
})();
