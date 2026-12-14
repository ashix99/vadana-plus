/* Render the recording's Share stream from the same clock as its audio. */
(() => {
  'use strict';
  const pageSize=1024*1024,maximumCache=80*pageSize,maximumArchive=256*pageSize;
  // Budget decoded frames separately from the compressed archive. At 5x a
  // single 50 ms tick can cross several frames, even in a 5 fps screen share.
  const frameBudget=rate=>(rate>=5?160:48)*pageSize;
  const decoderAsset='9bbc34af50140deed9e9.worker.js';
  const decoderWorker=()=>new Worker(new URL(decoderAsset,location.href));
  const openDecoder=worker=>worker.postMessage({method:'open',resolution:{width:320,height:240},useCreateImageBitmapAPI:false});
  const decodePacket=(worker,buffer,time,key)=>worker.postMessage({method:'decode',videoBuffer:{buffer,timeStamp:time},isKeyFrame:key},[buffer]);

  function screenTracks(index,end){
    const active=new Map(),tracks=[];
    for(const entry of index||[]){
      if(entry?.[0]?.name!=='StreamManagerId_Mainstream')continue;
      const time=entry[0].time/1000;
      if(!Number.isFinite(time))continue;
      for(const value of Object.values(entry[2]||{})){
        if(!value)continue;
        const name=String(value.streamName||'').replace(/^\/+/, '').replace(/\.flv$/i,'');
        const previous=active.get(value.streamId);
        if(entry[1]==='streamRemoved'){
          if(previous&&(!name||previous.name===name)){previous.end=Math.min(end,time);active.delete(value.streamId);}
        }else if(entry[1]==='streamAdded'){
          if(!/^screenshare$/i.test(value.streamType)||!/^[a-z\d_.-]+$/i.test(name)||name.includes('..'))continue;
          if(previous)previous.end=Math.min(end,time);
          const track={name,start:Number.isFinite(value.startTime)?value.startTime/1000:time,end};
          tracks.push(track);active.set(value.streamId,track);
        }
      }
    }
    return tracks;
  }
  // Index complete packets as bytes arrive. Large captures can start playing
  // immediately and do not need a contiguous, full-lesson JS allocation.
  function scan(file,byte){
    const {size,tags,complete}=file;
    let at=file.cursor;
    if(at===undefined){
      if(size<13&&!complete)return;
      if(size<13||byte(0)!==70||byte(1)!==76||byte(2)!==86)throw Error('Invalid screen-share FLV');
      at=byte(5)*0x1000000+(byte(6)<<16)+(byte(7)<<8)+byte(8)+4;
    }
    while(at+15<=size){
      const length=(byte(at+1)<<16)|(byte(at+2)<<8)|byte(at+3);
      if(at+15+length>size)break;
      if(byte(at)===9&&length>1){
        const offset=at+11,header=byte(offset);
        if((header&15)!==4)throw Error('Unsupported screen-share codec');
        const time=byte(at+7)*0x1000000+(byte(at+4)<<16)+(byte(at+5)<<8)+byte(at+6);
        if(time<(tags.at(-1)?.time??0))throw Error('Non-monotonic screen-share timestamps');
        const key=(header>>4)===1;
        const keyIndex=key?tags.length:tags.at(-1)?.keyIndex;
        if(keyIndex===undefined)throw Error('Missing screen-share keyframe');
        tags.push({offset,length,time,key,keyIndex});
      }
      at+=15+length;
    }
    file.cursor=at;
    if(complete&&at!==size)throw Error('Truncated screen-share FLV');
    if(complete&&!tags.length&&!file.allowEmpty)throw Error('Missing screen-share keyframe');
  }
  function videoTags(bytes){
    const tags=[];
    scan({size:bytes.length,tags,complete:true},i=>bytes[i]);
    return tags;
  }
  function append(file,chunk,expected){
    const {pages}=file;
    for(let i=0;i<chunk.length;){
      const k=Math.floor(file.size/pageSize),pos=file.size%pageSize;
      const page=pages[k]??=new Uint8Array(expected?Math.min(pageSize,expected-k*pageSize):pageSize);
      const n=Math.min(chunk.length-i,page.length-pos);
      page.set(chunk.subarray(i,i+n),pos);file.size+=n;i+=n;
    }
    scan(file,i=>pages[Math.floor(i/pageSize)][i%pageSize]);
    // Archive cold pages in browser-managed, session-only blobs. Keep the
    // parsing frontier and recent data available for synchronous reads.
    while((file.archived+8)*pageSize<=file.cursor){
      const k=file.archived++;
      pages[k]=new Blob([pages[k]]);
    }
  }
  async function packet(s,tag){
    const bytes=new Uint8Array(tag.length);
    for(let i=0;i<bytes.length;){
      const offset=tag.offset+i,k=Math.floor(offset/pageSize),pos=offset%pageSize;
      let page=s.file.pages[k];
      if(page instanceof Blob){
        if(s.cachedIndex!==k){
          s.cachedPage=new Uint8Array(await page.arrayBuffer());s.cachedIndex=k;
        }
        page=s.cachedPage;
      }
      const n=Math.min(bytes.length-i,page.length-pos);
      bytes.set(page.subarray(pos,pos+n),i);i+=n;
    }
    return bytes.buffer;
  }
  // Both playback and export consume the same validated, paged FLV index.
  // A share that was closed before its first frame can contain only metadata.
  async function readTrack(track,abort,{allowEmpty=false,onChunk=()=>{}}={}){
    const root=new URL(window.parent.location.href);
    if(root.origin!==location.origin||!/^\/[a-z\d_-]+\/$/i.test(root.pathname)||
      !/^[a-z\d_.-]+$/i.test(track.name)||track.name.includes('..'))throw Error('Invalid recording origin');
    const expire=()=>abort.abort('timeout');
    let timer=setTimeout(expire,60000),reader;
    try{
      const response=await fetch(new URL('output/'+track.name+'.flv',root),{signal:abort.signal,credentials:'same-origin',redirect:'error'});
      if(!response.ok||!response.body)throw Error('Screen share HTTP '+response.status);
      const size=response.headers.get('content-encoding')?0:Number(response.headers.get('content-length'))||0;
      reader=response.body.getReader();
      const file={pages:[],tags:[],archived:0,size:0,complete:false,allowEmpty};
      while(true){
        const {value,done}=await reader.read();
        if(abort.signal.aborted)throw Error('Screen download cancelled');
        if(done)break;
        clearTimeout(timer);timer=setTimeout(expire,60000);
        if(size&&file.size+value.length>size)throw Error('Screen share length mismatch');
        // Account for bytes even if validation fails after this chunk. The
        // playback cache can then discard the entire partial file cleanly.
        const before=file.size;
        try{append(file,value,size);}
        finally{onChunk(file,file.size-before,size);}
      }
      if(size&&size!==file.size)throw Error('Screen share length mismatch');
      file.complete=true;append(file,new Uint8Array(0),size);
      return file;
    }catch(error){
      await reader?.cancel().catch(()=>{});
      if(abort.signal.reason==='timeout')throw Error('Screen download timed out');
      throw error;
    }finally{clearTimeout(timer);}
  }
  async function* framesForExport(track,signal,progress,cached){
    const abort=new AbortController(),cancel=()=>abort.abort();
    const check=()=>{if(signal.aborted)throw new DOMException('Cancelled','AbortError');};
    check();signal.addEventListener('abort',cancel,{once:true});
    try{
      const file=cached?.complete?cached:await readTrack(track,abort,{
        allowEmpty:true,onChunk:(f,n,size)=>progress?.(size?f.size/size:0)
      });
      const source={file};
      let next=0;
      for(const span of track.spans||[track]){
        if(!file.tags.length)break;
        // A VP6 interframe can only be decoded from its preceding keyframe.
        // Skip entire unused groups, including the prefix of a long share.
        const first=frameAt(file.tags,(span.start-track.start)*1000);
        next=Math.max(next,file.tags[first].keyIndex);
        while(next<file.tags.length){
          check();
          const tag=file.tags[next];
          if(track.start+tag.time/1000>=span.end)break;
          next++;
          yield {time:tag.time,key:tag.key,bytes:new Uint8Array(await packet(source,tag))};
        }
      }
    }catch(error){check();throw error;}
    finally{signal.removeEventListener('abort',cancel);}
  }
  // Only needed for cuts inside a dependent VP6 frame sequence. Keep the
  // export decoder independent of playback and never queue a whole movie.
  async function* decodedFrames(packets,signal){
    if(signal.aborted)throw new DOMException('Cancelled','AbortError');
    const worker=decoderWorker();
    let done,fail,timer,images=[];
    const cancel=()=>fail?.(new DOMException('Cancelled','AbortError'));
    function response(send){
      return new Promise((resolve,reject)=>{
        done=resolve;fail=reject;
        timer=setTimeout(()=>reject(Error('زمان پاسخ پردازشگر تصویر تمام شد')),10000);
        send?.();
      }).finally(()=>{clearTimeout(timer);done=fail=undefined;});
    }
    worker.onerror=()=>fail?.(Error('پردازش تصویر برای خروجی فشرده ممکن نشد'));
    worker.onmessage=({data})=>{
      if(data.method==='ready')openDecoder(worker);
      else if(data.method==='open'){
        if(data.returnValue>=0)done?.();else fail?.(Error('رمزگشای تصویر آماده نشد'));
      }else if(data.method==='decode'){
        if(data.imgData?.data?.byteLength)images.push({time:data.timeStamp,img:data.imgData});
        else done?.();
      }
    };
    signal.addEventListener('abort',cancel,{once:true});
    try{
      await response();
      for await(const packet of packets){
        if(signal.aborted)throw new DOMException('Cancelled','AbortError');
        await response(()=>decodePacket(worker,packet.bytes.buffer,packet.time,packet.key));
        for(const image of images)yield {time:Number.isFinite(image.time)?image.time:packet.time,img:image.img};
        images=[];
      }
    }finally{signal.removeEventListener('abort',cancel);worker.terminate();}
  }
  function frameAt(tags,time){
    let lo=0,hi=tags.length;
    while(lo<hi){
      const mid=(lo+hi)>>1;
      if(tags[mid].time<=time)lo=mid+1;else hi=mid;
    }
    return Math.max(0,lo-1);
  }
  function findCanvas(){
    const canvases=document.querySelectorAll('[id^=connectPod]:is([data-vp-pod=share],:has([class*=shareContent])) canvas');
    const candidates=[];
    for(const canvas of canvases){
      if(!canvas.getClientRects().length)continue;
      if(canvas.matches?.('[class*=screenCanvas], [class*=screenShareLoader] canvas')){candidates.push(canvas);continue;}
      const key=Object.keys(canvas).find(name=>/^__react(InternalInstance|Fiber)\$/.test(name));
      for(let f=key?canvas[key]:null,depth=0;f&&depth<12;f=f.return,depth++){
        const view=f.stateNode;
        if(view?.refs?.videoElement===canvas&&view.props?.netStream){candidates.push(canvas);break;}
      }
    }
    if(candidates.length)return candidates.length===1?candidates[0]:null;
    // A paused seek can leave Adobe's Share pod showing a status screen
    // without a canvas. The indexed screen stream can still render there.
    const screens=[...document.querySelectorAll('[class^=shareContent--]:has([class*=screenShareLoader])')].filter(el=>el.getClientRects().length);
    return screens.length===1?screens[0]:null;
  }
  function create(controller){
    const files=new Map(),failed=new Set();
    let tracks=[],lastIndex,indexLength=-1,stream,session,overlay,shown,bytesInCache=0,alive=true;
    const requests=new Map();
    let lastFailure='';
    function hide(){if(overlay)overlay.hidden=true;shown=undefined;}
    function stopSession(){
      if(session){clearTimeout(session.timer);session.worker?.terminate();session=undefined;}
    }
    function switchStream(next){
      if(stream?.name===next?.name)return;
      stopSession();hide();
      // Repeated jumps can cross a stream boundary many times in one second.
      // Retain at most one other in-flight fetch for a short return trip.
      const others=[...requests].filter(([name])=>name!==next?.name);
      for(const [name,request] of requests){
        clearTimeout(request.retire);
        if(name===next?.name)continue;
        const cancel=()=>{
          if(requests.get(name)!==request||name===stream?.name)return;
          request.abort();requests.delete(name);drop(name);
        };
        if(name!==others.at(-1)?.[0]){request.abort();requests.delete(name);drop(name);}
        else request.retire=setTimeout(cancel,1500);
      }
      stream=next;evict();
    }
    function drop(name){
      const file=files.get(name);
      if(file){bytesInCache-=file.size;files.delete(name);}
    }
    function evict(){
      if(bytesInCache<=maximumCache)return;
      // Archived Blob pages need not be resident on the JS heap. Count the
      // hot tail against the memory budget, and bound total storage separately.
      let hot=bytesInCache;
      for(const file of files.values())hot-=file.archived*pageSize;
      for(const [name,file] of files){
        if(hot<=maximumCache&&bytesInCache<=maximumArchive)break;
        if(name===stream?.name||requests.has(name))continue;
        hot-=file.size-file.archived*pageSize;
        drop(name);
      }
    }
    function load(track){
      const abort=new AbortController();
      requests.set(track.name,abort);
      readTrack(track,abort,{onChunk(file,n){
        if(!alive||abort.signal.aborted)throw Error('Screen download cancelled');
        files.set(track.name,file);bytesInCache+=n;evict();
      }}).catch(error=>{
        if(alive&&requests.get(track.name)===abort){
          drop(track.name);
          // A background transfer from the previous share must never tear
          // down the active decoder if it times out or has an empty stream.
          if(stream?.name!==track.name)return;
          stopSession();hide();failed.add(track.name);
          lastFailure=abort.signal.reason==='timeout'?'Screen download timed out':error.message;
        }
      }).finally(()=>{
        clearTimeout(abort.retire);
        if(requests.get(track.name)===abort)requests.delete(track.name);
        evict();
      });
    }
    function draw(frame,target){
      const rect=target.getBoundingClientRect();
      if(!rect.width||!rect.height)return;
      if(!overlay){
        overlay=document.createElement('canvas');overlay.id='vp-screen-video';
        overlay.setAttribute('aria-hidden','true');
        document.body.append(overlay);
      }
      overlay.style.left=rect.left+'px';overlay.style.top=rect.top+'px';
      overlay.style.width=rect.width+'px';overlay.style.height=rect.height+'px';overlay.hidden=false;
      if(shown===frame)return;
      if(overlay.width!==frame.img.width)overlay.width=frame.img.width;
      if(overlay.height!==frame.img.height)overlay.height=frame.img.height;
      overlay.getContext('2d',{alpha:false}).putImageData(frame.img,0,0);
      shown=frame;
    }
    function existingFrame(s,index){
      return s?.processed>=index?s.frames.findLast(frame=>frame.index<=index):undefined;
    }
    function startDecoder(file,index,rate){
      stopSession();
      const currentKey=file.tags[index].keyIndex;
      const key=currentKey>0&&index-currentKey<3?file.tags[currentKey-1].keyIndex:currentKey;
      const s={file,frames:[],size:0,limit:frameBudget(rate),base:key,processed:key-1,next:key,goal:index,requested:index,busy:false,opened:false};
      session=s;
      const failedDecoder=error=>{
        if(session!==s)return;
        failed.add(stream.name);lastFailure=error;stopSession();hide();
      };
      try{
        s.worker=decoderWorker();
        s.timer=setTimeout(()=>failedDecoder('Screen decoder did not initialize'),5000);
        s.worker.onerror=()=>failedDecoder('Screen decoder could not load');
        s.worker.onmessage=({data})=>{
          if(session!==s)return;
          if(data.method==='ready'){
            openDecoder(s.worker);
          }else if(data.method==='open'){
            clearTimeout(s.timer);
            if(!(data.returnValue>=0)){failedDecoder('Screen decoder could not open');return;}
            s.opened=true;pump(s);
          }else if(data.method==='decode'&&data.imgData?.data?.byteLength){
            // This worker sends a frame and a separate completion message
            // for the same packet. Only completion requests the next packet.
            const time=Number.isFinite(data.timeStamp)?data.timeStamp:s.file.tags[s.next-1].time;
            const frame={index:frameAt(s.file.tags,time),time,img:data.imgData};
            s.frames.push(frame);s.size+=frame.img.data.byteLength;
            trim(s);
          }else if(data.method==='decode'&&s.busy){
            clearTimeout(s.timer);
            s.busy=false;s.processed=s.next-1;
            pump(s);
          }
        };
        s.fail=failedDecoder;
      }catch(error){failedDecoder(error.message);}
      return s;
    }
    function trim(s,reserve=0){
      // Discard history first. Dropping the NEXT frame when a large image
      // fills the cache makes the decoder outrun its own display cursor.
      while(s.frames.length>1&&s.size+reserve>s.limit&&s.frames[1].index<=s.requested)
        s.size-=s.frames.shift().img.data.byteLength;
    }
    async function pump(s){
      if(session!==s||!s.opened||s.busy||s.next>s.goal||s.next>=s.file.tags.length)return;
      const last=s.frames.at(-1);
      if(last)trim(s,last.img.data.byteLength);
      if(last&&last.index>s.requested&&s.size+last.img.data.byteLength>s.limit)return;
      const tag=s.file.tags[s.next++];
      s.busy=true;
      try{
        const buffer=await packet(s,tag);
        if(session!==s)return;
        s.timer=setTimeout(()=>s.fail('Screen frame did not decode'),4000);
        decodePacket(s.worker,buffer,tag.time,tag.key);
      }catch(error){s.fail(error.message);}
    }
    function ready(time,{wait=false,rate=1,continuous=false}={}){
      const index=controller.playbackMgr?.indexInfo;
      if(lastIndex!==index||indexLength!==index?.length){
        lastIndex=index;indexLength=index?.length;tracks=screenTracks(index,controller.getRecordingStopTime());
      }
      const live=tracks.filter(track=>time>=track.start&&time<track.end);
      const track=live.length===1?live[0]:null;
      switchStream(track);
      if(!track||failed.has(track.name)){hide();return null;}
      const visible=findCanvas();
      const file=files.get(track.name);
      if(!file?.tags.length){
        if(!requests.has(track.name))load(track);
        return wait&&visible?false:null;
      }
      if(!visible){hide();return null;}
      files.delete(track.name);files.set(track.name,file);
      const offset=(time-track.start)*1000;
      if(!file.complete&&offset>file.tags.at(-1).time)return wait?false:null;
      const desired=frameAt(file.tags,offset);
      let s=session,frame=existingFrame(s,desired);
      if(!s||(!frame&&(desired<s.base||desired<s.requested&&s.processed>=desired||
        desired-s.requested>20&&file.tags[desired].keyIndex>s.next)))s=startDecoder(file,desired,rate);
      if(session!==s)return null;
      frame=existingFrame(s,desired);
      const fast=rate>=5;
      s.limit=frameBudget(rate);
      s.requested=desired;trim(s);
      // The decoder reports its output timestamp separately. Acknowledging an
      // encoded packet at the target does not mean that target was displayed.
      const current=frame&&file.tags[desired].time-frame.time<=500;
      const ahead=fast?400:120;
      s.goal=Math.min(desired+(fast?32:12),Math.max(desired+(current?2:8),frameAt(file.tags,offset+rate*ahead)));
      pump(s);
      if(!continuous||!fast)s.refill=undefined;
      if(continuous&&fast){
        // Never relax a seek or a network hold. During uninterrupted play a
        // single late decode may use the most recent image for up to 60 ms.
        const latest=s.frames.at(-1);
        if(!current&&s.processed<desired&&s.refill===undefined){
          const missing=file.tags[s.processed+1];
          if(shown&&latest&&latest.index===s.processed&&missing&&offset-missing.time<=60*rate){
            draw(latest,visible);return true;
          }
          // On sustained overload refill once instead of repeatedly stopping
          // audio for one tick. Only wait for packets already in the cache.
          const count=latest?Math.max(0,Math.floor(s.limit/latest.img.data.byteLength)-1):0;
          s.refill=Math.min(s.goal,desired+count,frameAt(file.tags,offset+rate*240));
        }
        if(current&&s.refill!==undefined){
          if(s.processed<s.refill&&s.busy){draw(frame,visible);return false;}
          s.refill=undefined;
        }
      }
      if(current){draw(frame,visible);return true;}
      // Some packets do not produce an image, especially at a keyframe.
      // Use the nearest available successor before backpressure stops decode.
      const next=s.frames.find(f=>f.index>desired);
      if(next&&s.processed>=desired){draw(next,visible);return true;}
      const last=Math.min(s.goal,file.tags.length-1);
      if(s.processed>=last&&!s.busy&&(file.complete||last===s.goal)){
        if(frame&&last===file.tags.length-1){draw(frame,visible);return true;}
        failed.add(track.name);lastFailure='Screen decoder did not reach the requested time';stopSession();hide();return null;
      }
      return false;
    }
    return {ready,framesForExport:(track,signal,progress)=>framesForExport(track,signal,progress,files.get(track.name)),
      get status(){return {stream:stream?.name,cacheBytes:bytesInCache,frame:shown?.index,
      decodedBytes:session?.size||0,frameBudget:session?.limit||0,bufferedFrames:session?.frames.filter(f=>f.index>session.requested).length||0,
      videoTime:shown&&stream.start+shown.time/1000,error:stream&&failed.has(stream.name)?lastFailure:''};},
      destroy(){alive=false;stopSession();for(const abort of requests.values()){clearTimeout(abort.retire);abort.abort();}requests.clear();files.clear();overlay?.remove();}};
  }
  window.VadanaScreenVideo={create,screenTracks,videoTags,frameAt,framesForExport,decodedFrames};
})();
