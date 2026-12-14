/* Use one cut list and audio clock for both the MP3 and the FLV. */
(() => {
  'use strict';
  const check=signal=>{if(signal.aborted)throw new DOMException('Cancelled','AbortError');};
  const invalid=()=>Error('ساخت فیلم متوقف شد. قاب‌های صدای MP3 معتبر نیستند.');
  const bitrates=[[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160],[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]];
  // The local encoder emits raw Layer III frames with no ID3 header. Derive
  // timestamps from the cumulative sample count, never rounded frame lengths.
  function audioReader(mp3,signal){
    let offset=0,base=0,bytes=new Uint8Array(),samples=0,rate;
    return async function until(limit,write){
      while(offset<mp3.size){
        const time=rate?Math.round(samples*1000/rate):0;
        if(time>limit)break;
        let pos=offset-base;
        if(pos+2048>bytes.length&&base+bytes.length<mp3.size){
          check(signal);
          bytes=new Uint8Array(await mp3.slice(offset,offset+1048576).arrayBuffer());
          base=offset;pos=0;
        }
        const flags=bytes[pos+1],spec=bytes[pos+2],version=(flags>>3)&3;
        if(bytes[pos]!==255||(flags&230)!==226||version===1)throw invalid();
        const mpeg1=Number(version===3),count=mpeg1?1152:576;
        const sr=[44100,48000,32000][(spec>>2)&3]/(mpeg1?1:version===2?2:4);
        const kbps=bitrates[mpeg1][spec>>4];
        const length=Math.floor(count*125*kbps/sr)+((spec>>1)&1);
        if(!kbps||!sr||(rate&&rate!==sr)||pos+length>bytes.length)throw invalid();
        rate=sr;
        write(8,time,bytes.subarray(pos,pos+length));
        offset+=length;samples+=count;
      }
      return samples/rate;
    };
  }
  function tagHeader(type,length,time){
    if(length>0xffffff||time<0||time>0xffffffff)throw Error('اندازه یا زمان قاب خارج از محدوده است');
    const b=new Uint8Array(11),v=new DataView(b.buffer);
    v.setUint32(0,length);b[0]=type;
    v.setUint32(4,time*256);b[7]=time>>>24;
    return b;
  }
  function previous(length){
    const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,11+length);return b;
  }
  // AMF keyframe offsets point to the tag header, including the metadata
  // itself, so a player can seek without scanning a multi-hour recording.
  function metadata(duration,keys,codec){
    const parts=[],ascii=s=>Array.from(s,c=>c.charCodeAt(0));
    const name=s=>parts.push(0,s.length,...ascii(s));
    const number=n=>{const b=new Uint8Array(8);new DataView(b.buffer).setFloat64(0,n);parts.push(0,...b);};
    parts.push(2);name('onMetaData');parts.push(8,0,0,0,4);
    name('duration');number(duration);
    name('audiocodecid');number(2);
    name('videocodecid');number(codec);
    name('keyframes');parts.push(3);
    function array(label){
      name(label);const n=keys.length;parts.push(10,n>>>24,n>>>16,n>>>8,n);
    }
    array('times');for(const key of keys)number(key.time/1000);
    array('filepositions');
    const first=13+15+parts.length+9*keys.length+6;
    for(const key of keys)number(first+key.offset);
    parts.push(0,0,9,0,0,9);
    return new Uint8Array(parts);
  }
  function tracksFor(controller){
    const stop=controller.getRecordingStopTime();
    return window.VadanaScreenVideo.screenTracks(controller.playbackMgr.indexInfo,stop)
      .filter(t=>t.end>t.start).sort((a,b)=>a.start-b.start);
  }
  // An interframe at a cut depends on discarded data. Re-encode these
  // exports from pixels, starting every retained interval on a keyframe.
  // Entire shares can still be copied losslessly in the original VP6 format.
  async function* selectedImages(packets,track,spans,signal){
    let previous,index=0;
    function* emit(until){
      if(!previous)return;
      const from=track.start+previous.time/1000;
      while(index<spans.length){
        const s=spans[index];
        if(s.start>=until)break;
        const at=Math.max(s.start,from);
        if(at<Math.min(s.end,until)){
          yield {img:previous.img,time:Math.round((s.offset+at-s.start)*1000),key:at===s.start};
        }
        if(s.end>until)break;
        index++;
      }
    }
    for await(const image of window.VadanaScreenVideo.decodedFrames(packets,signal)){
      const at=track.start+image.time/1000;
      yield*emit(at);
      if(index===spans.length)return;
      previous=image;
    }
    yield*emit(spans.at(-1).end);
  }
  async function* avcFrames(images,signal){
    const pending=[];
    let encoder,context,canvas,error,count=0,produced=0,lastKey=-Infinity,previous=-1;
    const close=()=>{if(encoder&&encoder.state!=='closed')encoder.close();};
    signal.addEventListener('abort',close,{once:true});
    try{
      for await(const {img,time,key}of images){
        check(signal);
        if(error)throw error;
        if(time<=previous)continue;
        if(!encoder){
          const scale=Math.min(1,1920/img.width,1080/img.height);
          const width=Math.max(2,Math.floor(img.width*scale/2)*2),height=Math.max(2,Math.floor(img.height*scale/2)*2);
          canvas=new OffscreenCanvas(width,height);context=canvas.getContext('2d',{alpha:false});
          encoder=new VideoEncoder({error:e=>{error=e;},output(chunk,meta){
            const ms=Math.round(chunk.timestamp/1000),key=chunk.type==='key';
            const description=meta?.decoderConfig?.description;
            if(description){
              const header=new Uint8Array(5+description.byteLength);
              header[0]=0x17;header.set(new Uint8Array(description),5);
              pending.push({time:ms,bytes:header});
            }
            const bytes=new Uint8Array(5+chunk.byteLength);
            bytes[0]=key?0x17:0x27;bytes[1]=1;chunk.copyTo(bytes.subarray(5));
            pending.push({time:ms,key,bytes});produced++;
          }});
          encoder.configure({codec:'avc1.42002a',width,height,bitrate:2500000,framerate:15,
            latencyMode:'quality',avc:{format:'avc'}});
        }
        const frame=new VideoFrame(img.data,{format:'RGBA',codedWidth:img.width,codedHeight:img.height,timestamp:time*1000});
        try{context.drawImage(frame,0,0,canvas.width,canvas.height);}finally{frame.close();}
        const sample=new VideoFrame(canvas,{timestamp:time*1000});
        const keyFrame=key||time-lastKey>=2000;
        if(keyFrame)lastKey=time;
        try{encoder.encode(sample,{keyFrame});}finally{sample.close();}
        previous=time;count++;
        if(encoder.encodeQueueSize>=6||count%50===0)await encoder.flush();
        while(pending.length)yield pending.shift();
      }
      if(encoder)await encoder.flush();
      if(error)throw error;
      if(count!==produced)throw Error('تعداد قاب‌های خروجی ناقص است');
      yield*pending;
    }catch(e){
      check(signal);
      if(error||e.name==='NotSupportedError')throw Error('رمزگذاری H.264 در این مرورگر در دسترس نیست. دانلود فیلم کامل و MP3 فعال است.');
      throw e;
    }finally{signal.removeEventListener('abort',close);close();}
  }
  async function create({controller,screenVideo,audio,signal,plan,progress=()=>{}}){
    check(signal);
    const start=Math.max(0,Number(controller.getRecordingStartTime?.()??controller.recordingStartTime)||0);
    const stop=controller.getRecordingStopTime(),duration=plan?plan.duration:stop-start;
    const tracks=tracksFor(controller).filter(t=>t.end>start&&t.start<stop).map((t,i,all)=>{
      const end=Math.min(stop,t.end,all[i+1]?.start??stop);
      const spans=(plan?.segments||[{start,end:stop,offset:0}]).filter(s=>s.end>t.start&&s.start<end)
        .map(s=>({start:Math.max(t.start,s.start),end:Math.min(end,s.end),offset:s.offset+Math.max(0,t.start-s.start)}));
      return {...t,end,spans};
    }).filter(t=>t.spans.some(s=>s.end>s.start));
    if(!tracks.length||!(duration>0))throw Error('در این ضبط فیلم اشتراک صفحه پیدا نشد');
    const transcode=plan&&tracks.some(t=>t.spans.length>1||t.spans[0].start>t.start);
    if(transcode&&typeof VideoEncoder!=='function')throw Error('برای برش وسط فیلم به مرورگری با پشتیبانی از H.264 نیاز است');
    const frames=screenVideo?.framesForExport||window.VadanaScreenVideo.framesForExport;
    const mp3=await audio.exportMp3({signal,plan,progress:(value,stage)=>progress(value*.55,stage)});
    check(signal);
    const audioUntil=audioReader(mp3,signal),parts=[],keys=[];
    let buffer=new Uint8Array(1048576),used=0,offset=0;
    function flush(){
      if(used)parts.push(new Blob([buffer.subarray(0,used)]));
      used=0;
    }
    function append(bytes){
      offset+=bytes.length;
      for(let pos=0;pos<bytes.length;){
        const n=Math.min(buffer.length-used,bytes.length-pos);
        buffer.set(bytes.subarray(pos,pos+n),used);pos+=n;used+=n;
        if(used===buffer.length)flush();
      }
    }
    function write(type,time,bytes){
      const length=bytes.length+Number(type===8);
      append(tagHeader(type,length,time));
      if(type===8)append(Uint8Array.of(0x2e));
      append(bytes);append(previous(length));
    }
    let lastYield=performance.now(),lastReport=-Infinity;
    for(const [i,track] of tracks.entries()){
      check(signal);
      const end=track.spans.at(-1).end;
      const report=value=>{
        if(performance.now()-lastReport<150&&value<1)return;
        lastReport=performance.now();
        progress(.55+.44*(i+Math.min(1,Math.max(0,value)))/tracks.length,'video',i+1,tracks.length);
      };
      report(0);
      const packets=frames({...track,end,spans:plan?track.spans:undefined},signal,value=>report(value*.35));
      const output=transcode?avcFrames(selectedImages(packets,track,track.spans,signal),signal):packets;
      for await(const frame of output){
        check(signal);
        if(!transcode&&track.start+frame.time/1000>=end)break;
        const span=track.spans[0];
        const time=transcode?frame.time:Math.max(0,Math.round((track.start-span.start+span.offset)*1000+frame.time));
        await audioUntil(time,write);
        if(frame.key)keys.push({time,offset});
        write(9,time,frame.bytes);
        if(performance.now()-lastYield>30){
          const last=track.spans.at(-1);
          report(.35+.65*(time/1000-span.offset)/(last.offset+last.end-last.start-span.offset));
          await new Promise(resolve=>setTimeout(resolve,0));lastYield=performance.now();
        }
      }
      report(1);
    }
    if(!keys.length)throw Error('در جریان‌های اشتراک این کلاس هیچ قاب تصویری ضبط نشده است');
    const length=await audioUntil(Infinity,write);
    if(!Number.isFinite(length)||Math.abs(duration-length)>.25)throw invalid();
    check(signal);flush();
    const info=metadata(duration,keys,transcode?7:4);
    const header=Uint8Array.of(70,76,86,1,5,0,0,0,9,0,0,0,0);
    const file=new Blob([header,tagHeader(18,info.length,0),info,previous(info.length),...parts],{type:'video/x-flv'});
    progress(1,'video',tracks.length,tracks.length);
    return file;
  }
  window.VadanaVideoExport={create,tracksFor};
})();
