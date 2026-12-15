const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const file = name => fs.readFileSync(path.join(__dirname, '../extension', name), 'utf8');
const manifest = JSON.parse(file('manifest.json'));
const settle = () => new Promise(resolve => setImmediate(resolve));
function release(version) {
  return {tag_name:'v'+version, draft:false, prerelease:false,
    assets:[{name:'vadana-class-plus-'+version+'.zip',state:'uploaded',size:123}]};
}

function harness(store = false) {
  const saved = {}, listeners = [];
  let handler, event, checks = 0, downloads = 0, now = 1000000000;
  const id = store ? 'lmnpaidmggpiekcofagnhdfbffldacof' : 'local';
  const runtime = {
    id, getManifest:() => ({version:'2.2.9'}), getURL:p => 'chrome-extension://'+id+'/'+p,
    onMessage:{addListener:fn => handler=fn}, onUpdateAvailable:{addListener:fn => event=fn},
    async requestUpdateCheck() { checks++; return api.native; }
  };
  const storage = {
    onChanged:{addListener:fn => listeners.push(fn)},
    local:{async get(key) { return {[key]:saved[key]}; }, async set(value) {
      Object.assign(saved,value);
      for (const fn of listeners) fn(Object.fromEntries(Object.keys(value).map(k => [k,{newValue:value[k]}])), 'local');
    }}
  };
  const api = {
    saved, native:{status:'no_update'}, remote:release('2.2.10'),
    get checks() { return checks; }, get downloads() { return downloads; },
    pass:ms => now+=ms, announce:version => event({version}),
    send(action,popup = true) {
      return new Promise((resolve,reject) => {
        const sender = {id, url:popup ? runtime.getURL('popup.html') : 'https://vadavc.ec.iau.ir/common/meetinghtml/test'};
        if (!handler({type:'vp-update',action},sender,resolve)) reject(Error('ignored'));
      });
    },
    view(popup = false) {
      let active = true, observer;
      function element(tag) {
        return {tag, dataset:{}, children:[], setAttribute(){},
          addEventListener(name,fn){ this[name] = fn; },
          append(...els){ this.children.push(...els); },
          replaceChildren(...els){ this.children = els; },
          remove(){ body.children = body.children.filter(el => el !== this); }};
      }
      const body = element('body'), button = element('button'), result = element('div');
      const document = {body, createElement:element, readyState:'complete',
        querySelector:s => s === '#check-update' ? button : result,
        documentElement:{classList:{contains:() => active}}, addEventListener(){}};
      const chrome = {storage,runtime:{...runtime,sendMessage:m => api.send(m.action,popup)}};
      vm.runInNewContext(file('update-ui.js'), {
        chrome,document,location:{href:popup ? runtime.getURL('popup.html') : 'https://vadavc.ec.iau.ir/test'},
        MutationObserver:class {constructor(fn){observer=fn;} observe(){}}, setInterval(){},clearInterval(){}
      });
      return {body,button,result,setActive(value){active=value;observer();}};
    }
  };
  vm.runInNewContext(file(manifest.background.service_worker), {
    chrome:{runtime,storage}, Date:{now:() => now}, AbortSignal,
    async fetch(url,options) {
      downloads++;
      assert.equal(url,'https://api.github.com/repos/ashix99/vadana-plus/releases/latest');
      assert.equal(options.credentials,'omit');
      assert.equal(options.referrerPolicy,'no-referrer');
      if (!api.remote) throw Error('offline');
      return {ok:true,json:async()=>api.remote};
    }
  });
  return api;
}

test('check wiring, numeric Chrome versions, stable installable ZIPs only',async () => {
  assert.ok(manifest.content_scripts.some(s => s.world === 'ISOLATED' && s.js.includes('update-ui.js')));
  assert.match(file('popup.html'),/id="check-update"/);
  assert.match(file('popup.html'),/src="update-ui.js"/);
  const h = harness();
  for (const [v,status] of [['2.2.9','current'],['2.2.9.0','current'],['2.2.8','current'],
    ['2.2.10','available'],['2.2.9.1','available'],['3.0','available'],['2.2.20-rc','error'],
    ['3.4.65536','error'],['v2.3','error'],['<b>bad</b>','error']]) {
    h.remote = release(v);
    assert.equal((await h.send('manual')).status,status,v);
  }
  for (const extra of [{draft:true},{prerelease:true},{assets:[]}]) {
    h.remote = {...release('2.2.21'),...extra};
    assert.equal((await h.send('manual')).status,'error');
  }
});

test('simultaneous checks, offline retry, no false current status, popup recovery',async () => {
  const h = harness();
  h.remote = null;
  await Promise.all([h.send('auto'),h.send('auto'),h.send('auto')]);
  assert.equal(h.downloads,1);
  assert.equal((await h.send('auto')).status,'error');
  assert.equal(h.downloads,1);
  const popup = h.view(true);
  await popup.button.click();
  assert.match(popup.result.textContent,/انجام نشد/);
  assert.equal(popup.button.disabled,false);
  h.pass(900001);
  h.remote = release('2.2.10');
  assert.equal((await h.send('auto')).version,'2.2.10');
  h.pass(5*3600000);
  await h.send('auto');
  assert.equal(h.downloads,3);
  h.remote = null;
  assert.equal((await h.send('manual')).version,'2.2.10');
  await assert.rejects(h.send('manual',false), /ignored/);
});

test('store uses browser events and explicit checks, no GitHub requests or silent restart',async () => {
  const h = harness(true), meeting = h.view(), popup = h.view(true);
  await settle();
  assert.equal(h.checks,0);
  await popup.button.click();
  assert.match(popup.result.textContent,/پیدا نشد/);
  h.native = {status:'throttled'};
  await popup.button.click();
  assert.match(popup.result.textContent,/کمی بعد/);
  h.announce('2.2.9');
  await settle();
  assert.equal(meeting.body.children.length,0);
  h.announce('2.2.10');
  await settle();
  assert.match(meeting.body.children[0].children[1].href,/^https:\/\/chromewebstore\.google\.com/);
  assert.equal(h.downloads,0);
  const fresh = harness(true);
  fresh.native = {status:'update_available',version:'2.3.0'};
  assert.equal((await fresh.send('manual')).version,'2.3.0');
  assert.equal(fresh.downloads,0);
});

test('one notice per enabled frame, cross-tab dismissal per version, re-enable live, manual popup',async () => {
  const h = harness(), a = h.view(), b = h.view();
  await settle();
  assert.equal(h.downloads,1);
  assert.equal(a.body.children.length,1);
  assert.equal(b.body.children.length,1);
  const notice = a.body.children[0];
  assert.match(notice.children[0].textContent,/2\.2\.10/);
  assert.equal(notice.children[1].href,'https://github.com/ashix99/vadana-plus/releases/latest');
  notice.children[2].click();
  await settle();
  assert.equal(a.body.children.length+b.body.children.length,0);
  const popup = h.view(true);
  await settle();
  assert.equal(popup.result.hidden,false);
  b.setActive(false);
  h.remote = release('2.2.11');
  await popup.button.click();
  await settle();
  assert.equal(a.body.children.length,1);
  assert.equal(a.body.children[0].dataset.version,'2.2.11');
  assert.equal(b.body.children.length,0);
  b.setActive(true);
  await settle();
  assert.equal(b.body.children.length,1);
  assert.equal(h.checks,0);
});
