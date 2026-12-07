const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(__dirname+'/../app.js','utf8');const controls={};let nextId=0,modal='',title='',saves=0,confirmed=true;
const list={id:'w',store:'Listen. · Werken',name:'Werken',workGroups:[{id:'wg-a',name:'2a',children:['Kind A','Kind B']},{id:'wg-b',name:'4a',children:['Kind A']}]};
const ctx={state:{lists:[list],items:[{id:'old',listId:'w',text:'Holz schleifen',amount:'["cb1","2026-11-30","wg-a"]',done:true,updatedAt:10}],pending:[]},isCraftbook:l=>l?.store==='Listen. · Werken',workClassOpen:new Map(),classbookOpenWeeks:new Map(),classbookViewedWeek:null,uid:()=> 'p-'+(++nextId),Date,Map,Set,Math,Number,JSON,console,esc:s=>String(s??'').replace(/[<>&"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c])),listItems:id=>ctx.state.items.filter(i=>i.listId===id),openModal:(t,h)=>{title=t;modal=h},closeModal(){},persist:()=>saves++,$:sel=>controls[sel]||(controls[sel]={}),alertToast(){},confirmDeletion:async()=>confirmed,save(){},syncItem(){},isClassbook:l=>l?.store==='Listen. · Werken',classbookReady:new Set()};
ctx.isGroupbook=()=>false;ctx.workClassEditing=null;vm.createContext(ctx);vm.runInContext(src.slice(src.indexOf('function workChildKey'),src.indexOf('function refreshClassbookWeek')),ctx);const run=code=>vm.runInContext(code,ctx);ctx.list=list;
function create(name,group='wg-a'){run(`workProjectCreateModal(list,${JSON.stringify(group)})`);controls['#workProjectForm'].onsubmit({preventDefault(){},currentTarget:{elements:{projectName:{value:name}}}});return list.workGroups.find(g=>g.id===group).projects.at(-1).id;}
function check(project,child,done,group='wg-a'){run(`workProjectModal(list,${JSON.stringify(group)},${JSON.stringify(project)})`);controls['#workProjectChildren'].onchange({target:{matches:selector=>selector==='input[data-child]',dataset:{child},checked:done}});}
const first=create('Untersetzer'),second=create('Nagelbild'),other=create('Untersetzer','wg-b');
check(first,'kind a',true);assert.deepEqual(Array.from(list.workGroups[0].projects[0].completed),['kind a']);assert.equal(list.workGroups[0].projects[1].completed.length,0);assert.equal(list.workGroups[1].projects[0].completed.length,0);assert(saves>0);
run(`workProjectModal(list,'wg-a','${first}')`);assert(modal.includes('data-child="kind a" checked'));assert(!modal.includes('data-child="kind b" checked'));assert.equal(controls['#workProjectProgress'].textContent,'1 / 2 fertig');
list.workGroups[0].children=['Kind B','Kind A'];assert.equal(run(`workProjectProgress(workGroupsFor(list)[0],workGroupsFor(list)[0].projects[0]).done`),1);
run("workGroupModal(list,'wg-a')");controls['#workGroupForm'].onsubmit({preventDefault(){},currentTarget:{elements:{groupName:{value:'2b'},children:{value:'Kind B\nKind A\nKind C'}}}});assert.equal(list.workGroups[0].name,'2b');assert.equal(list.workGroups[0].projects[0].id,first);assert.equal(list.workGroups[0].projects[0].completed[0],'kind a');assert.equal(ctx.state.items[0].text,'Holz schleifen');
check(first,'kind a',false);assert.equal(list.workGroups[0].projects[0].completed.length,0);check(first,'kind b',true);
run(`workProjectModal(list,'wg-a','${first}')`);controls['#workProjectRename'].onclick();controls['#workProjectRenameForm'].onsubmit({preventDefault(){},currentTarget:{elements:{projectName:{value:'Untersetzer neu'}}}});assert.equal(list.workGroups[0].projects[0].name,'Untersetzer neu');assert.equal(list.workGroups[0].projects[0].completed[0],'kind b');
const html=run('classbookHTML(list)');assert(html.includes('class="work-class"'));assert(html.includes('Untersetzer neu'));assert(html.includes('Wochenprotokoll'));assert(html.includes('Holz schleifen'));assert(!html.includes('Kind A'));assert(!run('classbookText(list)').includes('Kind A'));
// Assessment is separate from completion and isolated by class and project.
run(`workProjectModal(list,'wg-a','${first}')`);
controls['#workProjectChildren'].onchange({target:{matches:s=>s==='select[data-grade-child]',dataset:{gradeChild:'kind a'},value:'+'}});
assert.equal(list.workGroups[0].projects[0].grades['kind a'],'+');
assert.equal(list.workGroups[0].projects[0].completed.includes('kind a'),false);
assert.equal(Object.keys(list.workGroups[0].projects[1].grades).length,0);
assert.equal(Object.keys(list.workGroups[1].projects[0].grades).length,0);
run(`workProjectModal(list,'wg-a','${first}')`);assert(modal.includes('value="+" selected'));
run(`workGradesModal(list,'wg-a')`);assert(modal.includes('work-grades-table'));assert(modal.includes('Untersetzer neu'));assert(modal.includes('0 offen')||modal.includes('1 offen'));
const totals={};controls['.work-grades-table'].onchange({target:{matches:()=>true,dataset:{gradeChild:'kind b',gradeProject:first},value:'~',closest:()=>({querySelector:()=>totals})}});
assert.equal(list.workGroups[0].projects[0].grades['kind b'],'~');assert(totals.textContent.includes('1× ~'));
controls['.work-grades-table'].onchange({target:{matches:()=>true,dataset:{gradeChild:'kind b',gradeProject:first},value:'-',closest:()=>({querySelector:()=>totals})}});assert.equal(list.workGroups[0].projects[0].grades['kind b'],'-');
controls['.work-grades-table'].onchange({target:{matches:()=>true,dataset:{gradeChild:'kind b',gradeProject:first},value:'',closest:()=>({querySelector:()=>totals})}});assert(!Object.hasOwn(list.workGroups[0].projects[0].grades,'kind b'));
assert.equal(run("setWorkProjectGrade(workProjectContext(list,'wg-a','"+first+"'),'unbekannt','+')"),false);
assert.equal(run("setWorkProjectGrade(workProjectContext(list,'wg-a','"+first+"'),'kind a','5')"),false);
assert.equal(run("cleanWorkGrades({' KIND A ':'+','kind b':'5'})['kind a']"),'+');
assert.equal(run("Object.keys(cleanWorkGrades(['+'])).length"),0);
(async()=>{
  run(`workProjectModal(list,'wg-a','${second}')`);confirmed=false;await controls['#workProjectDelete'].onclick();assert.equal(list.workGroups[0].projects.length,2);
  confirmed=true;await controls['#workProjectDelete'].onclick();assert.equal(list.workGroups[0].projects.length,1);assert.equal(list.workGroups[0].projects[0].completed[0],'kind b');
  const backup={format:'einkauf-v1',data:{version:1,lists:ctx.state.lists,items:ctx.state.items}};ctx.file={text:async()=>JSON.stringify(backup)};ctx.initial=()=>({version:1,lists:[],items:[],pending:[]});ctx.LIST_COLORS=new Map();ctx.departments=[];ctx.confirm=()=>true;ctx.planDrafts=new Map();ctx.listeners=new Map();ctx.listArea=()=> 'school';ctx.isDishes=()=>false;
  vm.runInContext(src.slice(src.indexOf('async function restore('),src.indexOf('// Firebase cloud.')),ctx);await run('restore(file)');assert.equal(ctx.state.lists[0].workGroups[0].projects[0].completed[0],'kind b');assert.equal(ctx.state.lists[0].workGroups[0].projects[0].name,'Untersetzer neu');assert.equal(ctx.state.items[0].text,'Holz schleifen');assert.equal(ctx.state.lists[0].workGroups[0].children.length,3);
  assert.equal(ctx.state.lists[0].workGroups[0].projects[0].grades['kind a'],'+');
  console.log('PASS: independent per-project/per-class checks; immediate save; roster reorder/add; class/project rename; cancel/delete; class bento rendering; old lessons and full backup restored');
})().catch(error=>{console.error(error);process.exitCode=1;});
