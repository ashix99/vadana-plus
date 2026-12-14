/* Recording output only. Keep the site's speaker and any HTML media in their
   native range. All three lesson renderers feed the same Web Audio gain node. */
(() => {
  'use strict';
  const clamp=value=>Math.max(0,Math.min(200,Math.round(value)));
  function create(audio,getView){
    const context=audio.audioContext,output=audio.gainNode;
    let panel,slider,percent,button,speaker,boost,limiter,curve;
    let level=clamp(Number.isFinite(audio.lastVolumeLevel)?audio.lastVolumeLevel*100:getView()?.state?.lastVolumeLevel??100);
    function nativeSpeaker(view){
      const model=view?.recordingSpeakerComponentModel;
      if(!model)return;
      if(speaker?.props?.model===model)return speaker;
      const owner=view._reactInternalFiber??view._reactInternals;
      const fibers=owner?.child?[owner.child]:[];
      while(fibers.length){
        const fiber=fibers.pop(),component=fiber.stateNode;
        if(component?.props?.model===model&&typeof component.getVolumeLevel==='function')return speaker=component;
        if(fiber.sibling)fibers.push(fiber.sibling);
        if(fiber.child)fibers.push(fiber.child);
      }
    }
    function attach(){
      if(boost)return true;
      if(!output?.disconnect||!context?.createGain||!context.destination)return false;
      const node=context.createGain(),shape=context.createWaveShaper?.();
      // Build the new branch before disconnecting only the known output.
      // For a different native routing leave the existing graph untouched.
      try{
        if(shape)node.connect(shape);
        (shape||node).connect(context.destination);
        output.connect(node);
        output.disconnect(context.destination);
      }catch{
        try{output.disconnect(node);}catch{}
        node.disconnect();shape?.disconnect();return false;
      }
      boost=node;limiter=shape;return true;
    }
    function amplify(){
      if(!boost&&level>0&&level<=100)return;
      if(!attach())return;
      // A zero gate also keeps mute intact when the host resumes at unity.
      let factor=level===0?0:Math.max(1,level/100);
      if(limiter&&factor>1){
        // Preserve the requested linear gain on quiet voices. Round only the
        // loud peaks near full scale, avoiding abrupt digital clipping.
        curve??=Float32Array.from({length:4097},(_,i)=>{
          const x=(i-2048)/1024,a=Math.abs(x);
          return a<=.85?x:Math.sign(x)*(.85+.15*Math.tanh((a-.85)/.15));
        });
        if(!limiter.curve)limiter.curve=curve;
        factor/=2;
      }else if(limiter?.curve)limiter.curve=null;
      boost.gain.value=factor;
    }
    function render(){
      if(!slider)return;
      const value=level+'%';
      slider.value=String(level);slider.setAttribute('aria-valuetext',value);
      if(percent.textContent!==value)percent.textContent=value;
      panel.classList.toggle('vp-boosted',level>100);
      button?.setAttribute('aria-label','صدای کلاس '+value);
    }
    function set(value){
      if(!Number.isFinite(value))return;
      const next=clamp(value);
      if(next>100&&!attach()){
        render();
        window.VadanaControls.notify('تقویت صدا در این پخش‌کننده در دسترس نیست.',3000);
        return;
      }
      window.VadanaControls.notify('صدا \u2066'+next+'%\u2069');
      if(next===level)return;
      const view=getView(),base=Math.min(100,next);
      const previous=Math.min(100,level);
      level=next;
      if(previous!==base){
        nativeSpeaker(view)?.getVolumeLevel(base);
        if(audio.lastVolumeLevel!==base/100)audio.setVolume?.(base);
        view?.volumeChangedSync?.(base);
        // The legacy control normally takes seconds to converge.
        if(output?.gain?.cancelScheduledValues){
          const now=context.currentTime;
          output.gain.cancelScheduledValues(now);
          output.gain.setTargetAtTime(base/100,now,.012);
        }
      }
      amplify();render();
    }
    function close(){window.VadanaControls.close(panel);}
    function toggle(e){
      e.preventDefault();e.stopImmediatePropagation();
      if(!window.VadanaControls.toggle(panel,button))return;
      const rect=button.getBoundingClientRect();
      panel.style.left=Math.max(8,Math.min(innerWidth-panel.offsetWidth-8,rect.left+(rect.width-panel.offsetWidth)/2))+'px';
      panel.style.bottom=Math.max(8,innerHeight-rect.top+9)+'px';
      slider.focus({preventScroll:true});
    }
    let original;
    function unbind(){
      if(!button)return;
      button.removeEventListener('click',toggle,true);
      for(const [k,v]of original)v===null?button.removeAttribute(k):button.setAttribute(k,v);
    }
    function sync(){
      const next=document.querySelector('#volumeIcon');
      if(next!==button){
        close();unbind();button=next;
        if(button){
          if(!panel){
            panel=document.createElement('section');panel.id='vp-volume';panel.dir='rtl';panel.hidden=true;
            panel.setAttribute('aria-label','تنظیم صدای کلاس');
            panel.innerHTML='<header><strong>صدای کلاس</strong><output dir="ltr"></output></header><input aria-label="صدای کلاس" dir="ltr" type="range" min="0" max="200" step="1"><div dir="ltr"><span>0%</span><button type="button" aria-label="بازگشت به صدای عادی">100%</button><span>200%</span></div>';
            document.body.append(panel);
            slider=panel.querySelector('input');percent=panel.querySelector('output');
            slider.addEventListener('input',()=>set(slider.valueAsNumber));
            panel.querySelector('button').addEventListener('click',()=>set(100));
            window.addEventListener('resize',close);
          }
          original=['aria-label','aria-controls','aria-expanded'].map(k=>[k,button.getAttribute(k)]);
          button.addEventListener('click',toggle,true);
          button.setAttribute('aria-controls',panel.id);button.setAttribute('aria-expanded','false');render();
        }
      }
      const native=audio.lastVolumeLevel;
      if(Number.isFinite(native)&&Math.round(native*100)!==Math.min(level,100)){
        level=clamp(native*100);amplify();render();
      }
    }
    return {sync,step(direction,amount){set(level+direction*amount);},get level(){return level;},
      destroy(){
        close();unbind();
        if(panel){
          window.removeEventListener('resize',close);panel.remove();
        }
        if(boost){
          output.connect(context.destination);
          try{output.disconnect(boost);}catch{}
          boost.disconnect();limiter?.disconnect();
        }
      }
    };
  }
  window.VadanaVolume={create};
})();
