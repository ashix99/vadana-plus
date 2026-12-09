/* ISOLATED: publish only validated UI/audio preferences, never class data. */
(() => {
  'use strict';
  const defaults={enabled:true,liveEnabled:false,audioMode:'memory'};
  let live=false;try{live=/^\/VDNS[\w-]*\//i.test(window.top.location.pathname||'');}catch{}
  const key=live?'liveEnabled':'enabled';let preferences,pending={};
  function publish(){
    if(!preferences)return;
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
