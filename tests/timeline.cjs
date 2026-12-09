const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../extension/timeline.js'), 'utf8'), context);
const { build, project, createCollector } = context.window.VadanaTimeline;
const plain = x => JSON.parse(JSON.stringify(x));
const event = (time, name, ...args) => [{ time: time * 1000, name }, ...args];
const layout = (id, pods) => ({ savedState: { roomLayoutID: id }, layouts: { [id]: { modules: Object.fromEntries(pods.map(p => [p, { indexInfo: { type: 'FtContent' } }])) } } });
const select = (time, content, id = '20') => ({ time, kind: 'share', id, data: { content } });
const base = () => ({ start: 0, end: 100, ready: true, broken: false,
  index: [event(0, 'layoutManagerSerialized', layout('L1', ['20']))],
  pods: { 20: { complete: true, events: [select(0, -1)] } } });
const spans = x => plain(build(x)).map(s => [s.start, s.end, s.kind]);

let input = base();
input.index.push(event(20, 'VoipId_Mainstream', 'playStream', ['a']), event(80, 'VoipId_Mainstream', 'stopStream', ['a']));
input.pods[20].events.push(select(40, 7), select(60, -1));
assert.deepEqual(spans(input), [[0,20,'none'],[20,40,'audio'],[40,60,'both'],[60,80,'audio'],[80,100,'none']]);
console.log('PASS four colors: no content, audio only, picture only, overlap');

input = base(); input.pods[20].events.push(select(10, 7), select(50, -1));
input.index.push(event(20, 'UVId_Mainstream', 'playStream', ['a']), event(30, 'UVId_Mainstream', 'stopStream', ['a']));
assert.deepEqual(spans(input), [[0,10,'none'],[10,20,'video'],[20,30,'both'],[30,50,'video'],[50,100,'none']]);
input = base();
for (const [t, method, id] of [[20,'playStream','a'],[30,'playStream','b'],[40,'stopStream','a'],[50,'stopStream','b']]) input.index.push(event(t, 'VoipId_Mainstream', method, [id]));
assert.deepEqual(spans(input), [[0,20,'none'],[20,50,'audio'],[50,100,'none']]);
input = base(); input.index.push(event(10,'telephonyRecordingStarted', {}), event(60,'telephonyRecordingStopped'));
assert.deepEqual(spans(input), [[0,10,'none'],[10,60,'audio'],[60,100,'none']]);
console.log('PASS VoIP/UV/telephony lifecycles and simultaneous microphones');

input = base(); input.ready = false;
assert.deepEqual(spans(input), [[0,100,'unknown']]);
input = base(); input.broken = true;
assert.deepEqual(spans(input), [[0,100,'unknown']]);
input = base(); input.pods[20].complete = false;
assert.deepEqual(spans(input), [[0,100,'unknown']]);
input = base(); delete input.pods[20];
assert.deepEqual(spans(input), [[0,100,'unknown']]);
input = base(); input.index.push(event(20, 'VoipId_Mainstream', 'unknownFutureMethod', []));
assert.deepEqual(spans(input), [[0,20,'none'],[20,100,'unknown']]);
console.log('PASS unknown/broken/partial data never mislabeled as no content');

input = base(); input.pods[20].events.push(select(10, 7));
input.index.push(event(40, 'layoutAdded', 'L2'), event(50, 'roomLayoutChanged', 'L2'), event(80, 'roomLayoutChanged', 'L1'));
assert.deepEqual(spans(input), [[0,10,'none'],[10,50,'video'],[50,80,'none'],[80,100,'video']]);
input = base(); input.pods[20].events.push({time:15,kind:'share',id:'20',data:{board:true}}, {time:25,kind:'share',id:'20',data:{board:false}});
assert.deepEqual(spans(input), [[0,15,'none'],[15,25,'video'],[25,100,'none']]);
input = base(); input.start = 30; input.end = 60;
input.pods[20].events.push(select(20, 7), select(50, -1));
assert.deepEqual(spans(input), [[30,50,'video'],[50,60,'none']]);
console.log('PASS layout visibility, whiteboard mode and recording offsets');

input = base();
input.index[0] = event(0, 'layoutManagerSerialized', {savedState:{roomLayoutID:'L1'}, layouts:{L1:{modules:{4:{indexInfo:{type:'FtStage'}}}}}});
assert.deepEqual(spans(input), [[0,100,'none']]);
console.log('PASS camera pods excluded from the requested picture definition');

input = base(); input.pods[20].events.push(select(10, 7), select(50, -1));
const edit = t => t < 20 ? t : t < 40 ? 20 : t - 20;
const projected = plain(project(build(input), 0, 100, edit));
assert.deepEqual(projected, [{left:0,right:.125,kind:'none'},{left:.125,right:.375,kind:'video'},{left:.375,right:1,kind:'none'}]);
console.log('PASS deleted recording sections projected onto native edited timeline');

const collector = createCollector();
let controller = { recordingStartTime: 0, recordingStopTime: 100,
  playbackMgr: { indexInfo: base().index, indexStreamHandler: { indexLoaded: true, brokenData: false } },
  podStreamHandlerFactory: { podPlaybackTable: { 20: { psc: { eventQBuffering: false, eventQ: [
    {time:0,eventName:'setContentSo',params:{0:[{name:'ctID',code:'change',newValue:-1}]}},
    {time:10000,eventName:'setContentSo',params:{0:[{name:'ctID',code:'change',newValue:7}]}}
  ] } } } }
};
assert.deepEqual(spans(collector(controller)), [[0,10,'none'],[10,100,'video']]);
controller.podStreamHandlerFactory.podPlaybackTable = {};
assert.deepEqual(spans(collector(controller)), [[0,10,'none'],[10,100,'video']]);
console.log('PASS native array-like SO changes and metadata retained across layout changes');
