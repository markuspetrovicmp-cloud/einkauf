const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/../app.js','utf8');
const helpers=source.slice(source.indexOf('function cleanWorkGroups'),source.indexOf('function refreshClassbookWeek'));
let stamp='2026-12-03T11:00:00+01:00';class Clock extends Date{constructor(...a){super(...(a.length?a:[stamp]));}static now(){return new Date(stamp).getTime();}}
const host={innerHTML:'',querySelectorAll:()=>[]};let saved=0,modal='',title='',closed=0;const controls={};
const cb={id:'classbook',name:'Turnstunden',store:'Listen. · Klassenbuch'},shopping={id:'shop',name:'Einkauf',store:'Hofer'},todo={id:'todo',name:'To-do',store:'Listen. · To-do'},dishes={id:'food',name:'Gerichte',store:'Listen. · Gerichte'};
const ctx={uid:()=> '11111111-2222-3333-4444-555555555555',isCraftbook:l=>l?.store==='Listen. · Werken',classbookOpenWeeks:new Map(),classbookViewedWeek:null,classbookReady:new Set(),Date:Clock,console,Map,Set,JSON,Number,Math,state:{lists:[shopping,todo,dishes,cb],items:[{id:'one',listId:'shop',text:'Milch',amount:'1 l',done:false,updatedAt:10},{id:'two',listId:'todo',text:'Anrufen',amount:'',done:true,updatedAt:20}],pending:[]},isClassbook:l=>['Listen. · Klassenbuch','Listen. · Werken'].includes(l?.store),isTodo:l=>l?.store==='Listen. · To-do',isDishes:l=>l?.store==='Listen. · Gerichte',isShopping:l=>l?.store==='Hofer',listItems:id=>ctx.state.items.filter(i=>i.listId===id),esc:s=>String(s??'').replace(/[<>&"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c])),save:()=>saved++,syncItem:(l,i,op)=>{if(l.sharedId)ctx.state.pending.push({op,payload:{text:i.text,amount:i.amount,done:i.done,updatedAt:i.updatedAt}})},openModal:(t,h)=>{title=t;modal=h},closeModal:()=>closed++,persist:()=>saved++,$:sel=>sel==='#listCards'?host:controls[sel]||(controls[sel]={}),draggedItem:null,tileDrag:null,active:()=>shopping,openedLists:new Set(),shownDone:new Set(),applyTileEditMode(){},listColor:()=> 'sage',navigator:{onLine:false},cloudUser:null,document:{activeElement:null},departmentHTML:items=>items.map(i=>i.text).join(''),itemHTML:i=>i.text,weekPlanHTML:()=>'',colorField:()=>'',shareText(){},pairModal(){},removeList(){},clipboardText(){},alertToast(){}};
vm.createContext(ctx);vm.runInContext(helpers,ctx);const run=code=>vm.runInContext(code,ctx);
assert.equal(run("classbookWeek('2026-12-06')"),'2026-11-30');assert.equal(run("classbookWeek('2026-12-07')"),'2026-12-07');assert.equal(run("classbookWeekLabel('2026-12-28').title"),'KW 53 · 2026');assert.equal(run("classbookWeekLabel('2027-01-04').title"),'KW 1 · 2027');
const unchanged=JSON.stringify(ctx.state.items);assert.equal(run('ensureClassbookWeeks()'),true);assert.equal(ctx.state.items.length,4);assert.equal(run('ensureClassbookWeeks()'),false);assert.equal(JSON.stringify(ctx.state.items.filter(i=>i.listId!=='classbook')),unchanged);
let rows=ctx.state.items.filter(i=>i.listId==='classbook');assert.equal(rows.length,2);assert(rows.every(i=>i.text && i.amount.length<=100 && i.id.length<=80));
const one=rows[0];run(`classbookEntryModal(${JSON.stringify(one.id)})`);assert(title.includes('GS1'));controls['#classbookEntryForm'].onsubmit({preventDefault(){},currentTarget:{elements:{lesson:{value:'Geräteparcours <Klettern>'}}}});assert(one.done);assert.equal(one.text,'Geräteparcours <Klettern>');assert.equal(closed,1);
ctx.cb=cb;let html=run('classbookHTML(cb)');assert(html.includes('Geräteparcours &lt;Klettern&gt;'));assert(!html.includes('checkbox'));assert(!html.includes('data-act="toggle"'));assert(html.includes('GS1')&&html.includes('GS2'));
stamp='2026-12-07T18:00:00+01:00';assert.equal(run('ensureClassbookWeeks()'),true);assert.equal(run('ensureClassbookWeeks()'),false);assert.equal(ctx.state.items.filter(i=>i.listId==='classbook').length,4);assert.equal(one.text,'Geräteparcours <Klettern>');html=run('classbookHTML(cb)');assert(html.indexOf('KW 50')<html.indexOf('KW 49'));
// Reload from backup/local storage keeps the week keys, content and two slots per week.
ctx.state=JSON.parse(JSON.stringify(ctx.state));assert.equal(run('ensureClassbookWeeks()'),false);assert.equal(run('classbookText(cb)').includes('GS1: Geräteparcours <Klettern>'),true);
ctx.state.lists.find(l=>l.id==='classbook').sharedId='shared';ctx.classbookReady.add('shared');stamp='2026-12-14T18:00:00+01:00';assert.equal(run('ensureClassbookWeeks()'),true);assert.equal(ctx.state.pending.length,2);assert(ctx.state.pending.every(t=>Object.keys(t.payload).sort().join(',')==='amount,done,text,updatedAt'));
// Render all four list types, without an add/checkoff/import area in the classbook.
vm.runInContext(source.slice(source.indexOf('function render()'),source.indexOf('// Weekly classbook')),ctx);run('render()');const fragment=host.innerHTML.split('data-kind="classbook"')[1];assert(fragment.includes('classbook-weeks'));assert(!fragment.includes('<form class="card-add">'));assert(!fragment.includes('done-accordion'));assert(host.innerHTML.includes('data-kind="shopping"'));assert(host.innerHTML.includes('data-kind="todo"'));assert(host.innerHTML.includes('data-kind="dishes"'));
assert(source.includes('value="classbook"'));assert.equal(ctx.state.items.find(i=>i.id==='two').done,true);
console.log('PASS: ISO weeks/year rollover; two slots once per week; edit/escape; old weeks and other types retained; local reload; Firebase payload compatibility; four-type render');
// A cold shared-list load must not upload blank slots over an existing remote lesson.
ctx.state={lists:[{id:'local',name:'Geteilt',store:'Listen. · Klassenbuch',sharedId:'remote'}],items:[],pending:[]};ctx.classbookReady.clear();assert.equal(run('ensureClassbookWeeks()'),true);assert.equal(ctx.state.pending.length,0);
const callbacks={};ctx.cloud={};ctx.listeners=new Map();ctx.flushPending=()=>{};ctx.sharedRef=()=>({onSnapshot:(o,f)=>{callbacks.meta=f;return ()=>{}},collection:()=>({onSnapshot:(o,f)=>{callbacks.items=f;return ()=>{}}})});ctx.persist=()=>{saved++;run('ensureClassbookWeeks()')};
vm.runInContext(source.slice(source.indexOf('function watchList('),source.indexOf('async function startShare(')),ctx);run('watchList(state.lists[0])');
const remoteRow={...ctx.state.items[0],text:'Ballspiele',done:true,updatedAt:123};callbacks.items({metadata:{fromCache:false,hasPendingWrites:false},docs:[{id:remoteRow.id,data:()=>({text:remoteRow.text,amount:remoteRow.amount,done:true,updatedAt:123})}]});assert.equal(ctx.state.items.find(i=>i.id===remoteRow.id).text,'Ballspiele');assert.equal(ctx.state.items.filter(i=>i.listId==='local').length,2);assert.equal(ctx.state.pending.length,1);assert.equal(ctx.state.pending[0].payload.done,false);console.log('PASS: first Firebase snapshot preserves remote lesson; only missing empty slot queued');

const slotHTML=week=>run('classbookHTML(state.lists[0])').split('data-week="local|'+week+'"')[1]?.split('>')[0];
const previous=run("classbookWeek('2026-12-07')");
ctx.state.items.push({id:'older',listId:'local',text:'Fangspiele',amount:JSON.stringify(['cb1',previous,'GS1']),done:true,updatedAt:10});
assert(!slotHTML(previous).includes('open'));assert(slotHTML(run('classbookWeek()')).includes('open'));
ctx.classbookOpenWeeks.set('local|'+previous,true);assert(slotHTML(previous).includes('open'));
stamp='2026-12-21T18:00:00+01:00';run('ensureClassbookWeeks()');assert(!slotHTML(previous).includes('open'));assert(slotHTML(run('classbookWeek()')).includes('open'));assert.equal(ctx.state.items.find(i=>i.id==='older').text,'Fangspiele');
console.log('PASS: past weeks collapsed; manual expansion retained during week; rollover folds past and opens current; entries retained');

// Craft books create slots for configured groups and keep child rosters local.
const work={id:'craft',name:'Werken',store:'Listen. · Werken',workGroups:[]};ctx.state={lists:[work],items:[],pending:[]};ctx.work=work;
assert.equal(run('ensureClassbookWeeks()'),false);
assert(run('classbookHTML(work)').includes('Lege deine Werkgruppen an'));
run('workGroupModal(work)');controls['#workGroupForm'].onsubmit({preventDefault(){},currentTarget:{elements:{groupName:{value:'2a Gruppe 1'},children:{value:'Kind A\nKind B\nKind A\n\n'}}}});
assert.equal(work.workGroups.length,1);assert.deepEqual(Array.from(work.workGroups[0].children),['Kind A','Kind B']);run('ensureClassbookWeeks()');assert.equal(ctx.state.items.length,1);assert(ctx.state.items[0].id.length<=80);assert(ctx.state.items[0].amount.length<=100);
const lesson=ctx.state.items[0];run('classbookEntryModal(state.items[0].id)');assert(title.startsWith('2a Gruppe 1'));assert(modal.includes('Meine Werkstunde'));controls['#classbookEntryForm'].onsubmit({preventDefault(){},currentTarget:{elements:{lesson:{value:'Holz schleifen'}}}});assert.equal(lesson.text,'Holz schleifen');assert.equal(lesson.done,true);
html=run('classbookHTML(work)');assert(html.includes('2 Kinder'));assert(html.includes('Holz schleifen'));assert(!html.includes('Kind A'));assert(!run('classbookText(work)').includes('Kind A'));
const groupId=work.workGroups[0].id;run('workGroupModal(work,work.workGroups[0].id)');controls['#workGroupForm'].onsubmit({preventDefault(){},currentTarget:{elements:{groupName:{value:'2a neu'},children:{value:'Kind B'}}}});run('ensureClassbookWeeks()');assert.equal(ctx.state.items.length,1);assert.equal(work.workGroups[0].id,groupId);assert(run('classbookHTML(work)').includes('2a neu'));assert.equal(lesson.text,'Holz schleifen');
stamp='2026-12-28T18:00:00+01:00';run('ensureClassbookWeeks()');assert.equal(ctx.state.items.length,2);assert.equal(lesson.text,'Holz schleifen');
const restored=JSON.parse(JSON.stringify(work));ctx.restored=restored;assert.equal(run('cleanWorkGroups(restored.workGroups)[0].children[0]'),'Kind B');
// Use actual syncItem code: craft content never queues cloud writes.
vm.runInContext(source.slice(source.indexOf('function syncItem('),source.indexOf('function syncMeta(')),ctx);ctx.queueChange=()=>{throw Error('Craft data uploaded')};work.sharedId='unexpected';run('syncItem(work,state.items[0],"set")');
assert(source.includes('workGroups:isCraftbook(x)?cleanWorkGroups(x.workGroups):undefined'));
console.log('PASS: craft group setup, roster editing, unique weekly slots, rename stability, local backup fields, no children in weekly text/export or Firebase writes');
(async()=>{
  // Exercise the real restore path, rather than only serializing group objects.
  const backup={format:'einkauf-v1',data:{version:1,lists:ctx.state.lists,items:ctx.state.items}};
  ctx.file={text:async()=>JSON.stringify(backup)};ctx.initial=()=>({version:1,lists:[],items:[],pending:[]});ctx.LIST_COLORS=new Map([['sage','Salbei']]);ctx.departments=[];ctx.confirm=()=>true;ctx.planDrafts=new Map();
  vm.runInContext(source.slice(source.indexOf('async function restore('),source.indexOf('// Firebase cloud.')),ctx);
  await run('restore(file)');assert.equal(ctx.state.lists[0].workGroups[0].children[0],'Kind B');assert.equal(ctx.state.lists[0].sharedId,null);assert(ctx.state.items.some(i=>i.text==='Holz schleifen'));
  console.log('PASS: actual JSON backup restore preserves groups, children and past lessons');
})().catch(error=>{console.error(error);process.exitCode=1;});
