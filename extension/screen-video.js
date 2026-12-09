/* Render the recording's Share stream from the same clock as its audio. */
(() => {
  'use strict';
  const maximumFile=64*1024*1024,maximumCache=80*1024*1024,maximumFrames=48*1024*1024;
  const decoderAsset='9bbc34af50140deed9e9.worker.js';

  function screenTracks(index,end){
    const active=new Map(),tracks=[];
    for(const entry of index||[]){
      if(entry?.[0]?.name!=='StreamManagerId_Mainstream')continue;
      const time=entry[0].time/1000;
      if(!Number.isFinite(time))continue;
      for(const value of Object.values(entry[2]||{})){
        if(value?.streamType!=='screenshare')continue;
        const name=String(value.streamName||'').replace(/^\/+/, '');
        if(!/^[a-z\d_-]+$/i.test(name))continue;
        const previous=active.get(value.streamId);
        if(entry[1]==='streamRemoved'){
          if(previous?.name===name){previous.end=Math.min(end,time);active.delete(value.streamId);}
        }else if(entry[1]==='streamAdded'){
          if(previous)previous.end=Math.min(end,time);
          const track={name,start:Number.isFinite(value.startTime)?value.startTime/1000:time,end};
          tracks.push(track);active.set(value.streamId,track);
        }
      }
    }
    return tracks;
  }
  function videoTags(bytes){
    if(bytes.length<13||bytes[0]!==70||bytes[1]!==76||bytes[2]!==86)throw Error('Invalid screen-share FLV');
    let at=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(5)+4;
    const tags=[];
    let keyIndex=0;
    for(;at+15<=bytes.length;){
      const length=(bytes[at+1]<<16)|(bytes[at+2]<<8)|bytes[at+3];
      if(at+15+length>bytes.length)throw Error('Truncated screen-share FLV');
      if(bytes[at]===9&&length>1){
        const offset=at+11,header=bytes[offset];
        if((header&15)!==4)throw Error('Unsupported screen-share codec');
        const time=bytes[at+7]*0x1000000+(bytes[at+4]<<16)+(bytes[at+5]<<8)+bytes[at+6];
        if(time<(tags.at(-1)?.time??0))throw Error('Non-monotonic screen-share timestamps');
        const key=(header>>4)===1;
        if(key)keyIndex=tags.length;
        tags.push({offset,length,time,key,keyIndex});
      }
      at+=15+length;
    }
    if(!tags[0]?.key)throw Error('Missing screen-share keyframe');
    return tags;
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
    let tracks=[],indexLength=-1,stream,session,overlay,shown,bytesInCache=0,alive=true;
    const requests=new Map();
    let lastFailure='';
    function hide(){if(overlay)overlay.hidden=true;shown=undefined;}
    function stopSession(){
      if(session){clearTimeout(session.timer);session.worker?.terminate();session=undefined;}
    }
    function switchStream(next){
      if(stream?.name===next?.name)return;
      stopSession();hide();
      for(const [name,request] of requests)if(name!==next?.name){request.abort();requests.delete(name);}
      stream=next;
    }
    function evict(){
      for(const [name,file] of files){
        if(bytesInCache<=maximumCache)break;
        if(name!==stream?.name){files.delete(name);bytesInCache-=file.bytes.length;}
      }
    }
    function load(track){
      const abort=new AbortController();
      requests.set(track.name,abort);
      const timer=setTimeout(()=>abort.abort('timeout'),60000);
      (async()=>{
        const root=new URL(window.parent.location.href);
        if(root.origin!==location.origin||!/^\/[a-z\d_-]+\/$/i.test(root.pathname))throw Error('Invalid recording origin');
        const response=await fetch(new URL('output/'+track.name+'.flv',root),{signal:abort.signal,credentials:'same-origin'});
        if(!response.ok||!response.body)throw Error('Screen share HTTP '+response.status);
        const size=Number(response.headers.get('content-length'));
        const reader=response.body.getReader(),chunks=[];
        const known=size>0&&size<=maximumFile?new Uint8Array(size):null;
        let length=0;
        try{
          if(size>maximumFile)throw Error('Screen share exceeds memory limit');
          while(true){
            const {value,done}=await reader.read();
            if(done)break;
            if(length+value.length>maximumFile)throw Error('Screen share exceeds memory limit');
            if(known&&length+value.length>known.length)throw Error('Screen share length mismatch');
            if(known)known.set(value,length);else chunks.push(value);
            length+=value.length;
          }
        }catch(error){await reader.cancel().catch(()=>{});throw error;}
        if(!alive||abort.signal.aborted)return;
        const bytes=known?.subarray(0,length)??new Uint8Array(length);
        if(!known){
          let offset=0;
          for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
        }
        const file={bytes,tags:videoTags(bytes)};
        files.set(track.name,file);bytesInCache+=bytes.length;evict();
      })().catch(error=>{
        if(alive&&(!abort.signal.aborted||abort.signal.reason==='timeout')){failed.add(track.name);lastFailure=error.message;}
      }).finally(()=>{
        clearTimeout(timer);
        if(requests.get(track.name)===abort)requests.delete(track.name);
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
      overlay.width=frame.img.width;overlay.height=frame.img.height;
      overlay.getContext('2d',{alpha:false}).putImageData(frame.img,0,0);
      shown=frame;
    }
    function existingFrame(s,index){
      return s?.processed>=index?s.frames.findLast(frame=>frame.index<=index):undefined;
    }
    function startDecoder(file,index){
      stopSession();
      const currentKey=file.tags[index].keyIndex;
      const key=currentKey>0&&index-currentKey<3?file.tags[currentKey-1].keyIndex:currentKey;
      const s={file,frames:[],size:0,base:key,processed:key-1,next:key,goal:index,requested:index,busy:false,opened:false};
      session=s;
      const failedDecoder=error=>{
        if(session!==s)return;
        failed.add(stream.name);lastFailure=error;stopSession();hide();
      };
      try{
        s.worker=new Worker(new URL(decoderAsset,location.href));
        s.timer=setTimeout(()=>failedDecoder('Screen decoder did not initialize'),5000);
        s.worker.onerror=()=>failedDecoder('Screen decoder could not load');
        s.worker.onmessage=({data})=>{
          if(session!==s)return;
          if(data.method==='ready'){
            s.worker.postMessage({method:'open',resolution:{width:320,height:240},useCreateImageBitmapAPI:false});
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
            while(s.frames.length>1&&s.size>maximumFrames){
              const current=existingFrame(s,s.requested);
              s.size-=s.frames.splice(s.frames[0]===current?1:0,1)[0].img.data.byteLength;
            }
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
    function pump(s){
      if(session!==s||!s.opened||s.busy||s.next>s.goal||s.next>=s.file.tags.length)return;
      const tag=s.file.tags[s.next++];
      const buffer=s.file.bytes.slice(tag.offset,tag.offset+tag.length).buffer;
      s.busy=true;
      s.timer=setTimeout(()=>s.fail('Screen frame did not decode'),4000);
      s.worker.postMessage({method:'decode',videoBuffer:{buffer,timeStamp:tag.time},isKeyFrame:tag.key},[buffer]);
    }
    function ready(time,{wait=false,rate=1}={}){
      const index=controller.playbackMgr?.indexInfo;
      if(indexLength!==index?.length){indexLength=index?.length;tracks=screenTracks(index,controller.getRecordingStopTime());}
      const live=tracks.filter(track=>time>=track.start&&time<track.end);
      const track=live.length===1?live[0]:null;
      switchStream(track);
      if(!track||failed.has(track.name)){hide();return null;}
      const visible=findCanvas();
      const file=files.get(track.name);
      if(!file){
        if(!requests.has(track.name))load(track);
        return wait&&visible?false:null;
      }
      if(!visible){hide();return null;}
      files.delete(track.name);files.set(track.name,file);
      const offset=(time-track.start)*1000;
      const desired=frameAt(file.tags,offset);
      let s=session,frame=existingFrame(s,desired);
      if(!s||(!frame&&(desired<s.base||s.processed>desired+3||
        desired-s.requested>20&&file.tags[desired].keyIndex>s.next)))s=startDecoder(file,desired);
      if(session!==s)return null;
      frame=existingFrame(s,desired);
      s.requested=desired;
      // The decoder reports its output timestamp separately. Acknowledging an
      // encoded packet at the target does not mean that target was displayed.
      const current=frame&&file.tags[desired].time-frame.time<=500;
      s.goal=Math.min(desired+(current?3:12),Math.max(desired+(current?2:8),frameAt(file.tags,offset+Math.max(500,rate*500))));
      pump(s);
      if(current){draw(frame,visible);return true;}
      // A stream may not publish an image for its first encoded packet.
      if(desired<3&&s.processed>=Math.min(s.goal,desired+2)&&s.frames.length){draw(s.frames[0],visible);return true;}
      const last=Math.min(s.goal,file.tags.length-1);
      if(s.processed>=last&&!s.busy){
        if(frame&&last===file.tags.length-1){draw(frame,visible);return true;}
        failed.add(track.name);lastFailure='Screen decoder did not reach the requested time';stopSession();hide();return null;
      }
      return false;
    }
    return {ready,get status(){return {stream:stream?.name,cacheBytes:bytesInCache,frame:shown?.index,
      videoTime:shown&&stream.start+shown.time/1000,error:stream&&failed.has(stream.name)?lastFailure:''};},
      destroy(){alive=false;stopSession();for(const abort of requests.values())abort.abort();requests.clear();files.clear();overlay?.remove();}};
  }
  window.VadanaScreenVideo={create,screenTracks,videoTags,frameAt};
})();
