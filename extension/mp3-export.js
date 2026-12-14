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
    let completed,completedKey;
    return async function exportMp3({signal,progress=()=>{},plan}={}){
      if(signal?.aborted)throw cancelled();
      const end=controller.getRecordingStopTime(), start=Number(controller.getRecordingStartTime?.()??controller.recordingStartTime)||0;
      const spans=plan?plan.segments:[{start,end,offset:0}];
      if(!spans.length||spans.some(s=>!(s.end>s.start&&s.start>=start&&s.end<=end)))throw Error('بازهٔ دانلود معتبر نیست');
      const key=JSON.stringify(spans.map(s=>[s.start,s.end]));
      if(completed&&completedKey===key){progress(1,'encode');return completed;}
      const waitForAudio=prepare();
      if(waitForAudio){
        progress(0,'prepare');
        await abortable(waitForAudio,signal);
      }
      if(signal?.aborted)throw cancelled();
      // Round absolute boundaries once. Feed all selected PCM to a single
      // encoder, without adding MP3 delay or padding at each splice.
      const ranges=spans.map(s=>[Math.round(s.start*sampleRate),s.end===end?Math.ceil(end*sampleRate):Math.round(s.end*sampleRate)]);
      const frames=ranges.reduce((total,[lo,hi])=>total+hi-lo,0);
      const wav=resident?.();
      const {check=()=>{},readWindow}=wav?{}:openSource();
      async function* read(){
        let pcm,base=0,readCount=0;
        for(const [lo,hi]of ranges){
          for(let offset=lo;offset<hi;){
            if(signal?.aborted)throw cancelled();
            let next;
            if(wav){
              next=Math.min(hi,offset+sampleRate*4);
              const bytes=wav.slice(44+offset*2,44+next*2);
              yield new Int16Array(await abortable(bytes.arrayBuffer(),signal));
            }else{
              if(!pcm||offset>=base+pcm.length){
                check();progress(Math.min(.999,readCount/frames),'read');
                const chunk=await abortable(readWindow(offset/sampleRate),signal);
                base=offset;
                const limit=chunk.end>=end?Math.ceil(end*sampleRate):Math.round(chunk.end*sampleRate);
                pcm=chunk.data.subarray(0,Math.max(0,limit-base));
              }
              next=Math.min(hi,base+pcm.length);
              if(next<=offset)throw Error('پیشرفت دریافت صوت متوقف شد');
              yield pcm.subarray(offset-base,next-base);
            }
            readCount+=next-offset;offset=next;
          }
        }
      }
      completed=await encode({sampleRate,frames,read,signal,check,progress});
      completedKey=key;
      return completed;
    };
  }
  window.VadanaMp3Export={create};
})();
