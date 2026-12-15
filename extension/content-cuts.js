/* Reversible view of original-time intervals. The recording is never edited. */
(() => {
  'use strict';
  const labels={content:'صدا یا تصویر',audio:'فقط بخش‌های صدا‌دار',picture:'فقط بخش‌های تصویر‌دار'};
  function build(raw,mode,deleted=[]) {
    if(!raw.length||raw.some(s=>s.kind==='unknown'))return {ready:false,segments:[],duration:0};
    let offset=0;const segments=[];
    for(const s of raw){
      if(!(mode==='content'?(s.audio||s.video):mode==='audio'?s.audio:mode==='picture'?s.video:true))continue;
      let pieces=[{...s}];
      for(const d of deleted){const a=+d.editBegin,b=+d.editEnd;if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)continue;
        pieces=pieces.flatMap(p=>b<=p.start||a>=p.end?[p]:[{...p,end:Math.min(a,p.end)},{...p,start:Math.max(b,p.start)}].filter(p=>p.end>p.start));}
      for(const p of pieces){segments.push({...p,offset});offset+=p.end-p.start;}
    }
    return {ready:true,segments,duration:offset};
  }
  function virtual(plan,time){let result=0;for(const s of plan.segments){if(time<s.start)return s.offset;if(time<s.end)return s.offset+time-s.start;result=s.offset+s.end-s.start;}return result;}
  // Capture an immutable-by-value selection when a download starts. Adjacent
  // audio/picture rows share one cut and one output clock.
  function exportPlan(raw,mode,deleted){
    if(!Object.hasOwn(labels,mode))throw Error('نوع بازه‌های دانلود مشخص نیست');
    const plan=build(raw,mode,deleted);
    if(!plan.ready)throw Error('اطلاعات نوار ضبط هنوز کامل نیست');
    if(!plan.duration)throw Error('بازه‌ای با این نوع محتوا پیدا نشد');
    const segments=[];
    for(const {start,end,offset}of plan.segments){
      const last=segments.at(-1);
      if(last?.end===start)last.end=end;
      else segments.push({start,end,offset});
    }
    return {segments,duration:plan.duration,mode};
  }
  function original(plan,time){const t=Math.max(0,Math.min(plan.duration,time));for(const s of plan.segments)if(t<s.offset+s.end-s.start)return s.start+t-s.offset;return plan.segments.at(-1)?.end;}
  function format(t){
    const n=Math.max(0,Math.floor(t));
    return [n/3600|0,(n%3600)/60|0,n%60].map(n=>String(n).padStart(2,'0')).join(':');
  }
  function fullTime(c,time,useCurrent=true){
    const start=c.playbackEditedStartTime??0;
    const origin=c.getRecordingStartTime?.()||0;
    const end=c.playbackEditedEndTime??(c.getRecordingStopTime()-origin);
    const elapsed=time===undefined?0:useCurrent&&time===c.currentTime&&typeof c.currentEditedTime==='function'?c.currentEditedTime():toNativeBackwardTime(c,time);
    return {elapsed:Math.max(0,elapsed-start),duration:end-start};
  }
  function preview(c,plan,mode,ratio){
    const fraction=Math.max(0,Math.min(1,ratio));
    if(!mode){
      const {duration}=fullTime(c),elapsed=duration*fraction;
      const target=plan.ready&&Math.abs(plan.duration-duration)<.01?original(plan,elapsed):undefined;
      return {full:format(elapsed),target};
    }
    const elapsed=plan.duration*fraction,target=original(plan,elapsed);
    return {compact:format(elapsed),full:format(fullTime(c,target).elapsed),target};
  }
  function destination(plan,mode,time){
    if(!mode||!plan.ready||!plan.segments.length)return {target:time,adjusted:false,ended:false};
    if(plan.segments.some(s=>time>=s.start&&time<s.end))return {target:time,adjusted:false,ended:false};
    const next=plan.segments.find(s=>s.start>=time);
    return next?{target:next.start,adjusted:true,ended:false}:{target:plan.segments.at(-1).end,adjusted:true,ended:true};
  }
  function toNativeBackwardTime(controller,time) {
    const edits=controller.editMgr;
    if(typeof edits?.virtualCurrentTimeUnopt==='function')return edits.virtualCurrentTimeUnopt(time);
    const start=Number(controller.getRecordingStartTime?.()??controller.recordingStartTime)||0;
    return Math.max(0,(edits?.virtualCurrentTime?.(time)??time)-start);
  }
  // The backward API receives edited seconds, but the media clock needs the
  // requested original time even if the native player still reports the old one.
  const dispatched=new WeakMap();
  function create({controller:c,getSegments,button,changed,getPlayback,paintCursor,getJumpSeconds}) {
    const storageKey='vadana-plus-cut-mode-v1';
    let mode=null,bar,panel,timeLabel,nativeTime,drag=false,dead=false,error='',plan={ready:false,segments:[],duration:0};
    try { const saved=localStorage.getItem(storageKey); if(['content','audio','picture'].includes(saved)) mode=saved; } catch {}
    const attrs=['role','aria-label','aria-valuemin','aria-valuemax','aria-valuenow','tabindex'];let nativeAttrs;
    function restoreAttrs(){if(bar&&nativeAttrs)for(const a of attrs){if(nativeAttrs[a]===null)bar.removeAttribute(a);else bar.setAttribute(a,nativeAttrs[a]);}}
    let compactValue,fullValue,pending,frame,task;
    function clearSeek(){
      if(frame!==undefined)cancelAnimationFrame(frame);
      if(task!==undefined)clearTimeout(task);
      frame=task=pending=undefined;
    }
    function settleSeek(){
      if(!pending||pending.queued)return;
      const audio=getPlayback?.();
      if(audio?.state!=='error'&&(c.isSeeking||c.isSeekingWait||c.smartPauseHandler?.isSmartPaused||
        audio?.mediaWaiting||audio?.visualWaiting||['preparing','seeking','reconnecting','buffering'].includes(audio?.state)))return;
      clearSeek();
    }
    function ratio(){
      const at=pending?.target??c.currentTime;
      if(mode)return virtual(plan,at)/plan.duration;
      const full=fullTime(c,at,!pending);
      return full.elapsed/full.duration;
    }
    function renderTimes(){
      if(!nativeTime)return;
      const show=!!mode||!!pending;
      nativeTime.classList.toggle('vp-native-time-hidden',show);
      timeLabel.hidden=!show;
      if(!show)return;
      const at=pending?.target??c.currentTime;
      const full=fullTime(c,at,!pending);
      const text=format(full.elapsed)+' / '+format(full.duration);
      const compact=mode?format(virtual(plan,at))+' / '+format(plan.duration):text;
      fullValue.parentElement.hidden=!mode;
      compactValue.parentElement.setAttribute('aria-label',mode?'زمان پخش فشرده':'زمان پخش');
      if(mode)bar.setAttribute('aria-valuenow',String(Math.round(virtual(plan,at))));
      if(compactValue.textContent!==compact)compactValue.textContent=compact;
      if(fullValue.textContent!==text)fullValue.textContent=text;
    }
    function refresh(){plan=build(getSegments(),mode,c.editMgr?.getEditList?.()||[]);return plan;}
    // Relative jumps belong to the visible timeline. Chat timestamps and
    // automatic gap skips already refer to the original recording.
    function seekBy(seconds){
      if(!Number.isFinite(seconds)||!seconds)return 0;
      const at=pending?.target??getPlayback?.()?.time??c.currentTime;
      refresh();
      if(mode&&(!plan.ready||!plan.duration))return;
      const from=mode?virtual(plan,at):at;
      const start=mode?0:c.getRecordingStartTime?.()||0;
      const end=mode?plan.duration:c.getRecordingStopTime();
      const to=Math.max(start,Math.min(end,from+seconds));
      if(to===from)return 0;
      const target=mode?original(plan,to):to;
      dispatchSeek(destination(plan,mode,target));
      return to-from;
    }
    function seek(time){
      if(!Number.isFinite(time))return;
      refresh();
      return dispatchSeek(destination(plan,mode,time));
    }
    function dispatchSeek(result){
      if(result.ended)c.pause(true);
      clearSeek();
      const request=pending={target:result.target,queued:true};
      const dispatch=()=>{
        if(dead||pending!==request||!request.queued)return;
        request.queued=false;
        if(frame!==undefined)cancelAnimationFrame(frame);
        clearTimeout(task);frame=task=undefined;
        dispatched.set(c,result.target);
        try{
          if(result.target<c.currentTime)c.backwardByTime(toNativeBackwardTime(c,result.target));
          else c.forwardByTime(result.target,true);
        }catch(e){
          clearSeek();renderTimes();paintCursor?.(ratio());throw e;
        }finally{dispatched.delete(c);}
      };
      // Paint both clocks and the marker before Adobe starts its blocking seek.
      // Coalesce jumps in a single frame and also work in throttled tabs.
      if(nativeTime&&typeof requestAnimationFrame==='function'){
        renderTimes();paintCursor?.(ratio());
        task=setTimeout(dispatch,80);
        frame=requestAnimationFrame(()=>{
          if(pending!==request||!request.queued)return;
          frame=undefined;clearTimeout(task);task=setTimeout(dispatch,0);
        });
      }else {dispatch();settleSeek();}
      return result;
    }
    function normalize(force=false){
      if(pending||!mode||!plan.segments.length||c.isSeeking||c.isSeekingWait||(!force&&c.playState!=='play'))return;
      const t=c.currentTime;if(plan.segments.some(s=>t>=s.start&&t<s.end-.001))return;
      const next=plan.segments.find(s=>s.start>t);
      if(next)seek(next.start);else {c.pause(true);if(t<plan.segments.at(-1).end-.01)seek(plan.segments.at(-1).end);}
    }
    function update(){
      if(dead)return;settleSeek();refresh();
      if(mode&&!plan.ready){mode=null;error='دادهٔ محتوای ضبط هنوز کامل نیست؛ نوار اصلی فعال شد';changed?.();}
      button.setAttribute('aria-pressed',String(!!mode));button.title=mode?'نوار فشرده: '+labels[mode]:'حذف بازه‌ها از نمایش نوار؛ فایل اصلی تغییر نمی‌کند';
      if(bar){bar.classList.toggle('vp-cut-active',!!mode);if(mode){bar.setAttribute('aria-label','نوار فشردهٔ '+labels[mode]);bar.setAttribute('role','slider');bar.tabIndex=0;bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax',String(Math.round(plan.duration)));}else restoreAttrs();}
      renderTimes();
      if(panel&&!panel.hidden){const result=panel.querySelector('[role=status]');const text=error||(!plan.ready?'در انتظار کامل‌شدن اطلاعات صدا و تصویر…':mode?'نوار فشرده فعال است؛ مدت '+format(plan.duration):'فایل اصلی تغییر نمی‌کند.');if(result.textContent!==text)result.textContent=text;panel.querySelector('[data-apply]').disabled=!plan.ready;}
      normalize();
    }
    function apply(value){
      const candidate=build(getSegments(),value,c.editMgr?.getEditList?.()||[]);
      if(value&&(!candidate.ready||!candidate.duration)){error=!candidate.ready?'اطلاعات ضبط کامل نیست':'بازه‌ای با این نوع محتوا پیدا نشد';update();return;}
      mode=value;plan=candidate;error='';try { if(mode)localStorage.setItem(storageKey,mode); else localStorage.removeItem(storageKey); } catch {} update();changed?.();normalize(true);
    }
    function clickButton(){window.VadanaControls.toggle(panel,button);update();}
    function close(){window.VadanaControls.close(panel);}
    function intercept(event){
      // The site's mouse handler rounds pixels before converting to time.
      // Resolve both hover and click from the same fractional pointer position.
      if(!mode&&(event.type==='keydown'||!plan.ready||Math.abs(plan.duration-fullTime(c).duration)>=.01))return;
      if(['mousedown','mouseup','click','touchstart','touchmove','touchend'].includes(event.type)){event.preventDefault();event.stopImmediatePropagation();return;}
      if(event.type==='keydown'){
        if(!['ArrowRight','ArrowLeft','Home','End'].includes(event.key))return;
        event.preventDefault();event.stopImmediatePropagation();
        if(event.key==='Home'||event.key==='End')seek(original(plan,event.key==='Home'?0:plan.duration));
        else seekBy((event.key==='ArrowRight'?1:-1)*(getJumpSeconds?.()??15));
        return;
      }
      if(event.type==='pointerdown'){if(event.button!==0)return;drag=true;bar.setPointerCapture?.(event.pointerId);}
      if(event.type==='pointercancel'){drag=false;return;}
      if(!drag)return;
      event.preventDefault();event.stopImmediatePropagation();
      if(event.type==='pointerup'){
        drag=false;const r=bar.getBoundingClientRect();seek(preview(c,plan,mode,(event.clientX-r.left)/r.width).target);
        if(bar.hasPointerCapture?.(event.pointerId))bar.releasePointerCapture(event.pointerId);
      }
    }
    const events=['pointerdown','pointermove','pointerup','pointercancel','mousedown','mouseup','click','touchstart','touchmove','touchend','keydown'];
    function bind(nextBar){
      if(nextBar===bar&&((timeLabel?.isConnected&&nativeTime?.isConnected)||
         (!nativeTime&&!document.querySelector('#playBar [class*=timeText--]'))))return;
      if(bar){for(const e of events)bar.removeEventListener(e,intercept,true);bar.classList.remove('vp-cut-active');restoreAttrs();}
      bar=nextBar;nativeAttrs=Object.fromEntries(attrs.map(a=>[a,bar.getAttribute(a)]));for(const e of events)bar.addEventListener(e,intercept,{capture:true,passive:false});
      nativeTime?.classList.remove('vp-native-time-hidden');timeLabel?.remove();
      nativeTime=document.querySelector('#playBar [class*=timeText--]');
      if(nativeTime){
        timeLabel=document.createElement('span');timeLabel.className='vp-cut-time';timeLabel.dir='rtl';timeLabel.hidden=true;
        timeLabel.innerHTML='<span role="group" aria-label="زمان پخش فشرده"><bdi dir="ltr"></bdi></span><span class="vp-clock-full"><span>از کل کلاس</span><bdi dir="ltr"></bdi></span>';
        [compactValue,fullValue]=timeLabel.querySelectorAll('bdi');
        nativeTime.after(timeLabel);
      }
      update();
    }
    panel=document.createElement('section');panel.id='vp-cut-settings';panel.dir='rtl';panel.hidden=true;panel.setAttribute('aria-label','حذف بخش‌های کلاس');
    panel.innerHTML=`<strong>حذف بخش‌ها از نوار پخش</strong><p>فقط بازه‌های انتخاب‌شده پشت سر هم نمایش و پخش می‌شوند. فایل اصلی دست‌نخورده می‌ماند.</p><label>نگه‌داشتن <select aria-label="محتوای نوار فشرده">${Object.entries(labels).map(([v,l])=>`<option value="${v}"${mode===v?' selected':''}>${l}</option>`).join('')}</select></label><p>انتخاب شما برای همین جلسه و بازکردن‌های بعدی حفظ می‌شود. حالت صدا و تصویر شامل بازه‌هایی است که هر دو را دارند.</p><div><button type="button" data-apply>اعمال و فشرده‌کردن نوار</button><button type="button" data-restore>بازگرداندن کل کلاس</button><button type="button" data-close>بستن</button></div><p role="status"></p>`;
    document.body.append(panel);button.setAttribute('aria-controls',panel.id);button.setAttribute('aria-expanded','false');button.addEventListener('click',clickButton);
    if(mode){ const initial=build(getSegments(),mode,c.editMgr?.getEditList?.()||[]); if(initial.ready&&initial.duration)plan=initial; else mode=null; update(); }
    panel.querySelector('[data-apply]').addEventListener('click',()=>apply(panel.querySelector('select').value));
    panel.querySelector('[data-restore]').addEventListener('click',()=>apply(null));
    panel.querySelector('[data-close]').addEventListener('click',close);
    const timer=setInterval(update,150);
    return {bind,update,apply,seekBy,seekOriginal:seek,preview:ratio=>preview(c,plan,mode,ratio),get active(){return !!mode;},get status(){return {mode,duration:plan.duration,ready:plan.ready,error};},
      exportPlan:value=>exportPlan(getSegments(),value,c.editMgr?.getEditList?.()||[]),
      project(){return plan.segments.map(s=>({left:s.offset/plan.duration,right:(s.offset+s.end-s.start)/plan.duration,kind:s.kind}));},
      ratio,get pendingTime(){return pending?.target;},
      destroy(){dead=true;clearSeek();clearInterval(timer);button.removeEventListener('click',clickButton);close();panel.remove();nativeTime?.classList.remove('vp-native-time-hidden');timeLabel?.remove();if(bar){for(const e of events)bar.removeEventListener(e,intercept,true);bar.classList.remove('vp-cut-active');restoreAttrs();}}
    };
  }
  window.VadanaContentCuts={requestedTime:c=>dispatched.get(c),build,virtual,original,destination,toNativeBackwardTime,preview,create,exportPlan,format,labels};
})();
