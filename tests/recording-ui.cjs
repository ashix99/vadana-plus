const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');

test('dismiss each Classic View prompt once, never select Switch or dismiss unrelated alerts', () => {
  const listeners = new Map();
  let paired = false, dismissed = 0, switched = 0;
  const alert = {querySelector:s=>paired && s==='#switch-to-classic-view-notifier_1' ? {click(){ switched++; }} : null};
  const close = {closest:s=>s==='[role=alert]' ? alert : null,click(){ dismissed++; }};
  let current = close;
  const document = {
    querySelectorAll:()=>[],
    getElementById:key=>key==='switch-to-classic-view-notifier_0'?current:null,
    addEventListener:(name,fn)=>listeners.set(name,fn),
    removeEventListener:name=>listeners.delete(name)
  };
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../extension/recording-ui.js'),'utf8'),
    {document,window,setInterval(){},clearInterval(){}});
  const ui=window.VadanaRecordingUI.create();
  assert.equal(dismissed,0);
  paired=true;
  ui.sync();ui.sync();
  assert.equal(dismissed,1);
  assert.equal(listeners.has('click'),false);
  current={...close};
  ui.sync();ui.sync();
  assert.equal(dismissed,2);
  assert.equal(switched,0);
  ui.destroy();
  assert.equal(listeners.size,0);
});
