// Only this worker contacts an update source. The class never supplies a URL or payload.
'use strict';
const installed = chrome.runtime.getManifest().version;
const storeId = 'lmnpaidmggpiekcofagnhdfbffldacof';
const store = chrome.runtime.id === storeId || !!chrome.runtime.getManifest().update_url;
const channel = store ? 'store' : 'github';
const cacheKey = 'vpRelease';
const hour = 3600000;
let pending;

function valid(version) {
  return typeof version === 'string' && /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){0,3}$/.test(version)
    && version.split('.').every(part => Number(part) <= 65535);
}

function newer(version, base) {
  if (!valid(version)) return false;
  const a = version.split('.').map(Number), b = base.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff) return diff > 0;
  }
  return false;
}

async function cached() {
  const data = (await chrome.storage.local.get(cacheKey))[cacheKey];
  return data?.channel === channel && data.installed === installed ? data : {};
}

async function remember(version, failed = false) {
  await chrome.storage.local.set({[cacheKey]: {
    installed, channel, version, failed, checked: Date.now()
  }});
}

async function githubVersion() {
  const response = await fetch('https://api.github.com/repos/ashix99/vadana-plus/releases/latest', {
    credentials:'omit', referrerPolicy:'no-referrer', redirect:'error',
    cache:'no-store', signal:AbortSignal.timeout(10000)
  });
  if (!response.ok) throw Error('release unavailable');
  const release = await response.json();
  const version = release.tag_name?.replace(/^v/, '');
  if (release.draft !== false || release.prerelease !== false || !valid(version) ||
      !release.assets?.some(asset => asset.name === 'vadana-class-plus-' + version + '.zip' &&
        asset.state === 'uploaded' && asset.size > 0)) throw Error('no installable release');
  return version;
}

// For store installations the browser already polls. Only a user click requests a fresh check.
async function check(manual) {
  const previous = await cached();
  if (store) {
    if (newer(previous.version, installed) || !manual) return;
    const result = await chrome.runtime.requestUpdateCheck();
    if (result.status === 'throttled') return 'throttled';
    if (result.status === 'update_available' && newer(result.version, installed)) {
      await remember(result.version);
    } else if (result.status !== 'no_update') return 'error';
    return;
  }
  const age = Date.now() - previous.checked;
  if (!manual && age >= 0 && age < (previous.failed ? hour / 4 : 6 * hour)) return;
  try {
    await remember(await githubVersion());
  } catch {
    // A transient failure must never turn a known update into "up to date".
    await remember(previous.version || '', true);
    return 'error';
  }
}

if (store) chrome.runtime.onUpdateAvailable.addListener(({version}) => {
  if (newer(version, installed)) remember(version).catch(() => {});
});

async function result(action) {
  let status;
  if (action !== 'read') {
    const manual = action === 'manual';
    if (manual && pending && !pending.manual) await pending.task;
    if (!pending) pending = {manual, task:check(manual).finally(() => { pending = undefined; })};
    status = await pending.task;
  }
  const {version, failed} = await cached();
  const available = newer(version, installed);
  return {
    channel, version:available ? version : '',
    status:status || (failed ? 'error' : available ? 'available' : 'current')
  };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message?.type !== 'vp-update' ||
      !['read','auto','manual'].includes(message.action)) return;
  if (message.action === 'manual' && sender.url !== chrome.runtime.getURL('popup.html')) return;
  result(message.action).then(reply, () => reply({status:'error'}));
  return true;
});
