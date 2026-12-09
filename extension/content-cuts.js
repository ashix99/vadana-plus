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
  function original(plan,time){const t=Math.max(0,Math.min(plan.duration,time));for(const s of plan.segments)if(t<s.offset+s.end-s.start)return s.start+t-s.offset;return plan.segments.at(-1)?.end;}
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
  function create({controller:c,getSegments,button,changed}) {
    const storageKey='vadana-plus-cut-mode-v1';
    let mode=null,bar,panel,timeLabel,nativeTime,drag=false,dead=false,error='',plan={ready:false,segments:[],duration:0};
    try { const saved=localStorage.getItem(storageKey); if(['content','audio','picture'].includes(saved)) mode=saved; } catch {}
    const attrs=['role','aria-label','aria-valuemin','aria-valuemax','aria-valuenow','tabindex'];let nativeAttrs;
    function restoreAttrs(){if(bar&&nativeAttrs)for(const a of attrs){if(nativeAttrs[a]===null)bar.removeAttribute(a);else bar.setAttribute(a,nativeAttrs[a]);}}
    const format=t=>{const n=Math.max(0,Math.floor(t));return [n/3600|0,(n%3600)/60|0,n%60].map(n=>String(n).padStart(2,'0')).join(':');};
    function refresh(){plan=build(getSegments(),mode,c.editMgr?.getEditList?.()||[]);return plan;}
    function seek(time){
      if(!Number.isFinite(time))return;
      refresh();const result=destination(plan,mode,time);if(result.ended)c.pause(true);
      if(result.target<c.currentTime)c.backwardByTime(toNativeBackwardTime(c,result.target));else c.forwardByTime(result.target,true);
      return result;
    }
    function normalize(force=false){
      if(!mode||!plan.segments.length||c.isSeeking||c.isSeekingWait||(!force&&c.playState!=='play'))return;
      const t=c.currentTime;if(plan.segments.some(s=>t>=s.start&&t<s.end-.001))return;
      const next=plan.segments.find(s=>s.start>t);
      if(next)seek(next.start);else {c.pause(true);if(t<plan.segments.at(-1).end-.01)seek(plan.segments.at(-1).end);}
    }
    function update(){
      if(dead)return;refresh();
      if(mode&&!plan.ready){mode=null;error='دادهٔ محتوای ضبط هنوز کامل نیست؛ نوار اصلی فعال شد';changed?.();}
      button.setAttribute('aria-pressed',String(!!mode));button.title=mode?'نوار فشرده: '+labels[mode]:'حذف بازه‌ها از نمایش نوار؛ فایل اصلی تغییر نمی‌کند';
      if(bar){bar.classList.toggle('vp-cut-active',!!mode);if(mode){bar.setAttribute('aria-label','نوار فشردهٔ '+labels[mode]);bar.setAttribute('role','slider');bar.tabIndex=0;bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax',String(Math.round(plan.duration)));bar.setAttribute('aria-valuenow',String(Math.round(virtual(plan,c.currentTime))));}else restoreAttrs();}
      if(mode&&nativeTime){nativeTime.classList.add('vp-native-time-hidden');timeLabel.hidden=false;const text=format(virtual(plan,c.currentTime))+'/'+format(plan.duration);if(timeLabel.textContent!==text)timeLabel.textContent=text;timeLabel.title='زمان نوار فشرده؛ زمان اصلی '+format(c.currentTime);}
      else {nativeTime?.classList.remove('vp-native-time-hidden');if(timeLabel)timeLabel.hidden=true;}
      if(panel&&!panel.hidden){const result=panel.querySelector('[role=status]');const text=error||(!plan.ready?'در انتظار کامل‌شدن اطلاعات صدا و تصویر…':mode?'نوار فشرده فعال است؛ مدت '+format(plan.duration):'فایل اصلی تغییر نمی‌کند.');if(result.textContent!==text)result.textContent=text;panel.querySelector('[data-apply]').disabled=!plan.ready;}
      normalize();
    }
    function apply(value){
      const candidate=build(getSegments(),value,c.editMgr?.getEditList?.()||[]);
      if(value&&(!candidate.ready||!candidate.duration)){error=!candidate.ready?'اطلاعات ضبط کامل نیست':'بازه‌ای با این نوع محتوا پیدا نشد';update();return;}
      mode=value;plan=candidate;error='';try { if(mode)localStorage.setItem(storageKey,mode); else localStorage.removeItem(storageKey); } catch {} update();changed?.();normalize(true);
    }
    function clickButton(){panel.hidden=!panel.hidden;button.setAttribute('aria-expanded',String(!panel.hidden));update();}
    function close(event){if(event.key==='Escape'&&panel&&!panel.hidden){panel.hidden=true;button.setAttribute('aria-expanded','false');button.focus();}}
    function intercept(event){
      if(!mode)return;
      if(['mousedown','mouseup','click','touchstart','touchmove','touchend'].includes(event.type)){event.preventDefault();event.stopImmediatePropagation();return;}
      if(event.type==='keydown'){
        const t=virtual(plan,c.currentTime);let to;
        if(event.key==='ArrowRight')to=t+5;if(event.key==='ArrowLeft')to=t-5;if(event.key==='Home')to=0;if(event.key==='End')to=plan.duration;
        if(to!==undefined){event.preventDefault();event.stopImmediatePropagation();seek(original(plan,to));}return;
      }
      if(event.type==='pointerdown'){if(event.button!==0)return;drag=true;bar.setPointerCapture?.(event.pointerId);}
      if(event.type==='pointercancel'){drag=false;return;}
      if(!drag)return;
      event.preventDefault();event.stopImmediatePropagation();
      if(event.type==='pointerup'){
        drag=false;const r=bar.getBoundingClientRect();seek(original(plan,Math.max(0,Math.min(1,(event.clientX-r.left)/r.width))*plan.duration));
        if(bar.hasPointerCapture?.(event.pointerId))bar.releasePointerCapture(event.pointerId);
      }
    }
    const events=['pointerdown','pointermove','pointerup','pointercancel','mousedown','mouseup','click','touchstart','touchmove','touchend','keydown'];
    function bind(nextBar){
      if(nextBar===bar)return;
      if(bar){for(const e of events)bar.removeEventListener(e,intercept,true);bar.classList.remove('vp-cut-active');restoreAttrs();}
      bar=nextBar;nativeAttrs=Object.fromEntries(attrs.map(a=>[a,bar.getAttribute(a)]));for(const e of events)bar.addEventListener(e,intercept,{capture:true,passive:false});
      nativeTime?.classList.remove('vp-native-time-hidden');timeLabel?.remove();
      nativeTime=document.querySelector('#playBar [class*=timeText--]');
      if(nativeTime){timeLabel=document.createElement('span');timeLabel.className='vp-cut-time';timeLabel.dir='ltr';timeLabel.hidden=true;nativeTime.after(timeLabel);}
      update();
    }
    panel=document.createElement('section');panel.id='vp-cut-settings';panel.dir='rtl';panel.hidden=true;panel.setAttribute('aria-label','حذف بخش‌های کلاس');
    panel.innerHTML=`<strong>حذف بخش‌ها از نوار پخش</strong><p>فقط بازه‌های انتخاب‌شده پشت سر هم نمایش و پخش می‌شوند. فایل اصلی دست‌نخورده می‌ماند.</p><label>نگه‌داشتن <select aria-label="محتوای نوار فشرده">${Object.entries(labels).map(([v,l])=>`<option value="${v}"${mode===v?' selected':''}>${l}</option>`).join('')}</select></label><p>انتخاب شما برای همین جلسه و بازکردن‌های بعدی حفظ می‌شود. حالت صدا و تصویر شامل بازه‌هایی است که هر دو را دارند.</p><div><button type="button" data-apply>اعمال و فشرده‌کردن نوار</button><button type="button" data-restore>بازگرداندن کل کلاس</button><button type="button" data-close>بستن</button></div><p role="status"></p>`;
    document.body.append(panel);button.setAttribute('aria-controls',panel.id);button.setAttribute('aria-expanded','false');button.addEventListener('click',clickButton);
    if(mode){ const initial=build(getSegments(),mode,c.editMgr?.getEditList?.()||[]); if(initial.ready&&initial.duration)plan=initial; else mode=null; update(); }
    panel.querySelector('[data-apply]').addEventListener('click',()=>apply(panel.querySelector('select').value));
    panel.querySelector('[data-restore]').addEventListener('click',()=>apply(null));
    panel.querySelector('[data-close]').addEventListener('click',()=>{panel.hidden=true;button.setAttribute('aria-expanded','false');});document.addEventListener('keydown',close);
    const timer=setInterval(update,150);
    return {bind,update,apply,seekOriginal:seek,get active(){return !!mode;},get status(){return {mode,duration:plan.duration,ready:plan.ready,error};},
      project(){return plan.segments.map(s=>({left:s.offset/plan.duration,right:(s.offset+s.end-s.start)/plan.duration,kind:s.kind}));},
      ratio(){return virtual(plan,c.currentTime)/plan.duration;},
      destroy(){dead=true;clearInterval(timer);button.removeEventListener('click',clickButton);document.removeEventListener('keydown',close);panel.remove();nativeTime?.classList.remove('vp-native-time-hidden');timeLabel?.remove();if(bar){for(const e of events)bar.removeEventListener(e,intercept,true);bar.classList.remove('vp-cut-active');restoreAttrs();}}
    };
  }
  window.VadanaContentCuts={build,virtual,original,destination,toNativeBackwardTime,create};
})();
