/* ISOLATED: publish only validated UI/audio preferences, never class data. */
(() => {
  'use strict';
  const defaults={enabled:true,liveEnabled:false,audioMode:'memory'};
  let live=false;try{live=/^\/VDNS[\w-]*\//i.test(window.top.location.pathname||'');}catch{}
  const key=live?'liveEnabled':'enabled';let preferences,pending={};
  const layoutKey = live ? 'vpLiveChatLayout' : 'vpRecordingChatLayout';
  defaults[layoutKey] = null;
  // A class on another Vadana host should restore the same preference. Other
  // open tabs keep their own layout until reopened, without a playback reload.
  document.addEventListener('vadana-plus-save-layout', event => {
    if (!preferences?.[key]) return;
    const layout = VadanaChatLayout.parse(event.detail);
    if (!layout) return;
    preferences[layoutKey] = layout;
    chrome.storage.local.set({[layoutKey]:layout}).catch(() => {});
  });
  function publish(){
    if(!preferences)return;
    const layout = VadanaChatLayout.read(preferences[layoutKey]);
    document.dispatchEvent(new CustomEvent('vadana-plus-layout',{detail:JSON.stringify(layout)}));
    document.dispatchEvent(new CustomEvent('vadana-plus-audio-mode',{detail:['memory','streaming','opus'].includes(preferences.audioMode)?preferences.audioMode:'memory'}));
    document.dispatchEvent(new CustomEvent('vadana-plus-enabled',{detail:preferences[key]===true}));
  }
  document.addEventListener('vadana-plus-state-request',publish);
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local'||(!changes[key]&&!changes.audioMode))return;
    const update={};if(changes[key])update[key]=changes[key].newValue!==false;
    if(changes.audioMode)update.audioMode=['memory','streaming','opus'].includes(changes.audioMode.newValue)?changes.audioMode.newValue:'memory';
    if(!preferences){Object.assign(pending,update);return;}
    const changed=Object.entries(update).some(([k,v])=>preferences[k]!==v);Object.assign(preferences,update);publish();
    if(changed&&!live)window.top.location.reload();
  });
  chrome.storage.local.get(defaults).then(value=>{preferences={...defaults,...value,...pending};publish();}).catch(()=>{preferences={...defaults,enabled:false,liveEnabled:false};publish();});
})();
