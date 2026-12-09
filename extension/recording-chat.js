/* All messages come from this recording's already-authorized pod event queues.
   Event timestamps, never wall-clock message.when values, drive the view. */
(() => {
  'use strict';
  const asArray=value=>Array.isArray(value)?value:value&&typeof value==='object'?Object.keys(value).filter(k=>/^\d+$/.test(k)).sort((a,b)=>a-b).map(k=>value[k]):[];
  function collect(controller) {
    const result=[],seen=new Set();let loading=false,sources=0;
    const handlers=Object.values(controller.podStreamHandlerFactory?.podPlaybackTable||{});
    for(const handler of handlers){
      const q=handler.psc?.eventQ;
      if(!q||(!/chat/i.test(handler.podStreamName||'')&&!asArray(q).some(e=>/^(sendMessage|setHistory)\d*$/.test(e.eventName||''))))continue;
      sources++;loading ||= !!handler.psc.eventQBuffering||!!handler.brokenData;
      const events=asArray(q),source=handler.podStreamName||String(sources);
      for(let i=0;i<events.length;i++){
        const event=events[i],name=event.eventName||'',message=event.params?.[0];
        if(!/^sendMessage\d*$/.test(name)||!message||typeof message.text!=='string')continue;
        const time=Number.isFinite(event.time)&&event.time>=0?event.time/1000:null;
        const key=source+':'+(event.id??i)+':'+String(event.time)+':'+name;
        if(seen.has(key))continue;seen.add(key);
        result.push({key,time,sender:String(message.fromName||''),text:message.text,order:result.length});
      }
      // The initial history can contain pre-recording messages with no valid
      // recording timestamp. Keep them readable, but never invent a seek time.
      const history=events.find(e=>/^setHistory\d*$/.test(e.eventName||'')&&asArray(e.params?.[0]).length);
      if(history)for(const [i,message]of asArray(history.params[0]).entries()){
        if(!message||typeof message.text!=='string')continue;
        const key=source+':history:'+(history.id??'initial')+':'+i;
        result.push({key,time:null,sender:String(message.fromName||''),text:message.text,order:result.length});
      }
    }
    result.sort((a,b)=>(a.time??-1)-(b.time??-1)||a.order-b.order);
    return {messages:result,loading:loading||!sources};
  }
  function stateAt(messages,time){
    let latest=-Infinity;
    for(const m of messages)if(m.time!==null&&m.time<=time+.001)latest=Math.max(latest,m.time);
    return messages.map(m=>m.time===null?'unknown':m.time>time+.001?'future':m.time===latest?'current':'past');
  }
  function format(time){const n=Math.max(0,Math.floor(time));return [n/3600|0,(n%3600)/60|0,n%60].map(v=>String(v).padStart(2,'0')).join(':');}
  function create({controller:c,seek}){
    let nativeArea,podRoot,host,area,followButton,status,rows=[],messages=[],signature='',following=true,currentKey='',dead=false,resizeObserver;
    let nativeTop=34,autoUntil=0,notice='',noticeUntil=0,loading=true;
    const getTime=()=>Number(c.currentTime)||0;
    function center(){
      if(!area)return;
      const current=rows.filter(r=>r.dataset.chatState==='current');
      if(!current.length)return;
      const first=current[0].getBoundingClientRect(),last=current.at(-1).getBoundingClientRect(),bounds=area.getBoundingClientRect();
      autoUntil=performance.now()+150;
      area.scrollTo({top:Math.max(0,area.scrollTop+(first.top+last.bottom)/2-(bounds.top+bounds.bottom)/2),behavior:'instant'});
    }
    function setFollowing(value,scroll=false){following=value;if(followButton){followButton.setAttribute('aria-pressed',String(value));followButton.textContent=value?'دنبال‌کردن پیام جاری فعال است':'برگشت به پیام جاری';}if(value&&scroll)center();}
    function manual(event){
      if(event.type==='keydown'&&!['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))return;
      if(event.type==='keydown'&&event.target.closest('button,input'))return;
      setFollowing(false);
    }
    function scroll(){if(performance.now()>autoUntil)setFollowing(false);}
    function padding(){
      if(!area)return;const pads=area.querySelectorAll('.vp-chat-pad');
      if(pads.length!==2)return;
      pads[0].style.height=Math.max(0,(area.clientHeight-(rows[0]?.getBoundingClientRect().height||0))/2)+'px';
      pads[1].style.height=Math.max(0,(area.clientHeight-(rows.at(-1)?.getBoundingClientRect().height||0))/2)+'px';
    }
    function updateState(force=false){
      const states=stateAt(messages,getTime()),next=[];
      rows.forEach((row,i)=>{if(row.dataset.chatState!==states[i])row.dataset.chatState=states[i];if(states[i]==='current')next.push(messages[i].key);});
      const key=next.join('|');if(key!==currentKey||force){currentKey=key;if(following)center();}
      if(status){const text=performance.now()<noticeUntil?notice:loading?'در حال دریافت پیام‌ها…':`${messages.length.toLocaleString('fa-IR')} پیام از کل ضبط`;
        if(status.textContent!==text)status.textContent=text;}
    }
    function jump(message){
      if(message.time===null)return;
      noticeUntil=0;
      const destination=seek(message.time);setFollowing(true);
      if(destination?.adjusted){notice=destination.ended?'پس از این پیام بخش مجازی نیست؛ در پایان آخرین بخش مجاز مکث شد.':'زمان پیام در بخش حذف‌شده است؛ پرش به '+format(destination.target-(c.getRecordingStartTime?.()||0))+'، اولین بخش مجاز بعدی.';noticeUntil=performance.now()+7000;}
      updateState(true);
    }
    function render(next){
      messages=next;rows=[];const fragment=document.createDocumentFragment();
      const head=document.createElement('div');head.className='vp-chat-pad';head.setAttribute('aria-hidden','true');fragment.append(head);
      for(const message of messages){
        const row=document.createElement('article');row.dataset.vpChatMessage='';row.dataset.chatKey=message.key;row.dir='auto';row.className='vp-recording-message';
        const heading=document.createElement('div');heading.className='vp-recording-message-heading';
        const sender=document.createElement('strong');sender.textContent=message.sender;heading.append(sender);
        const time=document.createElement('button');time.type='button';time.className='vp-chat-time';time.dir='ltr';time.disabled=message.time===null;
        time.textContent=message.time===null?'زمان نامشخص':format(message.time-(c.getRecordingStartTime?.()||0));
        time.setAttribute('aria-label',message.time===null?'پیام بدون زمان معتبر':'رفتن به زمان '+time.textContent+'؛ '+message.sender);time.addEventListener('click',()=>jump(message));heading.append(time);
        const text=document.createElement('div');text.className='vp-recording-message-text';text.textContent=message.text;
        row.append(heading,text);fragment.append(row);rows.push(row);
      }
      const foot=document.createElement('div');foot.className='vp-chat-pad';foot.setAttribute('aria-hidden','true');fragment.append(foot);area.replaceChildren(fragment);
      padding();updateState(true);
    }
    function detach(){
      resizeObserver?.disconnect();nativeArea?.classList.remove('vp-native-chat-hidden');host?.remove();host=area=status=followButton=nativeArea=podRoot=undefined;rows=[];signature='';currentKey='';
    }
    function mount(pod){
      detach();podRoot=pod;nativeArea=pod.querySelector('#chatContentArea');nativeTop=pod.querySelector('#chatTabBar')?.getBoundingClientRect().height||34;nativeArea?.classList.add('vp-native-chat-hidden');
      host=document.createElement('section');host.id='vp-recording-chat';host.setAttribute('aria-label','تمام پیام‌های ضبط');host.style.top=nativeTop+'px';
      const tools=document.createElement('div');tools.className='vp-chat-follow-tools';tools.dir='rtl';
      followButton=document.createElement('button');followButton.type='button';followButton.addEventListener('click',()=>setFollowing(true,true));
      status=document.createElement('span');status.setAttribute('role','status');status.setAttribute('aria-live','polite');tools.append(followButton,status);
      area=document.createElement('div');area.id='vp-recording-chat-scroll';area.tabIndex=0;area.setAttribute('aria-label','پیام‌های کامل کلاس');
      for(const event of ['wheel','touchstart','pointerdown','keydown'])area.addEventListener(event,manual,{passive:true});area.addEventListener('scroll',scroll,{passive:true});
      // Keep native pod drag/selection handlers from cancelling text selection.
      // Default browser selection/copy stays intact; controls still receive clicks.
      for(const event of ['pointerdown','mousedown','selectstart','copy'])area.addEventListener(event,e=>{
        if(e.target.closest('.vp-recording-message')&&!e.target.closest('button'))e.stopPropagation();
      });
      host.append(tools,area);pod.append(host);setFollowing(following);
      if(typeof ResizeObserver==='function'){resizeObserver=new ResizeObserver(()=>{padding();if(following)center();});resizeObserver.observe(area);}
    }
    function sync(){
      if(dead)return;const next=document.querySelector('#chatPod');if(!next){if(host)detach();return;}
      if(next!==podRoot||!host?.isConnected)mount(next);
      const received=next.querySelector('#chatContentArea');if(received){nativeArea=received;if(!nativeArea.classList.contains('vp-native-chat-hidden'))nativeArea.classList.add('vp-native-chat-hidden');}
      const model=collect(c);loading=model.loading;
      const value=JSON.stringify(model.messages);if(value!==signature){signature=value;render(model.messages);}else updateState();
    }
    const timer=setInterval(sync,100);
    return {sync,getArea:()=>area,pauseFollowing:()=>setFollowing(false),scrollEdge(end){setFollowing(false);autoUntil=performance.now()+150;area?.scrollTo({top:end?area.scrollHeight:0,behavior:'instant'});},
      get status(){return {count:messages.length,future:rows.filter(r=>r.dataset.chatState==='future').length,current:rows.filter(r=>r.dataset.chatState==='current').length,following,loading};},
      destroy(){dead=true;clearInterval(timer);detach();messages=[];}};
  }
  window.VadanaRecordingChat={collect,stateAt,format,create};
})();
