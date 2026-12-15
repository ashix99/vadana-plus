// Runs in the popup or the isolated meeting frame. No class data crosses this boundary.
(() => {
  'use strict';
  const popup = location.href === chrome.runtime.getURL('popup.html');
  const request = action => chrome.runtime.sendMessage({type:'vp-update', action});
  function details({channel, version}) {
    const link = document.createElement('a');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.href = channel === 'store'
      ? 'https://chromewebstore.google.com/detail/' + chrome.runtime.id
      : 'https://github.com/ashix99/vadana-plus/releases/latest';
    link.textContent = channel === 'store' ? 'صفحهٔ افزونه' : 'دریافت نسخهٔ جدید';
    const text = document.createElement('span');
    text.textContent = 'نسخهٔ ' + version + ' وادانا پلاس آماده است. ';
    return [text, link];
  }

  if (popup) {
    const button = document.querySelector('#check-update');
    const result = document.querySelector('#update-result');
    function render(data, manual) {
      result.hidden = !manual && !data.version;
      if (data.version) {
        result.replaceChildren(...details(data));
        if (data.channel === 'store') result.append(' مرورگر به‌روزرسانی را اعمال می‌کند.');
        if (data.status === 'error') result.append(' بررسی تازه انجام نشد. این آخرین نتیجهٔ ذخیره‌شده است.');
        return;
      }
      result.textContent = data.status === 'current' ? 'نسخهٔ جدیدتری پیدا نشد.'
        : data.status === 'throttled' ? 'مرورگر فعلاً اجازهٔ بررسی دوباره نمی‌دهد. کمی بعد تلاش کنید.'
        : 'بررسی انجام نشد. اتصال اینترنت را چک کنید و دوباره تلاش کنید.';
    }
    let manual = false;
    button.addEventListener('click', async () => {
      manual = true;
      button.disabled = true;
      result.hidden = false;
      result.textContent = 'در حال بررسی…';
      try { render(await request('manual'), true); }
      catch { render({status:'error'}, true); }
      finally { button.disabled = false; }
    });
    request('read').then(data => { if (!manual) render(data, false); }).catch(() => {});
    return;
  }

  let notice, active = false, revision = 0, timer;
  function clear() {
    notice?.remove();
    notice = undefined;
  }
  async function refresh(action) {
    if (!active || !chrome.runtime.id) return;
    const id = ++revision;
    try {
      const data = await request(action);
      const {vpDismissedRelease} = await chrome.storage.local.get('vpDismissedRelease');
      if (id !== revision || !active) return;
      if (!data.version || data.version === vpDismissedRelease) return clear();
      if (notice?.dataset.version === data.version) return;
      clear();
      notice = document.createElement('div');
      notice.id = 'vp-update-notice';
      notice.dataset.version = data.version;
      notice.dir = 'rtl';
      notice.setAttribute('role','status');
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = '×';
      close.setAttribute('aria-label','بستن اعلان این نسخه');
      close.addEventListener('click', () => {
        clear();
        chrome.storage.local.set({vpDismissedRelease:data.version}).catch(() => {});
      });
      notice.append(...details(data), close);
      document.body.append(notice);
    } catch { /* Offline or the extension has reloaded. Leave playback alone. */ }
  }
  function sync() {
    const enabled = document.documentElement.classList.contains('vp-active');
    if (enabled === active) return;
    active = enabled;
    if (!active) {
      revision++;
      clearInterval(timer);
      clear();
      return;
    }
    refresh('auto');
    timer = setInterval(() => {
      if (!document.hidden) refresh('auto');
    }, 6 * 3600000);
  }
  function start() {
    new MutationObserver(sync).observe(document.documentElement, {attributes:true, attributeFilter:['class']});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && (changes.vpRelease || changes.vpDismissedRelease)) refresh('read');
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh('auto'); });
    sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once:true});
  else start();
})();
