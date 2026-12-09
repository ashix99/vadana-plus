/* Local exports of authorized recording audio and educational source files. */
(() => {
  'use strict';
  const safeName=name=>String(name||'file').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/^\.+/,'').slice(0,180)||'file';
  function collectFiles(...roots){
    const seen=new WeakSet(),files=new Map();
    function visit(v){
      if(!v||typeof v!=='object'||seen.has(v))return;seen.add(v);
      const d=v.documentDescriptor;
      if(d?.downloadUrl&&d.theName){
        try{const url=new URL(d.downloadUrl,location.origin);if(url.origin===location.origin&&url.protocol==='https:')files.set(url.href,{name:safeName(d.theName),url:url.href,ctID:v.ctID,size:Number(d.fileSize)||0});}catch{/* Invalid descriptors are not downloadable. */}
      }
      for(const child of Object.values(v))visit(child);
    }
    for(const root of roots)visit(root);return [...files.values()];
  }
  function crc32(bytes){let crc=-1;for(const b of bytes){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^-1)>>>0;}
  function zip(files){
    const parts=[],central=[];let offset=0,centralLength=0;
    if(files.length>65535)throw Error('تعداد فایل‌ها برای ZIP بیش از حد است');
    const names=new Set();
    for(const file of files){
      let name=safeName(file.name),n=2;while(names.has(name)){name=safeName(file.name).replace(/(\.[^.]+)?$/,m=>' ('+(n++)+')'+m);}names.add(name);
      const encoded=new TextEncoder().encode(name),bytes=file.bytes,crc=crc32(bytes);
      if(bytes.length>0xffffffff||offset+bytes.length>0xffffffff)throw Error('اندازهٔ ZIP بیش از حد است');
      const local=new Uint8Array(30+encoded.length),l=new DataView(local.buffer);
      l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint16(6,0x800,true);l.setUint32(14,crc,true);l.setUint32(18,bytes.length,true);l.setUint32(22,bytes.length,true);l.setUint16(26,encoded.length,true);local.set(encoded,30);
      const entry=new Uint8Array(46+encoded.length),e=new DataView(entry.buffer);
      e.setUint32(0,0x02014b50,true);e.setUint16(4,20,true);e.setUint16(6,20,true);e.setUint16(8,0x800,true);e.setUint32(16,crc,true);e.setUint32(20,bytes.length,true);e.setUint32(24,bytes.length,true);e.setUint16(28,encoded.length,true);e.setUint32(42,offset,true);entry.set(encoded,46);
      parts.push(local,bytes);central.push(entry);offset+=local.length+bytes.length;centralLength+=entry.length;
    }
    const end=new Uint8Array(22),v=new DataView(end.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,files.length,true);v.setUint16(10,files.length,true);v.setUint32(12,centralLength,true);v.setUint32(16,offset,true);
    return new Blob([...parts,...central,end],{type:'application/zip'});
  }
  function currentFile(){
    const pod=document.querySelector('[data-vp-pod=share]');if(!pod)return null;
    let fiber=pod[Object.keys(pod).find(k=>k.startsWith('__react'))];
    for(let i=0;fiber&&i<40;i++,fiber=fiber.return){
      const m=fiber.stateNode?.contentPodModel?.connectContentModel;
      if(m){const id=m.getCurrentCTID?.();if(id!==undefined&&Number(id)<0)return null;return collectFiles(m.currentContentDesc)[0]||null;}
    }
    return null;
  }
  function create({controller:c,getAudio,toolbar}){
    let dead=false,busy=false,job,urls=new Set();
    const button=document.createElement('button');button.type='button';button.textContent='دانلود';button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','vp-downloads');toolbar.insertBefore(button,toolbar.querySelector('.vp-author')||toolbar.querySelector('small'));
    const currentButton=document.createElement('button');currentButton.type='button';currentButton.setAttribute('aria-label','دانلود فایل در حال نمایش');currentButton.innerHTML='<span class="vp-current-file-full">دانلود فایل در حال نمایش</span><span class="vp-current-file-short" aria-hidden="true">فایل جاری ↓</span>';currentButton.dataset.action='download-current';button.after(currentButton);
    const panel=document.createElement('section');panel.id='vp-downloads';panel.hidden=true;panel.dir='rtl';panel.setAttribute('aria-label','دانلود فایل‌های کلاس');
    panel.innerHTML='<div class="vp-settings-heading"><strong>دانلود کلاس</strong><button type="button" data-close>بستن</button></div><p>MP3 صدای کامل کلاس با سرعت اصلی است؛ نوار فشرده و سرعت پخش روی خروجی اثر ندارند. برای آماده‌سازی صوت، پخش مکث می‌شود.</p><button type="button" data-mp3>آماده‌سازی صدای کامل MP3</button><a data-save-mp3 hidden>ذخیرهٔ فایل MP3</a><button type="button" data-all>دانلود همهٔ فایل‌های آموزشی (ZIP)</button><button type="button" data-current>دانلود فایل درحال نمایش</button><p role="status" aria-live="polite"></p><progress max="1" value="0" hidden></progress><button type="button" data-cancel hidden>لغو دانلود</button>';
    document.body.append(panel);const status=panel.querySelector('[role=status]'),progress=panel.querySelector('progress');
    const mp3=panel.querySelector('[data-mp3]'),mp3Link=panel.querySelector('[data-save-mp3]');
    const files=()=>collectFiles(c.playbackMgr.indexInfo,c.playbackMgr.contentMgr?.getSoData?.());
    function sync(){const current=currentFile();mp3.disabled=busy||!getAudio()?.exportMp3;panel.querySelector('[data-all]').disabled=busy||!files().length;panel.querySelector('[data-current]').disabled=currentButton.disabled=busy||!current;currentButton.title=current?'دانلود '+current.name:'اکنون فایل آموزشی قابل‌دانلودی نمایش داده نمی‌شود';panel.querySelector('[data-cancel]').hidden=!busy;}
    function save(blob,name){
      const url=URL.createObjectURL(blob);urls.add(url);const a=document.createElement('a');a.href=url;a.download=safeName(name);a.hidden=true;document.body.append(a);a.click();a.remove();setTimeout(()=>{URL.revokeObjectURL(url);urls.delete(url);},60000);
    }
    async function fetchFile(file){
      let r=await fetch(file.url,{credentials:'same-origin',signal:job.signal});
      if(!r.ok)throw Error('دریافت '+file.name+' ناموفق بود (HTTP '+r.status+')');
      let type=r.headers.get('content-type')||'';
      if(/text\/html/i.test(type)){
        const html=await r.text(),doc=new DOMParser().parseFromString(html,'text/html'),form=doc.querySelector('form[name=downloadForm]');
        if(!form||form.method.toLowerCase()!=='get')throw Error('مسیر مجاز دانلود '+file.name+' پیدا نشد');
        const target=new URL(form.getAttribute('action'),file.url);
        if(target.origin!==location.origin||!target.pathname.includes('/source/'))throw Error('مسیر مجاز دانلود '+file.name+' معتبر نیست');
        for(const field of form.querySelectorAll('input[name]'))target.searchParams.append(field.name,field.value);
        r=await fetch(target,{credentials:'same-origin',signal:job.signal});type=r.headers.get('content-type')||'';
        if(!r.ok||/text\/html/i.test(type))throw Error('دریافت فایل '+file.name+' مجاز یا در دسترس نیست');
      }
      const bytes=new Uint8Array(await r.arrayBuffer());if(!bytes.length)throw Error('فایل '+file.name+' خالی است');return {name:file.name,bytes,type};
    }
    async function run(kind){
      if(busy)return;busy=true;job=new AbortController();progress.hidden=false;progress.value=0;status.textContent='در حال آماده‌سازی…';sync();
      try{
        const id=window.parent.location.pathname.split('/').filter(Boolean)[0]||'class';
        if(kind==='mp3'){
          const engine=getAudio();if(!engine)throw Error('ابتدا پخش‌کنندهٔ صوت را فعال کنید');
          const blob=await engine.exportMp3({signal:job.signal,progress:(value,stage)=>{
            progress.value=value;
            const label=stage==='prepare'?'در انتظار صدای در حال آماده‌سازی':stage==='read'?'دریافت بخش بعدی صدا':'تبدیل به MP3';
            const text=value===0&&stage==='prepare'?label+'…':label+' · '+Math.round(value*100).toLocaleString('fa-IR')+'٪';
            if(status.textContent!==text)status.textContent=text;
          }});
          if(job.signal.aborted||dead)throw new DOMException('Cancelled','AbortError');
          const url=URL.createObjectURL(blob);urls.add(url);
          mp3Link.href=url;mp3Link.download=safeName(id+'.mp3');mp3Link.hidden=false;mp3.hidden=true;
          progress.value=1;progress.hidden=true;
          status.textContent='فایل آماده است. روی «ذخیرهٔ فایل MP3» بزنید.';
          return;
        }else if(kind==='current'){
          const file=currentFile();if(!file)throw Error('اکنون فایل قابل‌دانلودی نمایش داده نمی‌شود');const result=await fetchFile(file);if(job.signal.aborted||dead)throw new DOMException('Cancelled','AbortError');save(new Blob([result.bytes],{type:result.type}),file.name);
        }else{
          const list=files();if(!list.length)throw Error('فایل آموزشی قابل دریافت پیدا نشد');const results=[];
          for(let i=0;i<list.length;i++){status.textContent='دریافت فایل '+(i+1)+' از '+list.length;results.push(await fetchFile(list[i]));progress.value=(i+1)/list.length;if(job.signal.aborted||dead)throw new DOMException('Cancelled','AbortError');}
          save(zip(results),id+'-files.zip');
        }
        progress.value=1;status.textContent='فایل آماده و به دانلودهای مرورگر فرستاده شد';
      }catch(e){status.textContent=e.name==='AbortError'?'دانلود لغو شد':e.message;}
      finally{busy=false;job=undefined;sync();}
    }
    button.addEventListener('click',()=>{panel.hidden=!panel.hidden;button.setAttribute('aria-expanded',String(!panel.hidden));sync();});
    currentButton.addEventListener('click',()=>{panel.hidden=false;button.setAttribute('aria-expanded','true');run('current');});
    panel.querySelector('[data-close]').onclick=()=>{panel.hidden=true;button.setAttribute('aria-expanded','false');};
    for(const kind of ['mp3','all','current'])panel.querySelector('[data-'+kind+']').onclick=()=>run(kind);
    panel.querySelector('[data-cancel]').onclick=()=>job?.abort();
    function escape(e){if(e.key==='Escape'&&!panel.hidden){panel.hidden=true;button.setAttribute('aria-expanded','false');button.focus();}}
    document.addEventListener('keydown',escape);
    return {sync,files,get busy(){return busy;},destroy(){dead=true;job?.abort();button.remove();currentButton.remove();panel.remove();document.removeEventListener('keydown',escape);for(const url of urls)URL.revokeObjectURL(url);urls.clear();}};
  }
  window.VadanaDownloads={create,collectFiles,zip,crc32,safeName};
})();
