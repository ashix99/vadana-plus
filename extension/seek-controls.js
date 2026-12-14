/* One original-time seek path for native jump buttons and content filters. */
(() => {
  'use strict';
  const key='vadana-plus-seek-seconds-v1',stepsKey='vadana-plus-shortcut-steps-v1';
  const defaults={seconds:15,speed:0.2,volume:5};
  function parse(value,kind='seconds'){
    if(kind==='speed')return window.VadanaPlaybackTiming.rates.parse(value);
    const text=window.VadanaPlaybackTiming.numberText(value),n=Number(text);
    return /^\d+$/.test(text)&&n>=1&&n<=(kind==='volume'?200:3600)?n:null;
  }
  function create({controller:c,seek,getTime=()=>c.currentTime,shortcutActions}){
    const controls=window.VadanaControls;
    let steps={...defaults},back,forward,button,panel,result,originals=new Map();
    try{
      steps.seconds=parse(localStorage.getItem(key))??defaults.seconds;
      const saved=JSON.parse(localStorage.getItem(stepsKey));
      for(const kind of ['speed','volume'])steps[kind]=parse(saved?.[kind],kind)??defaults[kind];
    }catch{}
    function labels(){
      const {seconds}=steps;
      for(const [el,direction]of [[back,-1],[forward,1]])if(el){
        const label=(direction<0?'عقب':'جلو')+' رفتن '+seconds+' ثانیه';
        if(el.dataset.vpSeek!==String(seconds)||el.getAttribute('aria-label')!==label){
          el.setAttribute('aria-label',label);el.dataset.vpSeek=String(seconds);
        }
        if(el.hasAttribute?.('title'))el.removeAttribute('title');
      }
    }
    function jumpBy(direction){
      const time=getTime(),target=Math.max(c.getRecordingStartTime?.()||0,Math.min(c.getRecordingStopTime(),time+steps.seconds*direction));
      const destination=target!==time?seek(target)?.target??target:time;
      const change=Math.round((destination-time)*10)/10;
      controls.notify(change?Math.abs(change)+' ثانیه '+(change>0?'جلو':'عقب'):
        (target===time?(direction>0?'پایان کلاس':'ابتدای کلاس'):'پرش در این بازه ممکن نیست'));
    }
    function jump(e){
      if(e.type==='keydown'&&!['Enter',' '].includes(e.key))return;
      e.preventDefault();e.stopImmediatePropagation();
      jumpBy(e.currentTarget===back?-1:1);
    }
    function unbind(el){
      if(!el)return;for(const event of ['click','keydown'])el.removeEventListener(event,jump,true);
      const attrs=originals.get(el);if(attrs)for(const [k,v]of Object.entries(attrs))v===null?el.removeAttribute(k):el.setAttribute(k,v);
      el.removeAttribute('data-vp-seek');originals.delete(el);
    }
    function bind(el){if(!el)return;originals.set(el,{'aria-label':el.getAttribute('aria-label'),title:el.getAttribute('title')});for(const event of ['click','keydown'])el.addEventListener(event,jump,true);}
    function showSteps(values){
      for(const [kind,input] of Object.entries(inputs)){
        input.value=String(values[kind]);input.removeAttribute('aria-invalid');
      }
      result.textContent='';
    }
    function apply(){
      const next={};
      const errors={
        seconds:'برای پرش، عدد صحیح بین 1 تا 3600 ثانیه وارد کنید.',
        speed:'گام سرعت باید بین 0.1 و 5 و مضربی از 0.1 باشد.',
        volume:'برای تغییر صدا، عدد صحیح بین 1 تا 200 درصد وارد کنید.'
      };
      for(const [kind,input] of Object.entries(inputs)){
        next[kind]=parse(input.value,kind);
        input.removeAttribute('aria-invalid');
        if(next[kind]===null){
          input.setAttribute('aria-invalid','true');result.textContent=errors[kind];input.focus();return;
        }
      }
      steps=next;labels();showSteps(steps);
      try{
        localStorage.setItem(key,String(steps.seconds));
        localStorage.setItem(stepsKey,JSON.stringify({speed:steps.speed,volume:steps.volume}));
        result.textContent='تنظیمات ذخیره شد.';
      }catch{result.textContent='تغییرات فقط در این تب اعمال شد.';}
    }
    const playTitles=new Map();
    function sync(){
      shortcuts?.sync?.();
      for(const el of document.querySelectorAll?.('#playPause[title],#replay[title],#initialTooltipOnPlayButton[title]')||[]){
        playTitles.set(el,el.getAttribute('title'));el.removeAttribute('title');
      }
      for(const el of playTitles.keys())if(!el.isConnected)playTitles.delete(el);
      const nextBack=document.querySelector('#backward15'),nextForward=document.querySelector('#forward15');if(!nextBack||!nextForward)return;
      if(nextBack!==back){unbind(back);back=nextBack;bind(back);}if(nextForward!==forward){unbind(forward);forward=nextForward;bind(forward);}
      if(!button?.isConnected){
        controls.close(panel);
        button?.remove();button=document.createElement('button');button.id='vp-seek-settings-toggle';button.type='button';button.textContent='⚙';button.setAttribute('aria-label','تنظیم پرش و میان‌برهای پخش');button.setAttribute('aria-controls','vp-seek-settings');button.setAttribute('aria-expanded','false');
        button.addEventListener('click',()=>{
          if(!controls.toggle(panel,button,()=>shortcuts?.cancel()))return;
          showSteps(steps);inputs.seconds.focus({preventScroll:true});
        });forward.after(button);
      }
      labels();
    }
    panel=document.createElement('section');panel.id='vp-seek-settings';panel.dir='rtl';panel.hidden=true;panel.setAttribute('aria-label','تنظیمات پخش و میان‌برها');
    panel.innerHTML=`
      <div class="vp-settings-heading"><strong>تنظیمات پخش</strong><button type="button" data-close>بستن</button></div>
      <label>پرش عقب و جلو <input type="text" inputmode="numeric" aria-label="تعداد ثانیهٔ پرش"><span>ثانیه</span></label>
      <label>تغییر سرعت با میان‌بر <input data-step="speed" type="text" inputmode="decimal" aria-label="گام سرعت میان‌بر"><span>برابر</span></label>
      <label>تغییر صدا با میان‌بر <input data-step="volume" type="text" inputmode="numeric" aria-label="گام صدای میان‌بر"><span>درصد</span></label>
      <p>دکمه‌های + و − بالای صفحه همیشه سرعت را 0.1 تغییر می‌دهند.</p>
      <div class="vp-step-actions"><button type="button" data-save>ذخیره</button><button type="button" data-reset-steps>مقادیر پیش‌فرض</button></div>
      <p role="status" aria-live="polite"></p>`;
    document.body.append(panel);
    const inputs={seconds:panel.querySelector('input'),speed:panel.querySelector('[data-step="speed"]'),volume:panel.querySelector('[data-step="volume"]')};
    result=panel.querySelector('[role=status]');showSteps(steps);
    panel.querySelector('[data-save]').addEventListener('click',apply);
    panel.querySelector('[data-reset-steps]').addEventListener('click',()=>{showSteps(defaults);apply();});
    panel.querySelector('[data-close]').addEventListener('click',()=>controls.close(panel,true));
    panel.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&Object.values(inputs).includes(e.target)){e.preventDefault();apply();}
    });
    const shortcuts=window.VadanaShortcuts?.create({panel,run(action){
      if(action==='back'||action==='forward')jumpBy(action==='back'?-1:1);
      else if(action==='playPause')shortcutActions?.playPause?.();
      else shortcutActions?.[action]?.(action.startsWith('speed')?steps.speed:steps.volume);
    }});
    sync();return {sync,get seconds(){return steps.seconds;},destroy(){
      for(const [el,title]of playTitles)if(!el.hasAttribute('title'))el.setAttribute('title',title);
      playTitles.clear();controls.close(panel);shortcuts?.destroy();unbind(back);unbind(forward);button?.remove();panel.remove();
    }};
  }
  window.VadanaSeekControls={create,parse};
})();
