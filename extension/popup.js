(() => {
  'use strict';
  const status=document.querySelector('#status'),modeSelect=document.querySelector('#audio-mode');
  const switches=[{key:'enabled',button:document.querySelector('#power'),label:document.querySelector('#power-label'),value:false},{key:'liveEnabled',button:document.querySelector('#live-power'),label:document.querySelector('#live-power-label'),value:false}];
  let busy=false,audioMode='memory';
  function render(item,value){item.value=value;item.button.setAttribute('aria-checked',String(value));item.label.textContent=value?'روشن است':'خاموش است';}
  function lock(value){busy=value;modeSelect.disabled=value;for(const item of switches)item.button.disabled=value;}
  const renderMode=value=>{audioMode=['memory','streaming','opus'].includes(value)?value:'memory';modeSelect.value=audioMode;};
  document.querySelector('#version').textContent='v'+chrome.runtime.getManifest().version;
  chrome.storage.local.get({enabled:true,liveEnabled:false,audioMode:'memory'}).then(data=>{for(const item of switches)render(item,item.key==='enabled'?data[item.key]!==false:data[item.key]===true);renderMode(data.audioMode);lock(false);}).catch(()=>{status.textContent='خواندن تنظیمات ممکن نشد؛ پنجره را دوباره باز کنید.';});
  chrome.storage.onChanged.addListener((changes,area)=>{if(area!=='local')return;for(const item of switches)if(changes[item.key])render(item,changes[item.key].newValue===true);if(changes.audioMode)renderMode(changes.audioMode.newValue);});
  modeSelect.addEventListener('change',async()=>{
    if(busy){renderMode(audioMode);return;}
    const next=['memory','streaming','opus'].includes(modeSelect.value)?modeSelect.value:'memory',previous=audioMode;lock(true);status.textContent='';
    try{await chrome.storage.local.set({audioMode:next});renderMode(next);status.textContent='روش پخش ذخیره شد؛ ضبط‌های باز بازخوانی می‌شوند.';}
    catch{renderMode(previous);status.textContent='روش پخش ذخیره نشد؛ دوباره امتحان کنید.';}
    finally{lock(false);}
  });
  for(const item of switches)item.button.addEventListener('click',async()=>{
    if(busy)return;lock(true);status.textContent='';const next=!item.value;
    try{await chrome.storage.local.set({[item.key]:next});render(item,next);status.textContent=item.key==='liveEnabled'?'ظاهر کلاس آنلاین '+(next?'روشن':'خاموش')+' شد؛ بدون بازخوانی صفحه.':next?'روشن شد؛ ضبط‌های باز در حال بازخوانی‌اند.':'خاموش شد؛ ضبط‌های باز با پخش‌کنندهٔ اصلی باز می‌شوند.';}
    catch{status.textContent='تغییر وضعیت ذخیره نشد؛ دوباره امتحان کنید.';}
    finally{lock(false);}
  });
})();
