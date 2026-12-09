/* ISOLATED, document_start: theme only the player host/frame, before its UI.
   No recording metadata or messages are read here. */
(() => {
  'use strict';
  const isFrame=/^\/common\/meetinghtml\//i.test(location.pathname);
  const isHost=/^\/[a-z\d_-]+\/$/i.test(location.pathname)&&new URLSearchParams(location.search).has('session');
  if(!isFrame&&!isHost)return;
  let isLive=false;try{isLive=/^\/VDNS[\w-]*\//i.test(window.top.location.pathname);}catch{}
  const enabledKey=isLive?'liveEnabled':'enabled',cacheKey='vadana-plus-boot-'+enabledKey;
  let enabled=false;
  const names=['bg','panel','message','fg','muted','border','accent','selected','focus'];
  function apply(){
    const root=document.documentElement;if(!root)return;
    if(!enabled){root.removeAttribute('data-vp-boot');for(const name of names)root.style.removeProperty('--vp-'+name);return;}
    let settings={};try{settings=JSON.parse(localStorage.getItem('vadana-plus-v1'))||{};}catch{}
    const mode=settings.dark===false?'light':'dark';root.setAttribute('data-vp-boot',mode);
    const palette=settings.palettes?.[mode]||{};
    for(const name of names){if(/^#[\da-f]{6}$/i.test(palette[name]||''))root.style.setProperty('--vp-'+name,palette[name]);else root.style.removeProperty('--vp-'+name);}
  }
  try{enabled=localStorage.getItem(cacheKey)==='true';}catch{}
  apply();
  const observer=new MutationObserver(()=>{if(document.documentElement){apply();observer.disconnect();}});
  if(!document.documentElement)observer.observe(document,{childList:true});
  function update(value){enabled=value===true;try{localStorage.setItem(cacheKey,String(enabled));}catch{}apply();}
  let revision=0;const startRevision=revision;
  chrome.storage.local.get({enabled:true,liveEnabled:false}).then(value=>{if(revision===startRevision)update(value[enabledKey]===true);}).catch(()=>update(false));
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes[enabledKey]){revision++;update(changes[enabledKey].newValue===true);}});
  document.addEventListener('vadana-plus-theme-changed',apply);
  window.addEventListener('storage',event=>{if(event.key==='vadana-plus-v1')apply();});
})();
