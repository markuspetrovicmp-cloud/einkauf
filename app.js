/* Einkauf — eine kleine, offline-first Listen-App im Wohin-Stil.
   Lizenz: Eigener Beispielcode. Firebase ist optional; ohne Konfiguration lokal nutzbar.
   Datenmodell v1; ausschließlich einzelne Artikel für konfliktarme Synchronisierung. */
(()=>{
'use strict';
const KEY='einkauf.bento.v1';
const THEME_KEY = 'listen.theme';
const THEMES = [['blue-orange','Blau–Orange'], ['sage-olive','Sage–Olive']];

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === 'sage-olive' ? '#fff8e7' : '#ede9df';
}

try { applyTheme(localStorage.getItem(THEME_KEY) === 'sage-olive' ? 'sage-olive' : 'blue-orange'); }
catch { applyTheme('blue-orange'); }
// Handschrift-Scan: URL deines Cloudflare-Workers (siehe scan-worker.js und README). Leer = nur einfache Texterkennung.
const SCAN_URL='';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random().toString(36).slice(2)}`;
const STORES=['Alle Geschäfte','Gurkerl','Hofer','Billa','Spar','Lidl','Bipa','dm','Müller','OBI'];
const storeOptions=()=>STORES.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('');
const LIST_COLORS = new Map([
  ['terracotta', 'Orange'],
  ['sage', 'Türkis'],
  ['honey', 'Meeresblau'],
  ['clay', 'Korallrot'],
  ['petrol', 'Tiefblau'],
  ['cream', 'Schieferblau']
]);

function listColor(list, index = state.lists.indexOf(list)) {
  const defaults = ['terracotta', 'sage', 'honey', 'petrol', 'clay', 'cream'];
  return LIST_COLORS.has(list.color) ? list.color : defaults[Math.max(0, index) % defaults.length];
}

function colorField(selected) {
  const sageNames = ['Terracotta', 'Salbei', 'Olive', 'Braun', 'Dunkeloliv', 'Elfenbein'];
  const sage = document.documentElement.dataset.theme === 'sage-olive';
  const options = [...LIST_COLORS].map(([id, name], index) =>
    `<label class="color-choice"><input type="radio" name="listColor" value="${id}" ${selected === id ? 'checked' : ''}><span data-color="${id}" aria-hidden="true"></span>${sage ? sageNames[index] : name}</label>`
  ).join('');
  return `<fieldset class="list-colors"><legend>Kachelfarbe</legend>${options}</fieldset>`;
}

const initial=()=>({version:1,area:'private',activeId:'woche',lists:[{id:'woche',name:'Wocheneinkauf',store:'Alle Geschäfte',sharedId:null},{id:'gurkerl',name:'Gurkerl',store:'Gurkerl',sharedId:null}],items:[],pending:[],entryBuffer:null});
let state=load(), showDone=false, firebaseReady=false, firebaseBusy=false, cloud=null, cloudUser=null, cloudError='',listeners=new Map(), scanStream=null,qrLoop=0,notifyTimer=null;
function load(){try{const a=JSON.parse(localStorage.getItem(KEY)); if(a && a.version===1 && Array.isArray(a.lists)&&Array.isArray(a.items))return {...initial(),...a,pending:Array.isArray(a.pending)?a.pending:[]};}catch(e){}return initial();}
function save(){try{localStorage.setItem(KEY,JSON.stringify(state));$('#saveStatus').textContent='Lokal gespeichert';}catch(e){$('#saveStatus').textContent='Achtung: Speichern im Browser gesperrt';}}
function alertToast(msg,ms=2800){const t=$('#toast');t.textContent=msg;t.classList.add('visible');clearTimeout(notifyTimer);notifyTimer=setTimeout(()=>t.classList.remove('visible'),ms);}
function active(){const lists=areaLists();return lists.find(x=>x.id===state.activeId)||lists[0];}
function listItems(id){return state.items.filter(x=>x.listId===id);}
function openModal(title,content){$('#modalTitle').textContent=title;$('#modalBody').innerHTML=content;$('#overlay').hidden=false;}
function closeModal(){stopDictation();stopScan();$('#overlay').hidden=true;$('#modalBody').innerHTML='';}
function formVal(name){return document.querySelector(`[name="${name}"]`)?.value?.trim()||'';}
const openedLists=new Set(), shownDone=new Set();
// Store metadata travels with shared lists under the existing Firestore schema.
const TODO_STORE = 'Listen. · To-do';
const isTodo = list => list?.store === TODO_STORE;
const DISH_STORE = 'Listen. · Gerichte';
const isDishes = list => list?.store === DISH_STORE;
const CLASSBOOK_STORE = 'Listen. · Klassenbuch';
const CRAFTBOOK_STORE = 'Listen. · Werken';
const GROUPBOOK_STORE = 'Listen. · Gruppenbuch';
const isGroupbook = list => list?.store === GROUPBOOK_STORE;
const isCraftbook = list => list?.store === CRAFTBOOK_STORE;
const classbookReady = new Set();
const classbookOpenWeeks = new Map();
const workClassOpen = new Map();
let workClassEditing = null;
let workClassDrag = null;
let workClassPress = null;
let workClassDragFrame;
let classbookViewedWeek = null;
const isClassbook = list => list?.store === CLASSBOOK_STORE || isCraftbook(list) || isGroupbook(list);
const isShopping = list => !isTodo(list) && !isDishes(list) && !isClassbook(list);

const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'];
const planDrafts = new Map();
const dishKey = name => name.trim().toLocaleLowerCase('de-AT').replace(/\s+/g, ' ');

function availableDishes(list, excluded = []) {
  const seen = new Set(excluded.filter(Boolean).map(dishKey));
  return listItems(list.id).map(item => item.text.trim()).filter(name => {
    const key = dishKey(name);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function drawDish(pool) {
  return pool.splice(Math.floor(Math.random() * pool.length), 1)[0] ?? '';
}

function newWeekPlan(list) {
  const pool = availableDishes(list);
  return WEEKDAYS.map(() => drawDish(pool));
}

const ingredientUnits = new Map([
  ['kg', ['g', 1000]], ['g', ['g', 1]], ['l', ['ml', 1000]],
  ['liter', ['ml', 1000]], ['ml', ['ml', 1]],
  ['stück', ['', 1]], ['stk', ['', 1]], ['st', ['', 1]],
  ['', ['', 1]], ['x', ['', 1]], ['×', ['', 1]]
]);

function collectIngredients(list, plan) {
  const dishes = listItems(list.id);
  const missing = [];
  const totals = new Map();
  for (const name of plan.filter(Boolean)) {
    const dish = dishes.find(item => dishKey(item.text) === dishKey(name));
    const lines = cleanLines(dish?.ingredients);
    if (!lines.length) missing.push(name);
    for (const line of lines) {
      const {text, amount} = splitQuantity(line);
      const match = amount.match(/^(\d+(?:[,.]\d+)?)\s*(.*)$/);
      const unit = match?.[2].toLowerCase().replace(/\.$/, '') ?? '';
      const [base, factor] = ingredientUnits.get(unit) ?? [unit, 1];
      const quantity = match ? Number(match[1].replace(',', '.')) * factor : null;
      const key = JSON.stringify([dishKey(text), match ? base : amount, !!match]);
      const entry = totals.get(key) ?? {text, amount, base, total: 0, numeric: !!match};
      if (match) entry.total += quantity;
      totals.set(key, entry);
    }
  }
  const format = new Intl.NumberFormat('de-AT', {useGrouping: false, maximumFractionDigits: 6});
  const entries = [...totals.values()].map(({text, amount, base, total, numeric}) => {
    if (!numeric) return {text, amount};
    const largeUnit = total >= 1000 && (base === 'g' || base === 'ml');
    const unit = largeUnit ? (base === 'g' ? 'kg' : 'l') : base;
    return {text, amount: format.format(largeUnit ? total / 1000 : total) + (unit ? ' ' + unit : '')};
  });
  return {entries, missing};
}

function ingredientPreview(list, plan) {
  const shoppingLists = state.lists.filter(isShopping);
  if (!shoppingLists.length) return alertToast('Erstelle zuerst eine Einkaufsliste.');
  const {entries, missing} = collectIngredients(list, plan);
  const choices = entries.map(({text, amount}, index) =>
    `<label class="ingredient-option"><input type="checkbox" name="ingredient" value="${index}" checked>
      <span>${esc([amount, text].filter(Boolean).join(' '))}</span></label>`
  ).join('');
  openModal('Zutaten übernehmen', `
    ${missing.length ? `<p class="notice">Zutaten fehlen bei: ${esc(missing.join(', '))}</p>` : ''}
    ${entries.length ? `<form id="ingredientForm">
      <label class="field">Einkaufsliste<select name="ingredientList">
        ${shoppingLists.map(target => `<option value="${esc(target.id)}">${esc(target.name)}</option>`).join('')}
      </select></label>
      <p class="info">Wähle ab, was du schon daheim hast.</p>
      <div class="ingredient-options">${choices}</div>
      <button class="primary wide" type="submit">Auf die Einkaufsliste</button>
    </form>` : '<p class="info">Hinterlege zuerst Zutaten bei deinen Gerichten.</p>'}`);
  if (!entries.length) return;
  $('#ingredientForm').onsubmit = event => {
    event.preventDefault();
    const form = event.currentTarget;
    const target = state.lists.find(entry => entry.id === form.elements.ingredientList.value && isShopping(entry));
    if (!target) return alertToast('Diese Einkaufsliste ist nicht mehr verfügbar.');
    const selected = [...form.querySelectorAll('input[name="ingredient"]:checked')]
      .map(input => entries[Number(input.value)]);
    if (!selected.length) return alertToast('Wähle mindestens eine Zutat.');
    const count = addParsedItems(selected, target);
    closeModal();
    alertToast(count ? `${count} Zutaten zu „${target.name}“ hinzugefügt` : 'Diese Zutaten stehen bereits auf der Liste.');
  };
}

function weekPlanHTML(list) {
  const draft = planDrafts.get(list.id);
  const plan = draft ?? list.weekPlan;
  if (!plan) return '<button type="button" class="secondary wide" data-card-action="new-week">Wochenplan erstellen</button>';
  const rows = WEEKDAYS.map((day, index) => `<li>
    <div class="week-plan-label">
      <span class="week-plan-day">${day}</span>
      <strong class="week-plan-dish">${esc(plan[index] || '—')}</strong>
    </div>
    <button type="button" data-card-action="reroll-day" data-day="${index}"
      aria-label="${day} neu würfeln" title="${day} neu würfeln"
      ${availableDishes(list, plan).length ? '' : 'disabled'}>⟳</button>
  </li>`).join('');
  return `<section class="week-plan item-department" aria-label="Wochenplan">
    <h3><span>Wochenplan</span></h3>
    <ul>${rows}</ul>
    <div class="modal-actions">
      <button type="button" class="secondary" data-card-action="new-week">Neu mischen</button>
      ${draft ? '<button type="button" class="primary" data-card-action="save-week">Speichern</button>' : ''}
      <button type="button" class="secondary" data-card-action="copy-week">Kopieren</button>
      <button type="button" class="secondary" data-card-action="share-week">Teilen</button>
      <button type="button" class="secondary wide" data-card-action="ingredients-week">Zutaten auf die Einkaufsliste</button>
    </div>
  </section>`;
}

async function weekAction(list, action, button) {
  const plan = planDrafts.get(list.id) ?? list.weekPlan;
  if (action === 'ingredients-week') return ingredientPreview(list, plan);
  if (action === 'new-week') {
    if (!availableDishes(list).length) return alertToast('Füge zuerst ein Gericht hinzu.');
    const proposal = newWeekPlan(list);
    if (plan && proposal[1] && proposal.every((dish, index) => dish === plan[index])) {
      [proposal[0], proposal[1]] = [proposal[1], proposal[0]];
    }
    planDrafts.set(list.id, proposal);
    render();
  } else if (action === 'reroll-day') {
    const index = Number(button.dataset.day);
    const replacement = drawDish(availableDishes(list, plan));
    if (!replacement) return;
    const draft = [...plan];
    draft[index] = replacement;
    planDrafts.set(list.id, draft);
    render();
  } else if (action === 'save-week') {
    list.weekPlan = [...plan];
    planDrafts.delete(list.id);
    persist();
    alertToast('Wochenplan gespeichert');
  } else {
    const message = WEEKDAYS.map((day, index) => day + ': ' + (plan[index] || '—')).join('\n');
    if (action === 'share-week') return shareText('Wochenplan', message);
    try {
      await clipboardText(message);
      alertToast('Wochenplan kopiert');
    } catch {
      alertToast('Kopieren nicht verfügbar');
    }
  }
}



function overviewSize(count, width, height) {
  const gap = 8;
  let columns = 2;
  let rows = Math.ceil(count / columns);
  const rowSpace = () => (height - (rows - 1) * gap) / rows;
  while (columns < 4 && count > columns && rowSpace() < 84) {
    columns++;
    rows = Math.ceil(count / columns);
  }
  const tileWidth = (width - (columns - 1) * gap) / columns;
  return {columns, tileHeight: Math.max(44, Math.floor(Math.min(tileWidth, rowSpace())))};
}

function fitListOverview() {
  const grid = $('#listCards');
  const footer = grid.nextElementSibling;
  const app = $('#app');
  const appStyle = getComputedStyle(app);
  const bottomSpace = (parseFloat(appStyle.marginBottom) || 0) +
    (parseFloat(appStyle.paddingBottom) || 0);
  const height = innerHeight - (grid.getBoundingClientRect().top + scrollY) -
    (footer?.offsetHeight || 0) - bottomSpace - 2;
  const {columns, tileHeight} = overviewSize(grid.children.length, grid.clientWidth, height);
  grid.style.setProperty('--overview-columns', columns);
  grid.style.setProperty('--overview-tile-height', tileHeight + 'px');
  grid.classList.toggle('overview-compact', tileHeight < 100 || columns > 2);
  grid.classList.toggle('overview-title-only', tileHeight < 66);
}


function currentArea(){return state.area==='school'?'school':'private';}
function listArea(list){return isClassbook(list)?'school':list?.area==='school'?'school':'private';}
function areaLists(){return state.lists.filter(list=>listArea(list)===currentArea());}
function prepareListAreas(){
  let changed=false;
  state.lists.forEach((list,index)=>{
    const area=listArea(list);
    if(list.area!==area){list.area=area;changed=true;}
    if(!LIST_COLORS.has(list.color)){list.color=listColor(list,index);changed=true;}
  });
  if(state.area!==currentArea()){state.area=currentArea();changed=true;}
  if(changed)save();
}
function updateAreaTabs(){
  const area=currentArea();
  document.querySelectorAll('[data-list-area]').forEach(button=>{
    const selected=button.dataset.listArea===area;
    button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;
  });
  const host=$('#listCards');host.setAttribute('aria-labelledby',area==='school'?'schoolTab':'privateTab');
  const empty=$('#areaEmpty');empty.hidden=areaLists().length>0;
  empty.textContent=area==='school'?'Deine Schullisten haben hier Platz. Lege Turnen, Werken oder eine To-do-Liste an.':'Lege deine erste private Liste an.';
}
function switchArea(area){
  if(!['private','school'].includes(area)||area===currentArea())return;
  if(workClassEditing)finishWorkClassEdit();
  if(tileEditing)exitTileEditMode();
  closeModal();cancelItemPress();openedLists.clear();
  state.area=area;state.activeId=areaLists()[0]?.id||null;
  save();render();fitListOverview();window.scrollTo(0,0);
}
function ensureSixWorkClasses(list){
  if(list.workClassesInitialized===true)return false;
  list.workClassesInitialized=true;
  const groups=workGroupsFor(list);
  if(groups.length>=6)return true;
  const names=new Set(groups.map(group=>group.name));
  for(let n=1;groups.length<6;n++){
    const name='Klasse '+n;
    if(names.has(name))continue;
    names.add(name);groups.push({id:'wg-'+uid(),name,children:[]});
  }
  list.workGroups=groups;return true;
}

function render(){if(draggedItem || tileDrag || workClassDrag)return;if(workClassEditing && !openedLists.has(workClassEditing))workClassEditing=null;prepareListAreas();ensureClassbookWeeks();updateAreaTabs();
 const host=$('#listCards');const typed={};host.querySelectorAll('.card-add input').forEach(i=>{if(i.value)typed[i.closest('.list-card').dataset.list]=i.value;});const focusList=document.activeElement?.closest?.('.card-add')?.closest('.list-card')?.dataset.list;host.innerHTML=areaLists().map(l=>{const all=listItems(l.id),todo=all.filter(x=>!x.done),done=all.filter(x=>x.done);return `<details name="einkauf-lists" class="list-card" data-kind="${isClassbook(l)?'classbook':isDishes(l)?'dishes':isTodo(l)?'todo':'shopping'}" data-color="${listColor(l)}" data-list="${esc(l.id)}" ${openedLists.has(l.id)?'open':''}><summary><span class="list-name">${esc(l.name)}</span><span class="open-count">${isGroupbook(l)?groupBookWeeks(l).length+' Wochen':isCraftbook(l)?workGroupsFor(l).length+' Klassen':isClassbook(l)?'GS1 · GS2':isDishes(l)?all.length+' Gerichte':todo.length+' offen'}</span><span class="card-chevron" aria-hidden="true"></span><button type="button" class="list-trash" data-card-action="delete-list" aria-label="Liste entfernen" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7"/></svg></button></summary><div class="card-top"><div class="card-meta"><span>${esc(l.sharedId?(cloudUser?(navigator.onLine?'Gemeinsam · verbunden':'Gemeinsam · offline'):'Gemeinsam · Anmeldung nötig'):'Privat · auf diesem Gerät')}</span><button data-card-action="menu" aria-label="Liste verwalten">⋯</button></div><div class="card-actions" ${!isShopping(l)?'hidden':''}><button data-card-action="scan">Zettel importieren</button><button class="gurkerl-copy" data-card-action="copy-gurkerl" ${todo.length ? '' : 'disabled'}>Für Gurkerl kopieren</button></div></div><div class="card-body">${isClassbook(l)?classbookHTML(l):`<form class="card-add"><input name="article" aria-label="${isDishes(l)?'Gericht':isTodo(l)?'Aufgabe':'Artikel'} für ${esc(l.name)}" placeholder="${isDishes(l)?'Gericht hinzufügen':isTodo(l)?'Aufgabe hinzufügen':'z. B. 500g Tofu'}" maxlength="140" autocomplete="off"><button class="dictation-mic" data-card-action="dictate" aria-label="Eintrag diktieren" type="button"><span aria-hidden="true">🎙</span></button><button aria-label="Eintrag hinzufügen" type="submit">+</button></form><div class="items">${isShopping(l)?departmentHTML(todo):(isDishes(l)?all:todo).map(item=>itemHTML(item,isDishes(l))).join('')}</div>${(isDishes(l)?!all.length:!todo.length)?`<p class="empty">${done.length?'Alles erledigt.':'Deine Liste ist noch leer.'}</p>`:''}${!isDishes(l)&&done.length?`<details class="done-accordion" ${shownDone.has(l.id)?'open':''}><summary>Erledigt · ${done.length}<span class="card-chevron" aria-hidden="true"></span></summary><div class="items done-items">${done.map(item=>itemHTML(item)).join('')}</div><button type="button" class="danger wide clear-done" data-card-action="clear-done">Erledigte löschen</button></details>`:''}${isDishes(l)?weekPlanHTML(l):''}<div class="card-secondary" ${isDishes(l)?'hidden':''}><button data-card-action="recipe">Aus Rezept</button><button data-card-action="share">Teilen</button><button data-card-action="export">Weitere Exporte</button></div>`}</div></details>`;}).join('');
 applyTileEditMode();
 host.querySelectorAll('.list-card').forEach(c=>{const v=typed[c.dataset.list];if(v!=null)c.querySelector('.card-add input').value=v;if(focusList&&c.dataset.list===focusList)c.querySelector('.card-add input').focus();});
 host.querySelectorAll('.list-card').forEach(el=>el.addEventListener('toggle',()=>{if(!el.isConnected)return;const id=el.dataset.list;if(el.open){if(!openedLists.has(id)){openedLists.clear();openedLists.add(id);state.activeId=id;save();window.scrollTo(0,0);}}else openedLists.delete(id);fitListOverview();if(workClassEditing && !openedLists.has(workClassEditing))finishWorkClassEdit();}));
 host.querySelectorAll('.work-class').forEach(el=>el.addEventListener('toggle',()=>{workClassOpen.set(el.dataset.classKey,el.open);}));
 host.querySelectorAll('.classbook-week').forEach(el=>el.addEventListener('toggle',()=>{classbookOpenWeeks.set(el.dataset.week,el.open);}));
 host.querySelectorAll('.done-accordion').forEach(el=>el.addEventListener('toggle',()=>{const id=el.closest('.list-card').dataset.list;el.open?shownDone.add(id):shownDone.delete(id);}));
}

// Weekly classbook slots use the existing item fields, including Firebase and backup.
// amount stores [format, Monday, level]; done means that a lesson has been entered.


function workChildKey(name){return String(name).trim().toLocaleLowerCase('de-AT');}
function cleanWorkGrades(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return {};
  return Object.fromEntries(Object.entries(value).filter(([name,grade])=>name.length<=80&&['+','~','-'].includes(grade)).slice(0,200).map(([name,grade])=>[workChildKey(name),grade]).filter(([name])=>name));
}
function workGradeOptions(value){
  return [['','offen'],['+','+'],['~','~'],['-','−']].map(([grade,label])=>`<option value="${grade}" ${grade===value?'selected':''}>${label}</option>`).join('');
}
function workGradeCounts(group,child){
  const key=workChildKey(child),counts={'+':0,'~':0,'-':0,open:0};
  for(const project of group.projects){const grade=Object.hasOwn(project.grades||{},key)?project.grades[key]:'';if(['+','~','-'].includes(grade))counts[grade]++;else counts.open++;}
  return counts;
}
function workGradeSummary(group,child){
  const c=workGradeCounts(group,child);return `${c['+']}× + · ${c['~']}× ~ · ${c['-']}× − · ${c.open} offen`;
}
function setWorkProjectGrade(context,key,value){
  if(!context?.project||!context.group.children.some(name=>workChildKey(name)===key)||!['','+','~','-'].includes(value))return false;
  const entries=Object.entries(cleanWorkGrades(context.project.grades)).filter(([name])=>name!==key);
  if(value)entries.push([key,value]);
  context.project.grades=Object.fromEntries(entries);return true;
}
function cleanWorkProjects(projects){
  const seen=new Set();
  return (Array.isArray(projects)?projects:[]).filter(project=>project && typeof project.id==='string' &&
    project.id.length<=80 && typeof project.name==='string' && project.name.trim() &&
    !seen.has(project.id) && seen.add(project.id)).slice(0,200).map(project=>({
      id:project.id,name:project.name.trim().slice(0,70),grades:cleanWorkGrades(project.grades),
      completed:[...new Set((Array.isArray(project.completed)?project.completed:[])
        .filter(name=>typeof name==='string').map(name=>workChildKey(name.slice(0,80))).filter(Boolean))].slice(0,200),
      createdAt:Number(project.createdAt)||0
    }));
}
function workProjectProgress(group,project){
  const done=new Set(project.completed);
  return {done:group.children.filter(name=>done.has(workChildKey(name))).length,total:group.children.length};
}
function workClassColor(group,index){return group.color || ['sage','honey','terracotta','petrol','clay','cream'][index%6];}
function craftbookClassesHTML(list,entries,current){
  const groups=workGroupsFor(list);
  const editing=workClassEditing===list.id;
  return `${editing?'<div class="work-sort-toolbar"><button type="button" class="new-list-button" data-workbook-action="classes-done">Fertig</button></div>':''}<div class="work-classes ${editing?'work-classes-editing':''}">${groups.map((group,index)=>{
    const key=list.id+'|'+group.id,expanded=!editing && (workClassOpen.get(key)||false);
    const lessons=entries.filter(entry=>entry.level===group.id);
    const weeks=[...new Set(lessons.map(entry=>entry.week))];
    return `<details class="work-class" data-group-id="${esc(group.id)}" data-class-key="${esc(key)}" data-color="${workClassColor(group,index)}" name="workclasses-${esc(list.id)}" ${expanded?'open':''}><summary><span class="work-class-name">${esc(group.name)}</span>${editing?`<button type="button" class="danger work-class-trash" data-workbook-action="delete-class" data-group="${esc(group.id)}" aria-label="${esc(group.name+' löschen')}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7"/></svg></button>`:`<button type="button" class="work-class-edit" data-workbook-action="group" data-group="${esc(group.id)}" aria-label="${esc(group.name+' · Klassenname und Kinder bearbeiten')}">✎</button>`}<span class="work-class-count">${group.children.length} Kinder · ${group.projects.length} Werkstücke</span><span class="card-chevron" aria-hidden="true"></span></summary><div class="work-class-body"><div class="work-class-actions"><button class="secondary" type="button" data-workbook-action="group" data-group="${esc(group.id)}">Kinder bearbeiten</button><button class="secondary" type="button" data-workbook-action="participation" data-group="${esc(group.id)}">Gruppen & Mitarbeit</button><button class="primary" type="button" data-workbook-action="new-project" data-group="${esc(group.id)}">+ Werkstück</button></div><div class="work-grades-heading"><h3 class="work-section-title">Werkstücke</h3><button class="secondary" type="button" data-workbook-action="grades" data-group="${esc(group.id)}">Bewertungen</button></div>${group.projects.length?`<div class="work-projects">${group.projects.map(project=>{
      const progress=workProjectProgress(group,project);
      return `<button type="button" class="work-project" data-workbook-action="project" data-group="${esc(group.id)}" data-project="${esc(project.id)}"><strong>${esc(project.name)}</strong><span>${progress.done} / ${progress.total} fertig</span><span aria-hidden="true">↗</span></button>`;
    }).join('')}</div>`:'<p class="info">Lege ein Werkstück an. Darin hakst du jedes Kind ab, das damit fertig ist.</p>'}<h3 class="work-section-title">Wochenprotokoll</h3><div class="classbook-weeks">${weeks.map(week=>{
      const label=classbookWeekLabel(week),weekKey=key+'|'+week;
      const open=classbookOpenWeeks.has(weekKey)?classbookOpenWeeks.get(weekKey):week===current;
      return `<details class="classbook-week" data-week="${esc(weekKey)}" ${open?'open':''}><summary class="classbook-week-heading"><h3>${esc(label.schoolLabel)}</h3><span class="calendar-week">${esc(label.calendarLabel)}</span><span>${esc(label.range)}</span><span class="card-chevron" aria-hidden="true"></span></summary><div class="classbook-week-entries">${lessons.filter(entry=>entry.week===week).map(({item})=>`<button type="button" class="classbook-entry workbook-entry ${item.done?'has-lesson':''}" data-classbook-entry="${esc(item.id)}" aria-label="${esc(group.name+' · '+label.title+' bearbeiten')}"><span class="classbook-lesson">${esc(item.done?item.text:'Werkstunde eintragen …')}</span><span class="classbook-pencil" aria-hidden="true">✎</span></button>`).join('')}</div></details>`;
    }).join('')}</div></div></details>`;
  }).join('')}</div><button type="button" class="secondary wide work-manage" data-workbook-action="groups">Klassen verwalten</button>`;
}
function workProjectContext(list,groupId,projectId){
  const current=state.lists.find(entry=>entry.id===list?.id);
  if(!current||!isCraftbook(current))return null;
  const groups=workGroupsFor(current),group=groups.find(entry=>entry.id===groupId);
  if(!group)return null;
  const project=projectId?group.projects.find(entry=>entry.id===projectId):null;
  if(projectId&&!project)return null;
  return {list:current,groups,group,project};
}
function saveWorkProjectContext(context){
  context.list.workGroups=context.groups;
  workClassOpen.set(context.list.id+'|'+context.group.id,true);
  persist();
}
function workProjectCreateModal(list,groupId){
  const context=workProjectContext(list,groupId);
  if(!context)return;
  openModal('Neues Werkstück',`<form id="workProjectForm"><label class="field">Werkstück<input name="projectName" maxlength="70" required autofocus placeholder="z. B. Untersetzer"></label><div class="modal-actions"><button class="primary wide" type="submit">Anlegen</button></div></form>`);
  $('#workProjectForm').onsubmit=event=>{
    event.preventDefault();
    const current=workProjectContext(list,groupId);
    if(!current)return closeModal();
    const name=event.currentTarget.elements.projectName.value.trim().slice(0,70);
    if(!name)return;
    if(current.group.projects.length>=200){alertToast('Maximal 200 Werkstücke pro Klasse');return;}
    const project={id:uid(),name,completed:[],createdAt:Date.now()};
    current.group.projects.push(project);saveWorkProjectContext(current);
    workProjectModal(list,groupId,project.id);
  };
}
function workProjectModal(list,groupId,projectId){
  const context=workProjectContext(list,groupId,projectId);
  if(!context)return;
  const {group,project}=context,progress=workProjectProgress(group,project);
  openModal(project.name,`<p class="work-project-class">${esc(group.name)}</p><p id="workProjectProgress" class="work-progress" aria-live="polite">${progress.done} / ${progress.total} fertig</p><p class="info">Fertig abhaken und daneben mit +, ~ oder − bewerten. „offen“ bedeutet noch nicht bewertet.</p><div id="workProjectChildren" class="work-project-children">${group.children.length?group.children.map(name=>{const key=workChildKey(name),grade=Object.hasOwn(project.grades,key)?project.grades[key]:'';return `<div class="work-child-row"><label class="work-child"><input type="checkbox" data-child="${esc(key)}" ${project.completed.includes(key)?'checked':''} aria-label="${esc(name+' · Werkstück fertig')}"><span>${esc(name)}</span>${Object.hasOwn(group.childGroups,key)?`<small class="work-child-group">${esc(group.childGroups[key])}</small>`:''}</label><select class="work-grade-select" data-grade-child="${esc(key)}" aria-label="${esc('Bewertung für '+name+' · '+project.name)}">${workGradeOptions(grade)}</select></div>`;}).join(''):'<p class="info">Trage zuerst die Kinder deiner Klasse ein.</p>'}</div><div class="modal-actions"><button class="secondary" id="workProjectRename" type="button">Titel ändern</button><button class="danger" id="workProjectDelete" type="button">Werkstück löschen</button><button class="primary" id="workProjectDone" type="button">Fertig</button></div>`);
  $('#workProjectChildren').onchange=event=>{
    const input=event.target;
    if(input.matches('select[data-grade-child]')){
      const current=workProjectContext(list,groupId,projectId);if(!current)return closeModal();
      if(setWorkProjectGrade(current,input.dataset.gradeChild,input.value))saveWorkProjectContext(current);
      return;
    }
    if(!input.matches('input[data-child]'))return;
    const current=workProjectContext(list,groupId,projectId);
    if(!current)return closeModal();
    const key=input.dataset.child;
    if(!current.group.children.some(name=>workChildKey(name)===key))return;
    const completed=new Set(current.project.completed);
    input.checked?completed.add(key):completed.delete(key);
    current.project.completed=[...completed];saveWorkProjectContext(current);
    const count=workProjectProgress(current.group,current.project);
    $('#workProjectProgress').textContent=`${count.done} / ${count.total} fertig`;
  };
  $('#workProjectDone').onclick=closeModal;
  $('#workProjectRename').onclick=()=>{
    openModal('Werkstück umbenennen',`<form id="workProjectRenameForm"><label class="field">Titel<input name="projectName" required maxlength="70" value="${esc(project.name)}"></label><div class="modal-actions"><button class="primary wide" type="submit">Speichern</button></div></form>`);
    $('#workProjectRenameForm').onsubmit=event=>{
      event.preventDefault();const current=workProjectContext(list,groupId,projectId);
      if(!current)return closeModal();
      const name=event.currentTarget.elements.projectName.value.trim().slice(0,70);
      if(!name)return;current.project.name=name;saveWorkProjectContext(current);workProjectModal(list,groupId,projectId);
    };
  };
  $('#workProjectDelete').onclick=async()=>{
    if(!await confirmDeletion('Werkstück löschen?','Fertig-Stand und Bewertungen für dieses Werkstück werden gelöscht. Andere Werkstücke bleiben erhalten.'))return;
    const current=workProjectContext(list,groupId,projectId);
    if(!current)return closeModal();
    current.group.projects=current.group.projects.filter(entry=>entry.id!==projectId);
    saveWorkProjectContext(current);closeModal();
  };
}


function workGradesModal(list,groupId){
  const context=workProjectContext(list,groupId);if(!context)return;
  const {group}=context;
  openModal('Bewertungen',`<p class="work-project-class">${esc(group.name)}</p><p class="info">Pro Kind und Werkstück: +, ~ oder −. „offen“ zählt nicht als Minus. Du kannst direkt in der Übersicht ändern.</p>${!group.children.length?'<p class="info">Trage zuerst die Kinder deiner Klasse ein.</p>':!group.projects.length?'<p class="info">Lege zuerst ein Werkstück an.</p>':`<div class="work-grades-scroll" role="region" aria-label="Bewertungsübersicht für ${esc(group.name)}" tabindex="0"><table class="work-grades-table"><thead><tr><th scope="col">Kind</th>${group.projects.map(project=>`<th scope="col">${esc(project.name)}</th>`).join('')}<th scope="col">Übersicht</th></tr></thead><tbody>${group.children.map(name=>{const key=workChildKey(name);return `<tr><th scope="row">${esc(name)}</th>${group.projects.map(project=>`<td><select class="work-grade-select" data-grade-child="${esc(key)}" data-grade-project="${esc(project.id)}" aria-label="${esc(name+' · '+project.name)}">${workGradeOptions(Object.hasOwn(project.grades,key)?project.grades[key]:'')}</select></td>`).join('')}<td class="work-grade-totals">${esc(workGradeSummary(group,name))}</td></tr>`;}).join('')}</tbody></table></div>`}<div class="modal-actions"><button class="primary wide" id="workGradesDone" type="button">Fertig</button></div>`);
  $('#workGradesDone').onclick=closeModal;
  const table=$('.work-grades-table');if(!table)return;
  table.onchange=event=>{
    const input=event.target;if(!input.matches('select[data-grade-project]'))return;
    const current=workProjectContext(list,groupId,input.dataset.gradeProject);if(!current)return closeModal();
    if(!setWorkProjectGrade(current,input.dataset.gradeChild,input.value))return;
    saveWorkProjectContext(current);
    const child=current.group.children.find(name=>workChildKey(name)===input.dataset.gradeChild);
    input.closest('tr').querySelector('.work-grade-totals').textContent=workGradeSummary(current.group,child);
  };
}

function cleanWorkChildGroups(assignments,children){
  const source=assignments && typeof assignments==='object' && !Array.isArray(assignments)?assignments:{};
  return Object.fromEntries(children.map(name=>{
    const key=workChildKey(name),value=Object.hasOwn(source,key)?source[key]:'';
    return [key,typeof value==='string'?value.trim().slice(0,40):''];
  }).filter(([,value])=>value));
}
function workChildGroupsHTML(children,assignments){
  return children.map(name=>`<label class="work-child-assignment"><span>${esc(name)}</span><input type="text" data-child-group="${esc(workChildKey(name))}" value="${esc(Object.hasOwn(assignments,workChildKey(name))?assignments[workChildKey(name)]:'')}" maxlength="40" list="workChildGroupNames" placeholder="Gruppe (optional)" aria-label="${esc('Gruppe für '+name)}"></label>`).join('');
}


function cleanParticipation(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return {};
  return Object.fromEntries(Object.entries(value).filter(([week,names])=>
    /^\d{4}-\d{2}-\d{2}$/.test(week) && Number.isFinite(Date.parse(week+'T12:00:00Z')) && classbookWeek(week)===week && Array.isArray(names)
  ).map(([week,names])=>[week,[...new Set(names.filter(name=>typeof name==='string').map(name=>workChildKey(name.slice(0,80))).filter(Boolean))].slice(0,200)]));
}
function participationModal(list,groupId){
  const context=workProjectContext(list,groupId);if(!context)return;
  const groups=[...new Set(Object.values(context.group.childGroups))].sort((a,b)=>a.localeCompare(b,'de-AT'));
  openModal('Gruppen & Mitarbeit',`<p class="work-project-class">${esc(context.group.name)}</p><label class="field">Kalenderwoche · Datum auswählen<input id="participationDate" type="date" value="${classbookWeek()}"></label><p class="info" id="participationWeek"></p><label class="field">Gruppe<select id="participationGroup"><option value="">Alle Kinder</option>${groups.map(name=>`<option value="${esc(name)}">${esc(name)}</option>`).join('')}</select></label><div id="participationRows"></div><p class="info">Ein Mitarbeit-Plus pro Kind und Woche. Erneut antippen nimmt es zurück.</p>`);
  const rows=()=>{
    const current=workProjectContext(list,groupId);if(!current)return closeModal();
    const date=$('#participationDate').value;if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return;
    const week=classbookWeek(date);$('#participationDate').value=week;
    const label=classbookWeekLabel(week);$('#participationWeek').textContent=label.title+' · '+label.range;
    const selected=$('#participationGroup').value,done=new Set(current.group.participation[week]||[]);
    const children=current.group.children.filter(name=>!selected||current.group.childGroups[workChildKey(name)]===selected);
    $('#participationRows').innerHTML=children.map(name=>{const key=workChildKey(name),assigned=Object.hasOwn(current.group.childGroups,key)?current.group.childGroups[key]:'';return `<div class="participation-row"><span>${esc(name)}${assigned?`<small>${esc(assigned)}</small>`:''}</span><button type="button" class="participation-plus" data-participation-child="${esc(key)}" aria-label="${esc('Mitarbeit-Plus für '+name)}" aria-pressed="${done.has(key)}">+</button></div>`;}).join('')||'<p class="info">Keine Kinder in dieser Auswahl.</p>';
  };
  $('#participationDate').onchange=rows;$('#participationGroup').onchange=rows;
  $('#participationRows').onclick=event=>{
    const button=event.target.closest('[data-participation-child]');if(!button)return;
    const current=workProjectContext(list,groupId);if(!current)return;
    const key=button.dataset.participationChild;if(!current.group.children.some(name=>workChildKey(name)===key))return;
    const date=$('#participationDate').value;if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return;
    const week=classbookWeek(date),done=new Set(current.group.participation[week]||[]);
    done.has(key)?done.delete(key):done.add(key);
    if(done.size)current.group.participation[week]=[...done];else delete current.group.participation[week];
    saveWorkProjectContext(current);rows();
  };
  rows();
}
function cleanGroupBookWeeks(value){
  const weeks=new Map();
  for(const entry of (Array.isArray(value)?value:[])){
    if(!entry||typeof entry.week!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(entry.week)||!Number.isFinite(Date.parse(entry.week+'T12:00:00Z'))||classbookWeek(entry.week)!==entry.week)continue;
    const row={week:entry.week,title:typeof entry.title==='string'?entry.title.trim().slice(0,80):'',children:cleanWorkChildren(entry.children),notes:typeof entry.notes==='string'?entry.notes.trim().slice(0,2000):''};
    row.integrative=typeof entry.integrative==='boolean'?entry.integrative:/\bintegrativ(?:e|er|en)?\b/i.test(row.title);
    row.recorded=entry.recorded===true || !!(row.children.length||row.title||row.notes);
    const old=weeks.get(row.week);if(!old||row.recorded)weeks.set(row.week,row);
  }
  return [...weeks.values()].sort((a,b)=>b.week.localeCompare(a.week));
}
function groupBookWeeks(list){return cleanGroupBookWeeks(list?.groupBookWeeks);}
function ensureGroupbookWeek(list,date=localCalendarDate()){
  const week=classbookWeek(date),weeks=groupBookWeeks(list);
  if(weeks.some(entry=>entry.week===week))return false;
  list.groupBookWeeks=[{week,title:'',children:[],notes:'',integrative:true,recorded:false},...weeks];return true;
}
function groupbookHTML(list,current){
  const weeks=groupBookWeeks(list);
  return `<button type="button" class="groupbook-class" data-workbook-action="groupbook-settings">${groupbookClass(list)?'Klasse '+esc(groupbookClass(list)):'Klasse festlegen'} <span aria-hidden="true">✎</span></button><div class="groupbook-actions"><button class="primary" type="button" data-workbook-action="groupbook-pdf">PDF exportieren</button><button class="secondary" type="button" data-workbook-action="groupbook-add">Woche ergänzen</button></div><div class="classbook-weeks">${weeks.map(entry=>{
    const label=classbookWeekLabel(entry.week),key=list.id+'|'+entry.week,open=classbookOpenWeeks.has(key)?classbookOpenWeeks.get(key):entry.week===current;
    return `<details class="classbook-week" data-week="${esc(key)}" ${open?'open':''}><summary class="classbook-week-heading"><h3>${esc(label.schoolLabel)}</h3><span class="calendar-week">${esc(label.calendarLabel)}</span><span>${esc(label.range)}</span><span class="card-chevron" aria-hidden="true"></span></summary>${!entry.recorded?'<p class="info">Noch kein Eintrag gespeichert.</p>':entry.integrative?'<p class="groupbook-integrative-state">✓ Integrativ in der Klasse</p>'+(entry.notes?`<p class="groupbook-notes">${esc(entry.notes)}</p>`:''):`${entry.title?`<p class="groupbook-title">${esc(entry.title)}</p>`:''}${entry.children.length?`<ul class="groupbook-children">${entry.children.map(name=>`<li>${esc(name)}</li>`).join('')}</ul>`:'<p class="info">Keine Kinder eingetragen.</p>'}${entry.notes?`<p class="groupbook-notes">${esc(entry.notes)}</p>`:''}`}<button type="button" class="secondary wide" data-workbook-action="groupbook-edit" data-week="${entry.week}">Eintrag bearbeiten</button></details>`;
  }).join('')}</div>`;
}
function groupbookClass(list){
  const saved=String(list?.groupBookClass||'').trim();
  return saved.slice(0,20) || String(list?.name||'').match(/\b[1-9]\s?[a-z]\b/i)?.[0] || '';
}
function groupbookWeekModal(list,week){
  if(!isGroupbook(list))return;
  const entry=groupBookWeeks(list).find(entry=>entry.week===week);if(!entry)return;
  const integrative=entry.recorded?entry.integrative:true;
  openModal(classbookWeekLabel(week).title,`<form id="groupbookWeekForm">${groupbookClass(list)?`<p class="work-project-class">Klasse ${esc(groupbookClass(list))}</p>`:''}<label class="groupbook-integrative"><input type="checkbox" name="integrative" id="groupbookIntegrative" ${integrative?'checked':''}><span>Integrativ in der Klasse</span></label><div id="groupbookFields" ${integrative?'hidden':''}><label class="field">Kinder · ein Name pro Zeile<textarea name="children" rows="8" maxlength="6500">${esc(entry.children.join('\n'))}</textarea></label></div><label class="field">Notiz (optional)<textarea name="notes" rows="3" maxlength="2000">${esc(entry.notes)}</textarea></label><div class="modal-actions"><button class="primary wide" type="submit">Speichern</button></div></form>`);
  $('#groupbookIntegrative').onchange=event=>{$('#groupbookFields').hidden=event.currentTarget.checked;};
  $('#groupbookWeekForm').onsubmit=event=>{
    event.preventDefault();const current=state.lists.find(row=>row.id===list.id);if(!current)return closeModal();
    const fields=event.currentTarget.elements;
    const saved={week,title:entry.title,children:cleanWorkChildren(fields.children.value),notes:fields.notes.value.trim().slice(0,2000),integrative:!!fields.integrative.checked,recorded:true};
    current.groupBookWeeks=cleanGroupBookWeeks([...groupBookWeeks(current).filter(row=>row.week!==week),saved]);
    classbookOpenWeeks.set(current.id+'|'+week,true);persist();closeModal();
  };
}
function groupbookAddWeekModal(list){
  openModal('Woche ergänzen',`<form id="groupbookAddWeek"><label class="field">Datum in der gewünschten Woche<input type="date" name="date" value="${localCalendarDate()}" required></label><div class="modal-actions"><button class="primary wide" type="submit">Woche öffnen</button></div></form>`);
  $('#groupbookAddWeek').onsubmit=event=>{
    event.preventDefault();const date=event.currentTarget.elements.date.value;if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return;
    if(ensureGroupbookWeek(list,date))persist();groupbookWeekModal(list,classbookWeek(date));
  };
}
function groupbookText(list){return groupbookReport(list,'all').map(section=>section.heading+'\n'+section.lines.join('\n')).join('\n\n');}
function groupbookSchoolYear(week){
  const date=new Date(week+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+3);return date.getUTCFullYear()-(date.getUTCMonth()<8?1:0);
}
function groupbookReport(list,year){
  return groupBookWeeks(list).filter(entry=>(year==='all'||groupbookSchoolYear(entry.week)===Number(year)) && entry.recorded)
    .sort((a,b)=>a.week.localeCompare(b.week)).map(entry=>{const label=classbookWeekLabel(entry.week);return {weekKey:entry.week,weekLabel:label.title,weekSchoolLabel:label.schoolLabel,weekCalendarLabel:label.calendarLabel,weekRange:label.range,dateLabel:'Wochenübersicht',modeLabel:entry.integrative?'Integrativ in der Klasse':'Förderung in der Gruppe',heading:label.title+' · '+label.range,lines:entry.integrative?['Integrativ in der Klasse',...(entry.notes?['Notiz: '+entry.notes]:[])]:[...(entry.title?[entry.title]:[]),...(entry.children.length?['Kinder:',...entry.children.map(name=>'• '+name)]:['Keine Kinder eingetragen']),...(entry.notes?['Notiz: '+entry.notes]:[])]};});
}
function groupbookExportModal(list){
  const current=groupbookSchoolYear(classbookWeek()),years=[...new Set([current,...groupBookWeeks(list).map(entry=>groupbookSchoolYear(entry.week))])].sort((a,b)=>b-a);
  openModal('Gruppenbuch als PDF',`<form id="groupbookExportForm"><label class="field">Zeitraum<select name="year">${years.map(year=>`<option value="${year}" ${year===current?'selected':''}>Schuljahr ${year}/${String(year+1).slice(-2)}</option>`).join('')}<option value="all">Alle Einträge</option></select></label><label class="field">Name / Verfasser (optional)<input name="author" maxlength="80"></label><p class="info">Exportiert die gespeicherten Wochen. Integrative Wochen erscheinen mit Vermerk und Notiz, andere zusätzlich mit Kindern. Die PDF wird direkt auf deinem Gerät erstellt.</p><div class="modal-actions"><button class="primary wide" id="downloadGroupbookPDF" type="submit">PDF herunterladen</button></div></form>`);
  $('#groupbookExportForm').onsubmit=async event=>{
    event.preventDefault();const fields=event.currentTarget.elements,year=fields.year.value,sections=groupbookReport(list,year);
    if(!sections.length){alertToast('Keine ausgefüllten Wochen in diesem Zeitraum');return;}
    if(!window.SchoolPDF){alertToast('PDF-Funktion wird nach dem App-Update verfügbar');return;}
    const button=$('#downloadGroupbookPDF');button.disabled=true;button.textContent='PDF wird erstellt …';
    try{const period=year==='all'?'Alle Einträge':`Schuljahr ${year}/${String(Number(year)+1).slice(-2)}`;
      const subtitle=[groupbookClass(list)?'Klasse '+groupbookClass(list):'',period,fields.author.value.trim().slice(0,80)].filter(Boolean).join(' · ');
      await window.SchoolPDF.download(list.name,subtitle,sections,`Gruppenbuch-${year}.pdf`);alertToast('PDF erstellt');
    }catch(error){alertToast('PDF konnte nicht erstellt werden');console.warn(error);}
    finally{button.disabled=false;button.textContent='PDF herunterladen';}
  };
}
function groupbookMenu(list){
  openModal('Gruppenbuch verwalten',`<form id="groupbookSettings"><label class="field">Klasse<input name="schoolClass" required maxlength="20" value="${esc(groupbookClass(list)||'2c')}" placeholder="z. B. 2c"></label><label class="field">Name<input name="name" required maxlength="70" value="${esc(list.name)}"></label>${colorField(listColor(list))}<div class="modal-actions"><button class="primary wide" type="submit">Speichern</button></div></form><hr class="divider"><div class="modal-actions"><button class="secondary" id="groupbookPDF">PDF exportieren</button><button class="danger" id="deleteGroupbook">Gruppenbuch löschen</button></div>`);
  $('#groupbookSettings').onsubmit=event=>{event.preventDefault();list.groupBookClass=event.currentTarget.elements.schoolClass.value.trim().slice(0,20);list.name=formVal('name').slice(0,70);list.color=event.currentTarget.elements.listColor.value;persist();closeModal();};
  $('#groupbookPDF').onclick=()=>groupbookExportModal(list);$('#deleteGroupbook').onclick=()=>removeList(list);
}

function cleanWorkGroups(groups) {
  const seen=new Set();
  return (Array.isArray(groups)?groups:[]).filter(group=>group && typeof group.id==='string' &&
    /^wg-[a-zA-Z0-9-]{1,40}$/.test(group.id) && typeof group.name==='string' && group.name.trim() &&
    !seen.has(group.id) && seen.add(group.id)).slice(0,30).map(group=>({
      id:group.id,name:group.name.trim().slice(0,30),
      children:cleanWorkChildren(group.children),childGroups:cleanWorkChildGroups(group.childGroups,cleanWorkChildren(group.children)),participation:cleanParticipation(group.participation),projects:cleanWorkProjects(group.projects),color:['sage','honey','terracotta','petrol','clay','cream'].includes(group.color)?group.color:undefined
    }));
}
function cleanWorkChildren(children) {
  const seen=new Set();
  const names=Array.isArray(children)?children:typeof children==='string'?children.split(/\r?\n/):[];
  return names.filter(name=>typeof name==='string').map(name=>name.trim().slice(0,80))
    .filter(name=>name && !seen.has(name.toLocaleLowerCase('de-AT')) && seen.add(name.toLocaleLowerCase('de-AT'))).slice(0,80);
}
function workGroupsFor(list) {return cleanWorkGroups(list?.workGroups);}
function classbookLevelLabel(list,level) {
  return isCraftbook(list)?workGroupsFor(list).find(group=>group.id===level)?.name || 'Werkgruppe':level;
}
function classbookRowHTML(list,{item,level},label) {
  const craft=isCraftbook(list), group=craft && workGroupsFor(list).find(group=>group.id===level);
  const name=classbookLevelLabel(list,level);
  const row=`<button type="button" class="classbook-entry ${craft?'workbook-entry':''} ${item.done?'has-lesson':''}" data-classbook-entry="${esc(item.id)}" aria-label="${esc(name+' · '+label.title+' bearbeiten')}">${craft?'':`<span class="classbook-level">${esc(name)}</span>`}<span class="classbook-lesson">${esc(item.done?item.text:craft?'Werkstunde eintragen …':'Turnstunde eintragen …')}</span><span class="classbook-pencil" aria-hidden="true">✎</span></button>`;
  return craft?`<div class="workbook-row">${group?`<button type="button" class="workbook-title" data-workbook-action="group" data-group="${esc(group.id)}" aria-label="${esc(name+' · Klassenname und Kinder bearbeiten')}"><span>${esc(name)}</span><span aria-hidden="true">✎</span></button>`:''}${row}${group?`<button type="button" class="workbook-people" data-workbook-action="group" data-group="${esc(group.id)}" aria-label="${esc('Kinder in '+name+' anzeigen und bearbeiten')}">${group.children.length} Kinder</button>`:''}</div>`:row;
}
async function deleteWorkClass(list,groupId){
  const current=state.lists.find(entry=>entry.id===list?.id);
  const group=current && workGroupsFor(current).find(entry=>entry.id===groupId);
  if(!group || !isCraftbook(current))return false;
  if(!await confirmDeletion('Klasse löschen?',`„${group.name}“ mit Kinderliste, Werkstücken und Wochen-Einträgen löschen? Andere Klassen bleiben erhalten.`))return false;
  const latest=state.lists.find(entry=>entry.id===current.id);
  if(!latest)return false;
  latest.workClassesInitialized=true;
  latest.workGroups=workGroupsFor(latest).filter(entry=>entry.id!==groupId);
  state.items=state.items.filter(item=>item.listId!==latest.id || classbookMeta(item)?.level!==groupId);
  const key=latest.id+'|'+groupId;
  workClassOpen.delete(key);
  for(const weekKey of classbookOpenWeeks.keys())if(weekKey.startsWith(key+'|'))classbookOpenWeeks.delete(weekKey);
  persist();workGroupsModal(latest);alertToast('Klasse gelöscht');return true;
}

function workGroupsModal(list) {
  openModal('Klassen & Kinder',`<div class="workgroup-list">${workGroupsFor(list).map(group=>`<div class="workgroup-manage-row"><button class="workgroup-choice" type="button" data-group="${esc(group.id)}"><strong>${esc(group.name)}</strong><span>${group.children.length} Kinder</span><span aria-hidden="true">✎</span></button><button type="button" class="danger workgroup-delete" data-delete-group="${esc(group.id)}" aria-label="${esc(group.name+' löschen')}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7"/></svg></button></div>`).join('')}</div><button class="primary wide" type="button" id="addWorkGroup">+ Weitere Klasse / Werkgruppe</button><p class="info">Gruppen, Kindernamen und Werkstunden bleiben auf diesem Gerät. Dein persönliches JSON-Backup enthält diese Daten ebenfalls.</p>`);
  $('#modalBody').querySelectorAll('[data-group]').forEach(button=>button.onclick=()=>workGroupModal(list,button.dataset.group));
  $('#modalBody').querySelectorAll('[data-delete-group]').forEach(button=>button.onclick=()=>deleteWorkClass(list,button.dataset.deleteGroup));
  $('#addWorkGroup').onclick=()=>workGroupModal(list);
}
function workGroupModal(list,id) {
  const group=workGroupsFor(list).find(group=>group.id===id);
  if(id && !group)return;
  openModal(group?'Klasse / Werkgruppe bearbeiten':'Neue Klasse / Werkgruppe',`<form id="workGroupForm"><label class="field">Klassenname / Werkgruppe<input name="groupName" maxlength="30" required autofocus value="${esc(group?.name||'')}" placeholder="z. B. 2a oder 4b · Gruppe 1"></label><label class="field">Kinder · ein Name pro Zeile<textarea name="children" rows="8" maxlength="6500" placeholder="Kind 1&#10;Kind 2">${esc((group?.children||[]).join('\n'))}</textarea></label><h3 class="work-section-title">Gruppen der Kinder</h3><div id="workChildGroups">${workChildGroupsHTML(group?.children||[],group?.childGroups||{})}</div><datalist id="workChildGroupNames"></datalist><div class="modal-actions"><button class="primary wide" type="submit">Speichern</button>${group?'<button type="button" class="danger wide" id="deleteWorkClass">Klasse löschen</button>':''}</div></form>`);
  const draftGroups=new Map(Object.entries(group?.childGroups||{}));
  const collectGroups=()=>{
    for(const input of ($('#workChildGroups').querySelectorAll?.('input[data-child-group]')||[]))draftGroups.set(input.dataset.childGroup,input.value.trim().slice(0,40));
    return Object.fromEntries(draftGroups);
  };
  const updateSuggestions=()=>{
    collectGroups();
    const names=[...new Set([...draftGroups.values()].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'de-AT'));
    $('#workChildGroupNames').innerHTML=names.map(name=>`<option value="${esc(name)}"></option>`).join('');
  };
  $('#workChildGroups').oninput=updateSuggestions;
  updateSuggestions();
  const childrenInput=$('#workGroupForm').elements?.children;
  if(childrenInput)childrenInput.oninput=()=>{
    const assignments=collectGroups(),children=cleanWorkChildren(childrenInput.value);
    $('#workChildGroups').innerHTML=workChildGroupsHTML(children,assignments);updateSuggestions();
  };
  if(group)$('#deleteWorkClass').onclick=()=>deleteWorkClass(list,group.id);
  $('#workGroupForm').onsubmit=event=>{
    event.preventDefault();
    const name=event.currentTarget.elements.groupName.value.trim().slice(0,30);
    if(!name)return;
    if(!state.lists.some(entry=>entry.id===list.id))return closeModal();
    const groups=workGroupsFor(list);
    if(!id && groups.length>=30){alertToast('Maximal 30 Gruppen pro Liste');return;}
    const children=cleanWorkChildren(event.currentTarget.elements.children.value);
    const entry={...group,id:group?.id || 'wg-'+uid(),name,children,childGroups:cleanWorkChildGroups(collectGroups(),children)};
    const index=groups.findIndex(group=>group.id===id);
    if(index>=0)groups[index]=entry;else groups.push(entry);
    list.workGroups=groups;persist();closeModal();
  };
}

function localCalendarDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function classbookWeek(date = localCalendarDate()) {
  const day = new Date(date+'T12:00:00Z');
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay()+6)%7);
  return day.toISOString().slice(0,10);
}
function classbookMeta(item) {
  try {
    const [format,week,level] = JSON.parse(item.amount);
    if (format !== 'cb1' || !/^\d{4}-\d{2}-\d{2}$/.test(week) || !(typeof level==='string' && (['GS1','GS2'].includes(level) || /^wg-[a-zA-Z0-9-]{1,40}$/.test(level)))) return null;
    if (!Number.isFinite(Date.parse(week+'T12:00:00Z')) || classbookWeek(week)!==week) return null;
    return {week,level};
  } catch { return null; }
}
function viennaSchoolWeek(value){
  const monday=new Date(value+'T12:00:00Z');
  if(!Number.isFinite(monday.getTime()))throw Error('Ungültiges Datum');
  monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  const startOfYear=year=>{const start=new Date(Date.UTC(year,8,1,12));start.setUTCDate(1+(8-start.getUTCDay())%7);return start;};
  let year=monday.getUTCFullYear(),start=startOfYear(year);
  if(monday<start)start=startOfYear(--year);
  return Math.floor((monday-start)/604800000)+1;
}
function classbookWeekLabel(week) {
  const monday = new Date(week+'T12:00:00Z');
  const thursday = new Date(monday); thursday.setUTCDate(thursday.getUTCDate()+3);
  const year = thursday.getUTCFullYear();
  const first = new Date(Date.UTC(year,0,1,12));
  const number = Math.ceil(((thursday-first)/86400000+1)/7);
  const friday = new Date(monday); friday.setUTCDate(friday.getUTCDate()+4);
  const fmt = date => date.toLocaleDateString('de-AT',{day:'2-digit',month:'2-digit',timeZone:'UTC'});
  return {schoolLabel:`SW ${viennaSchoolWeek(week)}`,calendarLabel:`KW ${number} · ${year}`,title:`SW ${viennaSchoolWeek(week)} · KW ${number} · ${year}`,range:`${fmt(monday)} – ${fmt(friday)}`};
}
function classbookEntries(list) {
  const slots = new Map();
  for (const item of listItems(list.id)) {
    const meta = classbookMeta(item);
    if (!meta) continue;
    const key = meta.week+'|'+meta.level, previous = slots.get(key);
    // Keep an entered lesson visible if two devices generated the same empty slot.
    if (!previous || (item.done && !previous.item.done) ||
        (item.done===previous.item.done && item.updatedAt>previous.item.updatedAt)) slots.set(key,{item,...meta});
  }
  return [...slots.values()].sort((a,b)=>b.week.localeCompare(a.week)||a.level.localeCompare(b.level));
}
function ensureClassbookWeeks() {
  const week = classbookWeek();
  const created = [];
  let classesChanged=false;
  for (const list of state.lists.filter(isClassbook)) {
    if(isGroupbook(list)){classesChanged=ensureGroupbookWeek(list)||classesChanged;continue;}
    if(isCraftbook(list))classesChanged=ensureSixWorkClasses(list)||classesChanged;
    const existing = classbookEntries(list);
    for (const level of (isCraftbook(list)?workGroupsFor(list).map(group=>group.id):['GS1','GS2'])) {
      if (existing.some(entry=>entry.week===week && entry.level===level)) continue;
      const slot = isCraftbook(list)?level.slice(3,19):level;
      const item = {id:`cb-${(list.sharedId||list.id).slice(0,40)}-${week}-${slot}`,listId:list.id,
        text:classbookLevelLabel(list,level),amount:JSON.stringify(['cb1',week,level]),done:false,updatedAt:Date.now()};
      state.items.push(item);created.push([list,item]);
    }
  }
  if (!created.length && !classesChanged) return false;
  save();
  for (const [list,item] of created) {
    // Wait for the first server snapshot before uploading generated blank slots.
    if (!list.sharedId || classbookReady.has(list.sharedId)) syncItem(list,item,'set');
  }
  return true;
}
function classbookHTML(list) {
  const entries = classbookEntries(list), current = classbookWeek();
  if (classbookViewedWeek !== current) {
    classbookOpenWeeks.clear();
    classbookViewedWeek = current;
  }
  if(isGroupbook(list))return groupbookHTML(list,current);
  if(isCraftbook(list))return craftbookClassesHTML(list,entries,current);
  const weeks = [...new Set(entries.map(entry=>entry.week))];
  return `${isCraftbook(list)?`<div class="workbook-tools"><button type="button" class="secondary" data-workbook-action="groups">Klassen & Kinder</button></div>${!workGroupsFor(list).length?'<p class="info">Lege deine Werkgruppen an. Jede Gruppe erhält dann wöchentlich eine eigene Zeile.</p>':''}`:''}<div class="classbook-weeks">${weeks.map(week=>{
    const label=classbookWeekLabel(week);
    const key=list.id+'|'+week;
    const expanded=classbookOpenWeeks.has(key)?classbookOpenWeeks.get(key):week===current;
    return `<details class="classbook-week" data-week="${esc(key)}" ${expanded?'open':'' }><summary class="classbook-week-heading"><h3>${esc(label.schoolLabel)}</h3><span class="calendar-week">${esc(label.calendarLabel)}</span><span>${esc(label.range)}</span><span class="card-chevron" aria-hidden="true"></span></summary><div class="classbook-week-entries">${entries.filter(entry=>entry.week===week).map(entry=>classbookRowHTML(list,entry,label)).join('')}</div></details>`;
  }).join('')}</div>`;
}
function classbookEntryModal(id) {
  const item=state.items.find(item=>item.id===id), meta=item && classbookMeta(item);
  if (!meta) return;
  const list=state.lists.find(list=>list.id===item.listId);
  const craft=isCraftbook(list);
  openModal(classbookLevelLabel(list,meta.level)+' · '+classbookWeekLabel(meta.week).title,`<form id="classbookEntryForm"><label class="field">${craft?'Meine Werkstunde':'Meine Turnstunde'}<textarea name="lesson" maxlength="140" rows="4" placeholder="${craft?'z. B. Untersetzer: Holz schleifen und gestalten':'z. B. Geräteparcours mit Balancieren und Springen'}">${esc(item.done?item.text:'')}</textarea></label><div class="modal-actions"><button class="primary wide" type="submit">Speichern</button></div></form>`);
  $('#classbookEntryForm').onsubmit=event=>{
    event.preventDefault();
    const current=state.items.find(entry=>entry.id===id);
    if (!current) return closeModal();
    const lesson=event.currentTarget.elements.lesson.value.trim().slice(0,140);
    current.text=lesson || meta.level;current.done=!!lesson;current.updatedAt=Date.now();
    persist();syncItem(state.lists.find(list=>list.id===current.listId),current,'set');closeModal();
  };
}
function classbookText(list) {
  if(isGroupbook(list))return groupbookText(list);
  let lastWeek='';
  return classbookEntries(list).map(({item,week,level})=>{
    const heading=week!==lastWeek ? (lastWeek?'\n':'')+classbookWeekLabel(week).title+'\n' : '';
    lastWeek=week;return heading+classbookLevelLabel(list,level)+': '+(item.done?item.text:'Noch nicht eingetragen');
  }).join('\n');
}
function classbookMenu(list) {
  if(isGroupbook(list))return groupbookMenu(list);
  openModal(isCraftbook(list)?'Werken verwalten':'Klassenbuch verwalten',`<form id="classbookSettings"><label class="field">Name<input name="name" maxlength="70" required value="${esc(list.name)}"></label>${colorField(listColor(list))}<div class="modal-actions"><button class="primary wide" type="submit">Speichern</button></div></form><hr class="divider"><div class="modal-actions"><button class="secondary" id="copyClassbook" type="button">Einträge kopieren</button><button class="secondary" id="shareClassbookText" type="button">Als Text teilen</button>${isCraftbook(list)?'<button class="secondary" id="workGroupsSettings" type="button">Klassen & Kinder</button>':'<button class="secondary" id="pairClassbook" type="button">Geräte verbinden</button>'}<button class="danger" id="deleteClassbook" type="button">Klassenbuch löschen</button></div>`);
  $('#classbookSettings').onsubmit=event=>{event.preventDefault();list.name=formVal('name').slice(0,70);list.color=event.currentTarget.elements.listColor.value;persist();syncMeta(list);closeModal();};
  $('#copyClassbook').onclick=async()=>{try{await clipboardText(classbookText(list));alertToast('Klassenbuch kopiert');}catch{alertToast('Kopieren nicht verfügbar');}};
  $('#shareClassbookText').onclick=()=>shareText(list.name,classbookText(list));
  if(isCraftbook(list))$('#workGroupsSettings').onclick=()=>workGroupsModal(list);
  else $('#pairClassbook').onclick=pairModal;
  $('#deleteClassbook').onclick=()=>removeList(list);
}
function refreshClassbookWeek() {
  if (document.hidden || draggedItem || tileDrag || workClassDrag) return;
  if (ensureClassbookWeeks()) {render();fitListOverview();}
}
window.addEventListener('focus',refreshClassbookWeek);
document.addEventListener('visibilitychange',refreshClassbookWeek);
setInterval(refreshClassbookWeek,60000);

// Reihenfolge für den Einkauf. Die Zuordnung wird aus dem Artikelnamen berechnet.
const departments = [
  ['Obst & Gemüse', /^(obst|gem[uü]se|[aä]pfel|apfel|birne|banane|orange|mandarine|zitrone|limette|avocado|kiwi|mango|ananas|melone|traube|beeren|erdbeer|heidelbeer|himbeer|paprika|gurke|zucchini|paradeis|tomate|kartoffel|erdapfel|erd[aä]pfel|zwiebel|knoblauch|karotte|m[oö]hre|salat|rucola|brokkoli|karfiol|blumenkohl|kohl|kraut|k[uü]rbis|melanzani|aubergine|spargel|champignon|pilz|spinat|erbse|fisole|lauch|sellerie|radies|rettich|ingwer|petersil|schnittlauch|basilikum)/],
  ['Brot & Gebäck', /^(brot|semmel|br[oö]tchen|weckerl|kipferl|croissant|baguette|toast|geb[aä]ck|laugen)/],
  ['Kühlregal & Eier', /^(milch|joghurt|yoghurt|skyr|topfen|quark|obers|schlagobers|sahne|butter|k[aä]se|frischk[aä]se|mozzarella|feta|parmesan|gouda|haferdrink|sojadrink|tofu|tempeh|hummus|eier|ei$|kefir|sauerrahm|creme fraiche)/],
  ['Fleisch, Fisch & Wurst', /^(fleisch|faschiertes|hackfleisch|huhn|hendl|h[aä]hnchen|pute|rind|schwein|schnitzel|steak|wurst|schinken|speck|salami|lachs|forelle|kabeljau|garnelen)/],
  ['Vorrat & Backen', /^(nudel|pasta|spaghetti|reis|mehl|zucker|salz|pfeffer|gew[uü]rz|[oö]l|essig|haferflock|m[uü]sli|linsen|kichererbse|bohnen|konserve|dose|passata|tomatenmark|germ|hefe|backpulver|st[aä]rke|br[oü]sel|semmelbr[oö]sel|honig|marmelade|pesto)/],
  ['Süßes & Snacks', /^(schoko|keks|chips|cracker|waffel|gummib[aä]r|popcorn|n[uü]sse|mandeln)/],
  ['Getränke', /^(wasser|mineral|saft|apfelsaft|orangensaft|limonade|cola|bier|wein|kaffee|tee)/],
  ['Haushalt & Drogerie', /^(toilettenpapier|klopapier|k[uü]chenrolle|waschmittel|sp[uü]lmittel|seife|shampoo|zahnpasta|m[uü]llsack|windel|reiniger|tabs)/],
  ['Tiefkühl'],
  ['Sonstiges']
];

function departmentFor(text) {
  const name = text.toLocaleLowerCase('de').trim();
  if (/\b(?:tk|tiefk[uü]hl\w*|tiefgefroren\w*|gefroren\w*)\b/.test(name)) return 'Tiefkühl';
  if (/^(tomatenmark|semmelbr[oö]sel)\b/.test(name)) return 'Vorrat & Backen';
  return departments.find(([, matches]) => matches?.test(name))?.[0] || 'Sonstiges';
}

function itemDepartment(item) {
  return departments.some(([label]) => label === item.department)
    ? item.department : departmentFor(item.text);
}

function categoryModal(id) {
  const item = state.items.find(entry => entry.id === id);
  if (!item || !isShopping(state.lists.find(list => list.id === item.listId))) return;
  const options = departments.map(([label]) =>
    `<button class="category-choice" type="button" data-department="${esc(label)}"
      aria-pressed="${item.department === label}"><span>${esc(label)}</span></button>`
  ).join('');
  openModal('Kategorie ändern', `<p class="info">${esc(item.text)}</p>
    <div id="categoryChoices" class="item-department category-choices">${options}</div>
    <button id="automaticCategory" class="secondary wide" type="button"
      aria-pressed="${!item.department}">Automatisch · ${esc(departmentFor(item.text))}</button>`);

  const choose = department => {
    const current = state.items.find(entry => entry.id === id);
    if (current) {
      current.department = department;
      persist();
    }
    closeModal();
  };
  $('#categoryChoices').onclick = event => {
    const button = event.target.closest('[data-department]');
    if (button) choose(button.dataset.department);
  };
  $('#automaticCategory').onclick = () => choose(undefined);
}

function departmentHTML(items) {
  const grouped = new Map(departments.map(([label]) => [label, []]));
  for (const item of items) grouped.get(itemDepartment(item)).push(item);
  return [...grouped].filter(([, group]) => group.length).map(([label, group]) =>
    `<section class="item-department"><h3><span>${esc(label)}</span></h3>${group.map(item=>itemHTML(item)).join('')}</section>`
  ).join('');
}

function itemInput(item) {
  if (!item.amount) return item.text;
  const combined = `${item.amount} ${item.text}`;
  const parsed = splitQuantity(combined);
  return parsed.text === item.text && parsed.amount === item.amount
    ? combined
    : `${item.text} — ${item.amount}`;
}

function itemHTML(x,dish=false){return `<div class="item ${dish?'dish-item':x.done?'done':''}" data-id="${esc(x.id)}">${dish?'':`<button class="check ${x.done?'checked':''}" data-act="toggle" data-id="${esc(x.id)}" aria-label="${x.done?'Nicht erledigt':'Erledigt'}">${x.done?'✓':''}</button>`}<button class="item-main" data-act="edit" data-id="${esc(x.id)}">${esc(x.text)}${x.amount?`<em>${esc(x.amount)}</em>`:''}</button><button class="item-edit" data-act="edit" data-id="${esc(x.id)}" aria-label="Bearbeiten">⋯</button><button type="button" class="item-grip" aria-label="Eintrag verschieben" title="Gedrückt halten und ziehen oder Pfeiltasten verwenden"><span aria-hidden="true">⠿</span></button></div>`;}
function persist(){save();render();}
function useList(id){if(state.lists.some(x=>x.id===id)){state.activeId=id;persist();}}
function addItem(text,amount=''){const a=active(),t=text.trim();if(!t)return;const parsed=!isShopping(a)?{text:t,amount:''}:splitQuantity(t);let item={id:uid(),listId:a.id,text:(amount?t:parsed.text).slice(0,140),amount:String(amount||parsed.amount).trim().slice(0,100),done:false,updatedAt:Date.now()};state.items.push(item);persist();syncItem(a,item,'set');}
function editItem(id,text,amount){const item=state.items.find(i=>i.id===id);if(!item||!text.trim())return;item.text=text.trim().slice(0,140);item.amount=amount.trim().slice(0,100);item.updatedAt=Date.now();persist();syncItem(state.lists.find(l=>l.id===item.listId),item,'set');}
function toggleItem(id){const item=state.items.find(x=>x.id===id);if(!item||isClassbook(state.lists.find(l=>l.id===item.listId)))return;item.done=!item.done;item.updatedAt=Date.now();persist();syncItem(state.lists.find(l=>l.id===item.listId),item,'set');}
function deleteItem(id){const item=state.items.find(x=>x.id===id);if(!item)return;const l=state.lists.find(x=>x.id===item.listId);state.items=state.items.filter(x=>x.id!==id);persist();syncItem(l,item,'delete');}
function moveItem(id,targetListId){const item=state.items.find(x=>x.id===id),oldList=state.lists.find(x=>x.id===item?.listId),dest=state.lists.find(x=>x.id===targetListId);if(!item||!dest||!oldList||oldList.id===dest.id)return;syncItem(oldList,item,'delete');item.listId=dest.id;item.updatedAt=Date.now();syncItem(dest,item,'set');persist();alertToast('Artikel in „'+dest.name+'“ verschoben');}
function createList(name,store,color){if(!name.trim())return;const l={id:uid(),name:name.trim().slice(0,70),store:store.trim().slice(0,60)||'Alle Geschäfte',sharedId:null,color,area:currentArea()};l.area=listArea(l);state.area=l.area;state.lists.push(l);state.activeId=l.id;openedLists.clear();openedLists.add(l.id);persist();}
function newListModal(){
 const school=currentArea()==='school';
 const choices=school?[['classbook','Turnen'],['craftbook','Werken'],['groupbook','Gruppenbuch'],['todo','To-do']]:[['shopping','Einkauf'],['todo','To-do'],['dishes','Gerichte']];
 const options=choices.map(([type,name],index)=>`<label><input type="radio" name="listType" value="${type}" ${index===0?'checked':''}><span class="category-choice"><span>${name}</span></span></label>`).join('');
 openModal(school?'Neue Schulliste':'Neue private Liste',`<form id="listForm"><fieldset class="list-types item-department"><legend>Listentyp</legend><div class="list-type-options">${options}</div></fieldset><label class="field">Name der Liste<input name="name" placeholder="${school?'z. B. Turnstunden':'z. B. Wocheneinkauf'}" maxlength="70" required autofocus></label><label class="field ${school?'hidden':''}" id="newStoreLabel">Geschäft<select name="store" id="newStore">${storeOptions()}<option value="__custom__">Anderes Geschäft …</option></select></label><label class="field hidden" id="customStoreLabel">Geschäft eingeben<input name="customStore" maxlength="60" placeholder="z. B. Wochenmarkt"></label><label class="field hidden" id="groupBookClassLabel">Klasse<input name="groupBookClass" maxlength="20" value="2c" placeholder="z. B. 2c"></label>${colorField(listColor({},state.lists.length))}<div class="modal-actions"><button class="primary wide" type="submit">Liste erstellen</button></div></form>`);
 const form=$('#listForm'), typeSelect=form.elements.listType, storeSelect=$('#newStore'), customLabel=$('#customStoreLabel');
 form.addEventListener('change',event=>{
   if(event.target.name!=='listType')return;
   const shopping=typeSelect.value==='shopping';
   $('#groupBookClassLabel').classList.toggle('hidden',typeSelect.value!=='groupbook');
   $('#newStoreLabel').classList.toggle('hidden',!shopping);
   customLabel.classList.toggle('hidden',!shopping||storeSelect.value!=='__custom__');
   form.elements.name.placeholder=typeSelect.value==='classbook'?'z. B. Turnstunden':typeSelect.value==='craftbook'?'z. B. Werken 2026/27':typeSelect.value==='groupbook'?'z. B. Integrative Gruppe':shopping?'z. B. Wocheneinkauf':typeSelect.value==='dishes'?'z. B. Lieblingsgerichte':school?'z. B. Schulaufgaben':'z. B. Erledigungen';
 });
 storeSelect.onchange=()=>{customLabel.classList.toggle('hidden',storeSelect.value!=='__custom__');if(!customLabel.classList.contains('hidden'))customLabel.querySelector('input').focus();};
 form.onsubmit=event=>{
   event.preventDefault();
   const type=typeSelect.value;
   if(!choices.some(([allowed])=>allowed===type))return;
   const store=type==='groupbook'?GROUPBOOK_STORE:type==='craftbook'?CRAFTBOOK_STORE:type==='classbook'?CLASSBOOK_STORE:type==='dishes'?DISH_STORE:type==='todo'?TODO_STORE:storeSelect.value==='__custom__'?formVal('customStore'):storeSelect.value;
   if(!store||(type==='shopping'&&[TODO_STORE,DISH_STORE,CLASSBOOK_STORE,CRAFTBOOK_STORE,GROUPBOOK_STORE].includes(store))){alertToast('Bitte ein anderes Geschäft eingeben');return;}
   const schoolClass=type==='groupbook'?String(form.elements.groupBookClass.value).trim().slice(0,20):'';
   if(type==='groupbook'&&!schoolClass){alertToast('Bitte die Klasse eintragen');return;}
   createList(formVal('name'),store,event.currentTarget.elements.listColor.value);
   if(type==='groupbook'){active().groupBookClass=schoolClass;persist();}
   closeModal();
   if(type==='craftbook')workGroupsModal(active());else alertToast('Liste erstellt');
 };
}
function itemModal(id){const x=state.items.find(z=>z.id===id);if(!x)return;if(isClassbook(state.lists.find(l=>l.id===x.listId)))return classbookEntryModal(id);const list=state.lists.find(list=>list.id===x.listId), todo=isTodo(list), dish=isDishes(list);const otherListOptions=state.lists.filter(l=>!isClassbook(l)&&listArea(l)===currentArea()).map(l=>`<option value="${esc(l.id)}" ${l.id===x.listId?'selected':''}>${esc(l.name)} (${isDishes(l)?'Gerichte':isTodo(l)?'To-do':esc(l.store)})</option>`).join('');openModal(dish?'Gericht bearbeiten':todo?'Aufgabe bearbeiten':'Artikel bearbeiten',`<form id="itemForm"><label class="field">${dish?'Gericht':'Artikel'}<input name="name" value="${esc(itemInput(x))}" maxlength="243" placeholder="${dish?'z. B. Paprikahendl':'z. B. 500g Tofu'}" required></label>${dish?`<label class="field">Zutaten · eine pro Zeile<textarea name="ingredients" rows="6" maxlength="12000" placeholder="500 g Hendl&#10;2 Paprika&#10;1 Zwiebel">${esc(x.ingredients || '')}</textarea></label>`:''}<label class="field">Liste<select name="targetList">${otherListOptions}</select></label><div class="modal-actions"><button class="primary" type="submit">Speichern</button>${todo||dish?'':'<button class="secondary" id="itemCategoryBtn" type="button">Kategorie ändern</button>'}<button class="danger" id="deleteItemBtn" type="button">Löschen</button></div></form>`);$('#itemForm').onsubmit=e=>{e.preventDefault();const value=formVal('name');if(!value)return;if(dish){const current=state.items.find(item=>item.id===id);if(!current){closeModal();return;}current.ingredients=formVal('ingredients').slice(0,12000);const oldName=current.text;const newName=value.slice(0,140);if(oldName!==newName&&!listItems(list.id).some(item=>item.id!==id&&dishKey(item.text)===dishKey(oldName))){for(const plan of [list.weekPlan,planDrafts.get(list.id)]){if(!plan)continue;const index=plan.findIndex(name=>dishKey(name)===dishKey(oldName));if(index>=0)plan[index]=plan.some((name,i)=>i!==index&&dishKey(name)===dishKey(newName))?'':newName;}}save();}if(value!==itemInput(x)){const parsed=todo||dish?{text:value,amount:''}:splitQuantity(value);editItem(id,parsed.text,parsed.amount);}const dest=formVal('targetList');if(dest && dest!==x.listId)moveItem(id,dest);closeModal();};if(!todo&&!dish)$('#itemCategoryBtn').onclick=()=>categoryModal(id);$('#deleteItemBtn').onclick=async()=>{if(await confirmDeletion('Eintrag löschen?', '„'+x.text+'“ wird aus der Liste gelöscht.')){deleteItem(id);closeModal();}};}
function listModal(){let l=active();if(isClassbook(l))return classbookMenu(l);openModal('Liste verwalten',`
<div class="list-menu-grid">
  <button id="syncListBtn" class="menu-action" type="button"><span>♧</span> Liste mit Partnerin verbinden <small>QR-Code / Synchronisierung</small></button>
  <button id="cloneListBtn" class="menu-action" type="button"><span>▤</span> Liste klonen <small>Eine private Kopie für den nächsten Einkauf</small></button>
  <button id="copyEntriesBtn" class="menu-action" type="button"><span>⧉</span> Offene Einträge kopieren</button>
  <button id="cutEntriesBtn" class="menu-action" type="button"><span>↗</span> Offene Einträge verschieben <small>Dann andere Liste auswählen und einfügen</small></button>
  <button id="pasteEntriesBtn" class="menu-action" type="button"><span>↙</span> Einträge einfügen <small>Aus anderer Liste oder als Text</small></button>
  <button id="shareEntriesBtn" class="menu-action" type="button"><span>◇</span> Einträge teilen <small>Über das Android-Teilen-Menü</small></button>
  <button id="exportFromMenuBtn" ${!isShopping(l)?'hidden':''} class="menu-action" type="button"><span>⇧</span> Export für Gurkerl <small>Liste kopieren, Text oder CSV</small></button>
</div>
<hr class="divider">
<form id="listEditForm"><label class="field">Listenname<input name="name" maxlength="70" value="${esc(l.name)}" required></label>${isTodo(l)?`<label class="field">Bereich<select name="area"><option value="private" ${listArea(l)==='private'?'selected':''}>Privat</option><option value="school" ${listArea(l)==='school'?'selected':''}>Schule</option></select></label>`:''}${!isShopping(l)?'':`<label class="field">Geschäft<input name="store" list="storeSuggestions" maxlength="60" value="${esc(l.store)}" autocomplete="off"><datalist id="storeSuggestions">${storeOptions()}</datalist></label>`}${colorField(listColor(l))}<div class="modal-actions"><button class="primary" type="submit">Speichern</button><button class="secondary" id="clearDoneBtn" type="button">Erledigte entfernen</button></div></form>
<hr class="divider"><button class="danger" id="clearListBtn" type="button">Liste leeren</button> <button class="danger" id="deleteListBtn" type="button">Liste löschen</button>
<p class="info">Bei einer geteilten Liste sehen alle verbundenen Personen Änderungen an den Artikeln. Synchronisierung funktioniert erst nach der Firebase-Einrichtung.</p>`);
 $('#listEditForm').onsubmit=e=>{e.preventDefault();l.name=formVal('name').slice(0,70);if(isTodo(l)){l.area=formVal('area')==='school'?'school':'private';state.area=l.area;}if(isShopping(l))l.store=formVal('store').slice(0,60)||'Alle Geschäfte';l.color=e.currentTarget.elements.listColor.value;persist();syncMeta(l);closeModal();};
 $('#clearDoneBtn').onclick=async()=>{if(await clearDone(l))closeModal();};
 $('#deleteListBtn').onclick=()=>removeList(l);
 $('#cloneListBtn').onclick=cloneCurrentList;
 $('#clearListBtn').onclick=clearCurrentList;
 $('#copyEntriesBtn').onclick=()=>rememberEntries('copy');
 $('#cutEntriesBtn').onclick=()=>rememberEntries('cut');
 $('#pasteEntriesBtn').onclick=pasteEntries;
 $('#shareEntriesBtn').onclick=shareEntries;
 $('#syncListBtn').onclick=()=>{closeModal();pairModal();};
 $('#exportFromMenuBtn').onclick=()=>{closeModal();exportModal();};
}
// Die folgenden Aktionen sind eigenständig implementiert, nicht aus der Referenz-App kopiert.
function cloneCurrentList(){
 const source=active();
 const target={id:uid(),name:(source.name+' (Kopie)').slice(0,70),store:source.store||'Alle Geschäfte',sharedId:null,area:listArea(source)};
 const copied=listItems(source.id).map(i=>({id:uid(),listId:target.id,text:i.text,amount:i.amount||'',done:false,updatedAt:Date.now()}));
 state.lists.push(target);state.items.push(...copied);state.activeId=target.id;
 persist();closeModal();alertToast('Private Kopie mit '+copied.length+' Artikeln erstellt');
}
function confirmDeletion(title, message) {
  const dialog = document.createElement('dialog');
  dialog.className = 'delete-dialog';
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `<form method="dialog">
    <h2>${esc(title)}</h2>
    <p>${esc(message)}</p>
    <div class="modal-actions">
      <button class="secondary" value="cancel" autofocus>Abbrechen</button>
      <button class="danger" value="delete">Löschen</button>
    </div>
  </form>`;
  document.body.append(dialog);
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === 'delete');
    }, {once: true});
    dialog.showModal();
  });
}

async function removeList(list) {
  if (state.lists.length === 1) return alertToast('Mindestens eine Liste behalten');
  const message = list.sharedId
    ? `„${list.name}“ wird von diesem Gerät entfernt. Für andere bleibt die Liste erhalten.`
    : `„${list.name}“ und alle Einträge werden gelöscht.`;
  if (!await confirmDeletion('Liste löschen?', message)) return;
  planDrafts.delete(list.id);
  openedLists.delete(list.id);
  shownDone.delete(list.id);
  stopListen(list.sharedId);
  state.lists = state.lists.filter(entry => entry.id !== list.id);
  state.items = state.items.filter(item => item.listId !== list.id);
  state.activeId = areaLists()[0]?.id || null;
  persist();
  closeModal();
}
async function clearDone(list) {
  const completed = listItems(list.id).filter(item => item.done);
  if (!completed.length) {
    alertToast('Nichts zu entfernen');
    return false;
  }
  if (!await confirmDeletion('Erledigte löschen?', 'Offene Einträge bleiben auf der Liste.')) return false;
  const ids = new Set(completed.map(item => item.id));
  state.items = state.items.filter(item => item.listId !== list.id || !ids.has(item.id));
  completed.forEach(item => syncItem(list, item, 'delete'));
  shownDone.delete(list.id);
  persist();
  return true;
}
async function clearCurrentList(){
 const l=active(),items=listItems(l.id);
 if(!items.length){alertToast('Liste ist bereits leer');return;}
 if(!await confirmDeletion('Liste leeren?', 'Alle Einträge in „'+l.name+'“ werden gelöscht.'))return;
 for(const item of items)syncItem(l,item,'delete');
 state.items=state.items.filter(i=>i.listId!==l.id);
 persist();closeModal();alertToast('Liste geleert');
}
function rememberEntries(mode){
 const l=active();const items=listItems(l.id).filter(i=>!i.done);
 if(!items.length){alertToast('Keine offenen Einträge');return;}
 state.entryBuffer={mode,sourceId:l.id,items:items.map(i=>({id:i.id,text:i.text,amount:i.amount||''}))};
 save();closeModal();
 if(mode==='cut')alertToast(items.length+' Einträge zum Verschieben vorgemerkt');
 else{clipboardText(textFor(l)).then(()=>alertToast(items.length+' Einträge kopiert')).catch(()=>alertToast('Für andere Listen vorgemerkt'));}
}
function pasteEntries(){
 const dest=active(),buffer=state.entryBuffer;
 if(!buffer?.items?.length){closeModal();recipeImportModal();return;}
 let count=0,skipped=0;
 const seen=new Set(listItems(dest.id).filter(i=>!i.done).map(i=>`${i.text.toLocaleLowerCase('de').trim()}|${(i.amount||'').toLocaleLowerCase('de').trim()}`));
 for(const original of buffer.items){
   const key=`${original.text.toLocaleLowerCase('de').trim()}|${original.amount.toLocaleLowerCase('de').trim()}`;
   if(seen.has(key)){skipped++;continue;}
   if(buffer.mode==='cut'){
     const current=state.items.find(i=>i.id===original.id && i.listId===buffer.sourceId);
     if(!current){skipped++;continue;}
     if(current.listId!==dest.id){const src=state.lists.find(l=>l.id===current.listId);syncItem(src,current,'delete');current.listId=dest.id;current.updatedAt=Date.now();syncItem(dest,current,'set');}
   } else {
     const item={id:uid(),listId:dest.id,text:original.text,amount:original.amount,done:false,updatedAt:Date.now()};
     state.items.push(item);syncItem(dest,item,'set');
   }
   seen.add(key);count++;
 }
 if(buffer.mode==='cut' && skipped===0)state.entryBuffer=null;
 persist();closeModal();alertToast(`${count} Einträge eingefügt${skipped?' · '+skipped+' übersprungen':''}`);
}
async function shareEntries(){
 const l=active(),text=textFor(l);
 if(!text){alertToast('Keine offenen Einträge');return;}
 const message=l.name+(!isShopping(l)?'':' ('+l.store+')')+'\n\n'+text;
 closeModal();
 return shareText(l.name,message);
}
async function shareText(title,message){
 if(window.AndroidEinkauf?.shareText){window.AndroidEinkauf.shareText(message);return;}
 if(navigator.share){try{await navigator.share({title,text:message});}catch(e){}return;}
 try{await clipboardText(message);alertToast('Einträge zum Teilen kopiert');}catch(e){alertToast('Teilen nicht verfügbar');}
}
function cleanLines(text){return String(text||'').replace(/\r/g,'').split('\n').map(s=>s.replace(/^\s*(?:[-•*☐☑✓]\s*|\d{1,3}[.)]\s+|\?\s+)/,'').replace(/[\s\-]+$/,'').trim()).filter(x=>x.length>0&&x.length<170).slice(0,150);}
const spokenNumbers = new Map([
  ['ein',1],['eine',1],['einen',1],['eins',1],['zwei',2],['drei',3],
  ['vier',4],['fünf',5],['sechs',6],['sieben',7],['acht',8],['neun',9],
  ['zehn',10],['elf',11],['zwölf',12],['zwanzig',20],['hundert',100]
]);

function splitSpokenProducts(line) {
  const words = line.split(/\s+/);
  const products = [];
  let start = 0;
  let hasProduct = false;

  for (let index = 0; index < words.length; index++) {
    const word = words[index].toLocaleLowerCase('de-AT');
    const next = words[index + 1]?.toLocaleLowerCase('de-AT') || '';
    const startsAmount = (/^\d+(?:[,.]\d+)?(?:kg|g|l|ml)?$/i.test(word)
      || spokenNumbers.has(word)) && next !== '';
    const startsFrozenProduct = /^(?:tk|tiefgekühlt(?:e|er|es)?)$/.test(word) && next !== '';
    const isProduct = departments.some(([, matches]) => matches?.test(word === 'creme' ? word + ' ' + next : word));

    if (hasProduct && (startsAmount || startsFrozenProduct || isProduct)) {
      products.push(words.slice(start, index).join(' '));
      start = index;
      hasProduct = false;
    }
    if (isProduct) hasProduct = true;
  }
  products.push(words.slice(start).join(' '));
  return products;
}

function dictationLines(text, inferProducts = false) {
  return text
    .replace(/\b(?:komma|neue zeile)\b/gi, '\n')
    .split(/(?<!\d)[,.]|[,.](?!\d)|[;\r\n]|\s+und\s+/i)
    .map(line => line.trim())
    .filter(Boolean)
    .flatMap(line => inferProducts ? splitSpokenProducts(line) : [line])
    .map(line => line.replace(/^([\p{L}]+)\s+/u, (match, word) =>
      spokenNumbers.has(word.toLowerCase()) ? spokenNumbers.get(word.toLowerCase()) + ' ' : match
    ))
    .map(line => line.replace(/^(\d+(?:[,.]\d+)?)\s+(kilogramm|gramm|milliliter)\s+/i,
      (_, amount, unit) => amount + ' ' + {kilogramm:'kg', gramm:'g', milliliter:'ml'}[unit.toLowerCase()] + ' '
    ))
    .join('\n');
}

let activeDictation = null;

function stopDictation() {
  const recognition = activeDictation;
  activeDictation = null;
  recognition?.abort();
}

function dictationModal(listId) {
  const todo = !isShopping(state.lists.find(list => list.id === listId));
  openModal('Liste diktieren', `<p class="info">${todo?'Diktiere eine Aufgabe pro Satz. Du kannst die Zeilen vor dem Übernehmen korrigieren.':'Sprich die Artikel einfach hintereinander, etwa „Milch Brot 500 Gramm Tofu“. Du kannst die Zeilen vor dem Übernehmen korrigieren.'}</p>
    <p id="dictationStatus" class="scan-status" role="status"></p>
    <label class="field">Artikel prüfen<textarea id="dictationText" rows="6" placeholder="Ein Artikel pro Zeile"></textarea></label>
    <div class="modal-actions">
      <button id="dictationStart" class="secondary" type="button">Diktieren</button>
      <button id="dictationStop" class="secondary" type="button" hidden>Fertig</button>
      <button id="dictationAdd" class="primary" type="button">Artikel übernehmen</button>
    </div>`);
  const status = $('#dictationStatus');
  const input = $('#dictationText');
  const start = $('#dictationStart');
  const stop = $('#dictationStop');
  const add = $('#dictationAdd');
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const keyboardHint = 'Tippe ins Textfeld und nutze das Mikro deiner Tastatur. Setze jeden Artikel in eine eigene Zeile.';
  add.onclick = () => {
    const count = addMultiple(todo ? input.value : dictationLines(input.value), listId);
    if (count) {
      closeModal();
      alertToast(count + ' Artikel hinzugefügt');
    } else {
      status.textContent = 'Keine neuen Artikel zum Übernehmen.';
    }
  };

  if (!Recognition) {
    start.hidden = true;
    status.textContent = keyboardHint;
    return;
  }

  start.onclick = () => {
    const recognition = new Recognition();
    recognition.lang = 'de-AT';
    recognition.continuous = true;
    const previousText = input.value.trim();
    const transcripts = [];
    let failure = false;
    activeDictation = recognition;
    start.disabled = add.disabled = input.readOnly = true;
    stop.hidden = false;
    stop.disabled = false;
    status.textContent = 'Ich höre zu …';
    stop.onclick = () => {
      stop.disabled = true;
      recognition.stop();
    };
    recognition.onresult = event => {
      if (activeDictation !== recognition) return;
      for (let index = event.resultIndex; index < event.results.length; index++) {
        const result = event.results[index];
        if (result.isFinal) transcripts[index] = todo ? result[0].transcript.trim().replace(/([.!?])\s+/g, '$1\n') : dictationLines(result[0].transcript, true);
      }
      input.value = [previousText, ...transcripts].filter(Boolean).join('\n');
    };
    recognition.onerror = () => {
      if (activeDictation !== recognition) return;
      failure = true;
      status.textContent = 'Spracherkennung nicht verfügbar. ' + keyboardHint;
    };
    recognition.onend = () => {
      if (activeDictation !== recognition) return;
      activeDictation = null;
      start.disabled = add.disabled = input.readOnly = false;
      stop.hidden = true;
      if (!failure) status.textContent = input.value.trim()
        ? 'Bitte prüfen und bei Bedarf korrigieren.'
        : 'Ich habe nichts verstanden. Du kannst es noch einmal versuchen.';
    };
    try {
      recognition.start();
    } catch {
      recognition.onerror();
      recognition.onend();
    }
  };
  start.click();
}

function splitQuantity(raw){const s=String(raw||'').trim();const note=s.match(/^(.+?)\s+—\s+(.+)$/);if(note)return {text:note[1].trim(),amount:note[2].trim()};const prefix=s.match(/^(\d+(?:[,.]\d+)?\s*(?:kg|g|l|liter|ml|stk\.?|st\.?|packungen?|stück|x|becher|flaschen?|dosen?|bund|päckchen|el|tl))\s+(.+)$/i);if(prefix)return {amount:prefix[1].trim(),text:prefix[2].trim()};const simple=s.match(/^(\d+(?:[,.]\d+)?)\s*[x×]\s+(.+)$/i);if(simple)return {amount:simple[1]+' ×',text:simple[2].trim()};const numeric=s.match(/^(\d+(?:[,.]\d+)?)\s+(.+)$/);if(numeric)return {amount:numeric[1],text:numeric[2].trim()};return {amount:'',text:s};}
function addMultiple(raw,listId){const lines=cleanLines(raw),l=state.lists.find(x=>x.id===listId)||active();const entries=lines.map(line=>isShopping(l)?splitQuantity(line):{text:line,amount:''});return addParsedItems(entries,l);}
function addParsedItems(entries,l){let added=0,skipped=0;const seen=new Set(listItems(l.id).filter(i=>!i.done).map(i=>`${i.text.toLocaleLowerCase('de').trim()}|${i.amount.toLocaleLowerCase('de').trim()}`));for(const parsed of entries){const key=`${parsed.text.toLocaleLowerCase('de').trim()}|${parsed.amount.toLocaleLowerCase('de').trim()}`;if(seen.has(key)){skipped++;continue;}seen.add(key);const item={id:uid(),listId:l.id,text:parsed.text.slice(0,140),amount:parsed.amount.slice(0,100),done:false,updatedAt:Date.now()};state.items.push(item);syncItem(l,item,'set');added++;}persist();if(skipped)alertToast(`${skipped} doppelte Artikel übersprungen`);return added;}
function textFor(list,openOnly=true){if(isClassbook(list))return classbookText(list);const items=listItems(list.id).filter(x=>!openOnly||!x.done);return items.map(x=>`${x.amount?x.amount+' ':''}${x.text}`).join('\n');}
async function copyCurrent(){let t=textFor(active());if(!t){alertToast('Keine offenen Artikel zum Kopieren');return;}const full=`Finde bitte möglichst günstige passende Produkte für diese Einkaufsliste und füge sie meinem Warenkorb hinzu. Vergleiche den Grundpreis, beachte Mengen und frage bei Unklarheiten nach:\n\n${t}`;try{await clipboardText(full);alertToast('Für Gurkerl / Maia kopiert');}catch(e){openModal('Liste zum Kopieren',`<textarea class="editarea" readonly id="copyArea">${esc(full)}</textarea><p class="info">Text markieren und kopieren.</p>`);$('#copyArea').select();}}
function downloadFile(filename,text,type){if(window.AndroidEinkauf?.saveFile){window.AndroidEinkauf.saveFile(filename,text,type);return;}const b=new Blob([text],{type});let url=URL.createObjectURL(b),a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);}
function exportModal(){let l=active();openModal('Export & Gurkerl',`<p class="notice">Für Gurkerl kopieren wir die offenen Artikel als Text mit einer Bitte um günstige passende Produkte. Anschließend in den Maia-Chat einfügen. Der Warenkorb wird nicht automatisch übertragen.</p><div class="modal-actions"><button class="primary wide" id="copyMaia">Für Gurkerl kopieren</button><button class="secondary" id="openGurkerl">Gurkerl öffnen ↗</button><button class="secondary" id="copyPlain">Nur Liste kopieren</button><button class="secondary" id="exportTxt">Textdatei exportieren</button><button class="secondary" id="exportCsv">CSV exportieren</button></div>`);$('#copyMaia').onclick=copyCurrent;$('#openGurkerl').onclick=()=>{if(window.AndroidEinkauf?.openURL)window.AndroidEinkauf.openURL('https://www.gurkerl.at/');else window.open('https://www.gurkerl.at/','_blank','noopener');};$('#copyPlain').onclick=async()=>{let t=textFor(l);if(!t){alertToast('Keine offenen Artikel');return;}try{await clipboardText(t);alertToast('Liste kopiert');}catch(e){alertToast('Kopieren nicht verfügbar');}};$('#exportTxt').onclick=()=>downloadFile('Einkauf-'+slug(l.name)+'.txt',textFor(l),'text/plain;charset=utf-8');$('#exportCsv').onclick=()=>{let rows=[['Artikel','Menge','Erledigt','Geschäft'],...listItems(l.id).map(x=>[x.text,x.amount,x.done?'ja':'nein',l.store])];downloadFile('Einkauf-'+slug(l.name)+'.csv','\ufeff'+rows.map(r=>r.map(s=>'"'+String(s).replace(/"/g,'""')+'"').join(';')).join('\r\n'),'text/csv;charset=utf-8');};}
async function clipboardText(t){if(window.AndroidEinkauf?.copyText){window.AndroidEinkauf.copyText(t);return;}if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(t);return;}const el=document.createElement('textarea');el.value=t;el.style.position='fixed';el.style.opacity='0';document.body.appendChild(el);el.select();const ok=document.execCommand('copy');el.remove();if(!ok)throw Error('Zwischenablage nicht verfügbar');}
function recipeImportModal(){const target=active();openModal('Zutaten übernehmen',`<div class="notice">Kopiere die Zutaten aus einem Rezept hierher – eine Zutat pro Zeile. Die App erkennt viele Mengen und vermeidet identische Doppeleinträge.</div><label class="field">Zutaten aus Rezept oder Textliste<textarea id="recipeLines" name="recipeLines" rows="8" placeholder="2 Zucchini\n500 g Pasta\n1 Zitrone\nOlivenöl"></textarea></label><div class="import-preview"><strong>Übernahme:</strong> Die Artikel landen in „${esc(target.name)}“. Mengen werden separat gespeichert. Du kannst jeden Artikel danach ändern oder einem anderen Geschäft zuordnen.</div><button class="primary wide" id="recipeCommit">Zutaten übernehmen</button>`);$('#recipeCommit').onclick=()=>{const n=addMultiple($('#recipeLines').value,target.id);if(n){closeModal();alertToast(`${n} Zutaten hinzugefügt`);}else alertToast('Keine neuen Artikel erkannt');};}
function slug(s){return s.toLowerCase().replace(/[^a-z0-9äöüß-]/gi,'-').replace(/-+/g,'-').slice(0,50);}
let scanTarget=null;
function scanModal(){scanTarget=active().id;openModal('Zettel scannen',`<p class="info">Zettel möglichst gerade, bei gutem Licht und mit großer Schrift im Bild fotografieren. ${SCAN_URL?'Das Foto wird nur zur Erkennung an einen KI-Dienst gesendet und nicht gespeichert.':'Ohne KI-Dienst klappt nur Gedrucktes zuverlässig, Handschrift kaum.'}</p><div class="modal-actions"><button class="primary" id="chooseCamera" type="button">Foto aufnehmen</button><button class="secondary" id="chooseImage" type="button">Aus Galerie</button></div><div id="scanPreview"></div><p id="ocrStatus" class="scan-status" style="margin:14px 0">${SCAN_URL?'Bereit – Foto aufnehmen oder auswählen.':'Bereit. Du kannst die Artikel auch direkt unten eintippen.'}</p><label class="field">Erkannte Artikel – ein Artikel pro Zeile<textarea name="scantext" id="scanText" placeholder="Milch\nBrot\nÄpfel" rows="7"></textarea></label><div class="modal-actions"><button class="primary wide" id="addScanned" type="button">Artikel zur aktiven Liste hinzufügen</button></div>`);$('#chooseCamera').onclick=()=>pickScanFile(true);$('#chooseImage').onclick=()=>pickScanFile(false);$('#addScanned').onclick=()=>{const n=addMultiple($('#scanText').value,scanTarget);if(n){closeModal();alertToast(`${n} Artikel hinzugefügt`);}else alertToast('Bitte zuerst Artikel eingeben');};}
function pickScanFile(camera){const f=$('#scanFile');if(camera)f.setAttribute('capture','environment');else f.removeAttribute('capture');f.click();}
function setOCRStatus(s){const el=$('#ocrStatus');if(el)el.textContent=s;}
function setScanBusy(b){['#chooseCamera','#chooseImage','#addScanned'].forEach(q=>{const el=$(q);if(el)el.disabled=b;});}
async function encodeScanImage(file,{max=1568,quality=.85,gray=false}={}){try{const bitmap=await createImageBitmap(file);const scale=Math.min(1,max/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);if(gray)ctx.filter='grayscale(1) contrast(1.35)';ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();return canvas.toDataURL('image/jpeg',quality);}catch(e){return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});}}
// Handschrift: Foto an den eigenen Worker (Claude Vision). Klassische OCR (Tesseract) kann Handschrift praktisch nicht lesen.
async function recognizeCloud(dataURL){const m=/^data:(image\/[a-z+]+);base64,(.+)$/i.exec(dataURL);if(!m)throw new Error('Bildformat nicht unterstützt');const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),45000);
 try{const res=await fetch(SCAN_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({image:m[2],mediaType:m[1].toLowerCase(),store:(state.lists.find(x=>x.id===scanTarget)||active()).store}),signal:ctrl.signal});const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error(data.error||('Fehler '+res.status));
  const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
  return (Array.isArray(data.items)?data.items:[]).map(it=>{const o=it&&typeof it==='object'?it:{text:it};const text=clean(o.text).slice(0,140);if(!text)return '';const amount=clean(o.amount).slice(0,40);return (o.unsure?'? ':'')+(amount?amount+' ':'')+text;}).filter(Boolean).slice(0,150);}
 catch(e){throw e.name==='AbortError'?new Error('Zeitüberschreitung'):e;}
 finally{clearTimeout(timer);}}
async function handleImage(file){if(!file)return;if(!$('#scanText'))scanModal();setScanBusy(true);
 try{
  setOCRStatus('Foto wird vorbereitet …');
  let photo;try{photo=await encodeScanImage(file,{max:1568,quality:.85});}catch(e){setOCRStatus('Das Foto konnte nicht gelesen werden. Bitte erneut versuchen.');return;}
  const pv=$('#scanPreview');if(pv)pv.innerHTML=`<img alt="Dein Zettel" src="${photo}" style="display:block;width:100%;max-height:220px;object-fit:contain;margin-top:14px;border-radius:14px;background:#fffefa;border:1px solid #e1e7d9">`;
  if(SCAN_URL&&navigator.onLine){
   try{
    setOCRStatus('Zettel wird gelesen … (meist 5–15 Sekunden)');
    const lines=await recognizeCloud(photo);const box=$('#scanText');if(!box)return;
    if(!lines.length){setOCRStatus('Keine Artikel erkannt. Bitte näher, gerader und heller fotografieren – oder unten eintippen.');return;}
    box.value=lines.join('\n');const unsure=lines.filter(l=>l.startsWith('?')).length;
    setOCRStatus(`${lines.length} Artikel erkannt.${unsure?` ${unsure} unsicher (mit „?“ markiert) – bitte prüfen.`:' Bitte kurz kontrollieren.'}`);return;
   }catch(e){console.warn('KI-Scan',e);setOCRStatus('KI-Erkennung nicht erreichbar ('+(e.message||'Fehler')+'). Versuche einfache Texterkennung …');}
  }
  if(window.AndroidEinkauf?.recognizeImage){window.AndroidEinkauf.recognizeImage(photo);return;}
  try{
   setOCRStatus('Texterkennung wird geladen (beim ersten Mal online) …');await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js');
   const gray=await encodeScanImage(file,{max:2000,quality:.92,gray:true});setOCRStatus('Schrift wird gelesen …');
   const worker=await Tesseract.createWorker('deu');
   try{await worker.setParameters({tessedit_pageseg_mode:'6'});const result=await worker.recognize(gray);const box=$('#scanText');if(box)box.value=cleanLines(result.data.text).join('\n');}finally{await worker.terminate();}
   setOCRStatus('Einfache Texterkennung: Gedrucktes klappt, Handschrift wird oft falsch gelesen. Bitte alles prüfen.');
  }catch(e){setOCRStatus('Automatische Erkennung derzeit nicht verfügbar. Bitte Artikel unten eintippen.');}
 }finally{setScanBusy(false);}}
window.onAndroidOCR=(text,error)=>{if(!$('#scanText'))return;if(error){setOCRStatus('Erkennung fehlgeschlagen: '+error);return;}$('#scanText').value=cleanLines(text||'').join('\n');setOCRStatus('Foto erkannt. Bitte die Wörter vor dem Übernehmen kontrollieren.');};
const loadedScripts=new Map();
function loadScript(src){if(loadedScripts.has(src))return loadedScripts.get(src);const p=new Promise((resolve,reject)=>{const el=document.createElement('script');el.src=src;el.onload=resolve;el.onerror=()=>{loadedScripts.delete(src);reject(new Error('Laden fehlgeschlagen'));};document.head.append(el);});loadedScripts.set(src,p);return p;}
function backup(){let b={format:'einkauf-v1',date:new Date().toISOString(),data:{version:1,activeId:state.activeId,lists:state.lists.map(l=>({...l,sharedId:null})),items:state.items}};downloadFile('Einkauf-Backup-'+new Date().toISOString().slice(0,10)+'.json',JSON.stringify(b,null,2),'application/json;charset=utf-8');}
function settingsModal(){openModal('Einstellungen & Backup',`<label class="field">Farbschema<select id="themeSelect">${THEMES.map(([id,label])=>`<option value="${id}" ${document.documentElement.dataset.theme===id?'selected':''}>${label}</option>`).join('')}</select></label><hr class="divider"><p class="modal-label">Deine Daten</p><p class="info">Alle Listen werden auf diesem Gerät gespeichert. Eine gemeinsame Liste wird zusätzlich mit Firebase synchronisiert, sobald Firebase eingerichtet wurde.</p><div class="modal-actions"><button class="primary" id="backupSave">JSON-Backup speichern</button><button class="secondary" id="backupLoad">Backup wiederherstellen</button></div><hr class="divider"><p class="modal-label">Partner-Synchronisierung</p><p class="info" id="syncInfo">${esc(firebaseReady?'Angemeldet: '+cloudUser.email:'Bitte mit Google anmelden. Lokale Listen funktionieren trotzdem.')} ${esc(cloudError)}</p><button id="googleLogin" class="primary">Mit Google anmelden</button><button id="googleLogout" class="secondary">Abmelden</button><button id="openPair" class="secondary">Gemeinsam verbinden</button><hr class="divider"><p class="modal-label">Hinweis</p><p class="info">Cloud-Zugriff erhalten nur freigeschaltete Google-Konten. Lokale Listen bitte weiterhin per JSON sichern.</p>`);
 $('#themeSelect').onchange = event => {
   const theme = event.target.value;
   applyTheme(theme);
   try { localStorage.setItem(THEME_KEY, theme); }
   catch { alertToast('Farbschema konnte nicht dauerhaft gespeichert werden'); }
 };
 $('#googleLogin').onclick=()=>{if(!window.firebase){alertToast('Verbindung wird geladen. Bitte kurz warten.');return;}googleLogin();};$('#googleLogout').onclick=async()=>{if(window.firebase)await firebase.auth().signOut();settingsModal();};$('#backupSave').onclick=backup;$('#backupLoad').onclick=()=>$('#backupFile').click();$('#openPair').onclick=pairModal;}
async function restore(file){if(!file)return;try{let j=JSON.parse(await file.text());if(j.format!=='einkauf-v1'||!Array.isArray(j.data?.lists)||!Array.isArray(j.data?.items)||j.data.lists.length>100||j.data.items.length>10000)throw Error('Unbekanntes Dateiformat');const ids=new Set(j.data.lists.map(x=>x.id));let lists=j.data.lists.filter(x=>typeof x.id==='string'&&typeof x.name==='string').map(x=>({id:x.id.slice(0,80),name:x.name.slice(0,70),store:String(x.store||'Alle Geschäfte').slice(0,60),sharedId:null,area:listArea(x),workGroups:isCraftbook(x)?cleanWorkGroups(x.workGroups):undefined,workClassesInitialized:isCraftbook(x)?x.workClassesInitialized===true:undefined,groupBookWeeks:isGroupbook(x)?cleanGroupBookWeeks(x.groupBookWeeks):undefined,groupBookClass:isGroupbook(x)?String(x.groupBookClass||'').trim().slice(0,20):undefined,weekPlan:isDishes(x)&&Array.isArray(x.weekPlan)?WEEKDAYS.map((_,i)=>typeof x.weekPlan[i]==='string'?x.weekPlan[i].slice(0,140):''):undefined,color:LIST_COLORS.has(x.color)?x.color:undefined}));let items=j.data.items.filter(x=>ids.has(x.listId)&&typeof x.text==='string').map(x=>({id:String(x.id).slice(0,80),listId:String(x.listId).slice(0,80),text:x.text.slice(0,140),amount:String(x.amount||'').slice(0,100),done:!!x.done,ingredients:typeof x.ingredients==='string'?x.ingredients.slice(0,12000):undefined,department:departments.some(([label])=>label===x.department)?x.department:undefined,updatedAt:Number(x.updatedAt)||Date.now()}));if(!lists.length)throw Error('Keine Listen');if(!confirm('Aktuelle lokale Listen durch dieses Backup ersetzen?'))return;listeners.forEach(off=>off());listeners.clear();planDrafts.clear();state={...initial(),lists,items,activeId:lists[0].id,area:listArea(lists[0])};persist();closeModal();alertToast('Backup wiederhergestellt');}catch(e){alertToast('Backup ungültig: '+e.message);}}
// Firebase cloud. Auth is per-device, users are authenticated anonymously.
let authWatching=false;
let authAttempt=0;
async function applyUser(user){const attempt=++authAttempt;for(const off of listeners.values())off();listeners.clear();cloudUser=null;firebaseReady=false;cloudError='';
 if(user&&!user.isAnonymous){try{const approved=await cloud.collection('allowedUsers').doc(user.uid).get({source:'server'});if(attempt!==authAttempt)return;if(!approved.exists||approved.data().enabled!==true){cloudError='Dieses Google-Konto ist noch nicht freigeschaltet. Nutzer-ID: '+user.uid;}else{cloudUser=user;firebaseReady=true;for(const l of state.lists)if(l.sharedId)watchList(l);alertToast('Google-Anmeldung und Cloud bereit');}}catch(e){if(attempt!==authAttempt)return;cloudError='Freischaltung konnte nicht geprüft werden. Nutzer-ID: '+user.uid+' — '+(navigator.onLine?e.message:'kein Internet');}}
 render();if(!$('#overlay').hidden&&$('#syncInfo'))settingsModal();}
async function initFirebase(){const cfg=window.WOHIN_FIREBASE_CONFIG;if(!cfg?.apiKey||!cfg?.projectId)return;firebaseBusy=true;
try{await loadScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');await loadScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js');await loadScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js');
if(!firebase.apps.length)firebase.initializeApp(cfg);cloud=firebase.firestore();
if(!authWatching){authWatching=true;firebase.auth().onAuthStateChanged(applyUser);}
}catch(e){cloudError=e.message||String(e);render();}finally{firebaseBusy=false;}}
async function googleLogin(){try{await firebase.auth().signInWithPopup(new firebase.auth.GoogleAuthProvider());}catch(e){const m={'auth/unauthorized-domain':'Diese Adresse ist in Firebase nicht freigegeben: Authentication → Einstellungen → Autorisierte Domains → '+location.hostname+' hinzufügen.','auth/popup-blocked':'Das Anmeldefenster wurde blockiert. Bitte Pop-ups für diese Seite erlauben.','auth/popup-closed-by-user':'Anmeldung abgebrochen.','auth/network-request-failed':'Kein Internet.'};alertToast(m[e.code]||('Google-Anmeldung: '+e.message),e.code==='auth/unauthorized-domain'?9000:4000);}}
function needCloud(){if(!firebaseReady||!cloudUser||!cloud){settingsModal();return false;}return true;}
const sharedRef=id=>cloud.collection('sharedLists').doc(id);
let syncing = false;
let retrySync;
function queueChange(change) {
  state.pending.push(change);
  save();
  flushPending();
}

function syncItem(list, item, op) {
  if (!list?.sharedId || isCraftbook(list) || isGroupbook(list)) return;
  queueChange({id: list.sharedId, itemId: item.id, op, payload: {
    text: item.text, amount: item.amount, done: item.done, updatedAt: item.updatedAt
  }});
}

function syncMeta(list) {
  if (!list.sharedId || isCraftbook(list) || isGroupbook(list)) return;
  const uid = cloudUser?.uid || window.firebase?.auth().currentUser?.uid;
  if (uid && list.ownerUid && uid !== list.ownerUid) {
    alertToast('Nur die Person, die diese Liste erstellt hat, kann sie umbenennen');
    return;
  }
  queueChange({id: list.sharedId, op: 'meta', payload: {name: list.name, store: list.store}});
}

async function flushPending() {
  if (syncing || !cloudUser || !navigator.onLine || !state.pending.length) return;
  clearTimeout(retrySync);
  syncing = true;
  const uid = cloudUser.uid;
  try {
    for (const task of state.pending.slice()) {
      if (cloudUser?.uid !== uid || !navigator.onLine) break;
      if (!state.pending.includes(task)) continue;
      try {
        const list = sharedRef(task.id);
        if (task.op === 'meta') {
          await list.update(task.payload);
        } else {
          const ref = list.collection('items').doc(task.itemId);
          await (task.op === 'delete' ? ref.delete() : ref.set(task.payload));
        }
        state.pending = state.pending.filter(entry => entry !== task);
        save();
      } catch (error) {
        console.warn('Synchronisierung ausstehend', error.code || error.message);
        if (error.code === 'permission-denied' || error.code === 'not-found') continue;
        break;
      }
    }
  } finally {
    syncing = false;
    if (cloudUser && navigator.onLine && state.pending.length) {
      retrySync = setTimeout(flushPending, 5000);
    }
  }
}

function stopListen(id){if(id&&listeners.has(id)){listeners.get(id)();listeners.delete(id);}}
function watchList(list) {
  const id = list.sharedId;
  if (!cloud || !id || listeners.has(id)) return;
  const options = {includeMetadataChanges: true};
  const offMeta = sharedRef(id).onSnapshot(options, snapshot => {
    if (!snapshot.exists || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    const current = state.lists.find(entry => entry.sharedId === id);
    if (!current || state.pending.some(task => task.id === id && task.op === 'meta')) return;
    const {name, store} = snapshot.data();
    if (name && (current.name !== name || current.store !== store)) {
      current.name = name;
      current.store = store || 'Alle Geschäfte';
      persist();
    }
  }, error => console.warn('Liste abonnieren', error.message));
  const offItems = sharedRef(id).collection('items').onSnapshot(options, snapshot => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    const current = state.lists.find(entry => entry.sharedId === id);
    if (!current) return;
    if (isClassbook(current)) classbookReady.add(id);
    const pending = new Set(state.pending.filter(task => task.id === id).map(task => task.itemId));
    const remote = new Map(snapshot.docs.map(doc => [doc.id, doc.data()]));
    const readItem = (itemId, data) => ({
      id: itemId, listId: current.id, text: String(data.text || '').slice(0,140),
      amount: String(data.amount || ''), done: !!data.done, updatedAt: data.updatedAt || Date.now()
    });
    const next = [];
    for (const item of state.items) {
      if (item.listId !== current.id || pending.has(item.id)) {
        next.push(item);
      } else if (remote.has(item.id)) {
        next.push({...item, ...readItem(item.id, remote.get(item.id))});
      }
      if (item.listId === current.id) remote.delete(item.id);
    }
    for (const [itemId, data] of remote) {
      if (!pending.has(itemId)) next.push(readItem(itemId, data));
    }
    state.items = next;
    if (draggedItem) save(); else persist();
  }, error => console.warn('Einträge abonnieren', error.message));
  listeners.set(id, () => { offMeta(); offItems(); });
  flushPending();
}
async function startShare(){if(isCraftbook(active())||isGroupbook(active())){alertToast('Dieses Schulbuch bleibt auf diesem Gerät');return;}if(!needCloud())return;const l=active();if(l.sharedId&&l.ownerUid&&l.ownerUid!==cloudUser.uid){alertToast('Nur die erstellende Person kann neue Einladungen versenden');return;}if(l.sharedId)return createInvite(l);
 try{let sid=uid();let ref=sharedRef(sid),batch=cloud.batch();await ref.set({name:l.name,store:l.store,ownerUid:cloudUser.uid,createdAt:firebase.firestore.FieldValue.serverTimestamp()});const sharedItems=listItems(l.id).map(item=>{const meta=isClassbook(l)&&classbookMeta(item);return {item,id:meta?`cb-${sid}-${meta.week}-${meta.level}`:item.id};});for(const {item,id} of sharedItems)batch.set(ref.collection('items').doc(id),{text:item.text,amount:item.amount,done:item.done,updatedAt:item.updatedAt});await batch.commit();if(isClassbook(l))for(const {item,id} of sharedItems)item.id=id;l.sharedId=sid;l.ownerUid=cloudUser.uid;persist();watchList(l);await createInvite(l);}catch(e){console.error(e);alertToast('Teilen nicht möglich: '+e.message);}}
async function createInvite(l){if(!needCloud())return;try{let code=uid().replace(/-/g,'')+uid().replace(/-/g,'');let expires=firebase.firestore.Timestamp.fromDate(new Date(Date.now()+15*60*1000));await cloud.collection('invites').doc(code).set({listId:l.sharedId,ownerUid:cloudUser.uid,createdAt:firebase.firestore.FieldValue.serverTimestamp(),expiresAt:expires,usedBy:null});
 const qrValue='EINKAUF:'+code;openModal('Partner verbinden',`<div class="notice">Diese Einladung ist <strong>15 Minuten</strong> gültig und nur einmal nutzbar. Lass den QR-Code in der zweiten App scannen.</div><div class="qr-box" id="qrOutput"></div><p class="modal-label" style="text-align:center">Alternativ Code weitergeben</p><div class="codebox" id="pairCode">${esc(code)}</div><div class="modal-actions"><button class="primary wide" id="copyCode">Einladungscode kopieren</button><button class="secondary wide" id="shareCode">Per Messenger teilen</button></div>`);
 const q=new WohinQR(-1,0);q.addData(qrValue);q.make();const n=q.getModuleCount(),pad=4;let rects='';for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(q.isDark(y,x))rects+=`<rect x="${x+pad}" y="${y+pad}" width="1" height="1"/>`;$('#qrOutput').innerHTML=`<svg aria-label="QR-Einladung" role="img" viewBox="0 0 ${n+2*pad} ${n+2*pad}" width="235" height="235" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white"/><g fill="#172b21">${rects}</g></svg>`;$('#copyCode').onclick=async()=>{if(window.AndroidEinkauf?.copyText)window.AndroidEinkauf.copyText(code);else await navigator.clipboard.writeText(code);alertToast('Code kopiert');};$('#shareCode').onclick=async()=>{try{if(navigator.share)await navigator.share({text:'Einkauf-Einladungscode: '+code});else {if(window.AndroidEinkauf?.copyText)window.AndroidEinkauf.copyText(code);else await navigator.clipboard.writeText(code);alertToast('Code kopiert');}}catch(e){}};}
 catch(e){console.error(e);alertToast('Einladung fehlgeschlagen: '+e.message);}}
async function joinCode(raw){if(!needCloud())return;let code=String(raw||'').trim().replace(/^EINKAUF:/i,'').replace(/\s+/g,'');if(!/^[0-9a-f]{64}$/i.test(code)){alertToast('Ungültiger Einladungscode');return;}
 try{const ref=cloud.collection('invites').doc(code);const invite=await ref.get();if(!invite.exists)throw Error('Einladung existiert nicht');const d=invite.data();if(d.usedBy)throw Error('Code wurde bereits verwendet');if(d.expiresAt.toMillis()<Date.now())throw Error('Einladung abgelaufen');
 await cloud.runTransaction(async tx=>{const snap=await tx.get(ref);if(!snap.exists||snap.data().usedBy||snap.data().expiresAt.toMillis()<Date.now())throw Error('Einladung abgelaufen oder verbraucht');tx.update(ref,{usedBy:cloudUser.uid});tx.set(sharedRef(d.listId).collection('members').doc(cloudUser.uid),{userId:cloudUser.uid,inviteId:code,joinedAt:firebase.firestore.FieldValue.serverTimestamp()});});
 const shared=await sharedRef(d.listId).get();if(!shared.exists)throw Error('Liste nicht gefunden');let l=state.lists.find(x=>x.sharedId===d.listId);if(!l){l={id:uid(),name:shared.data().name||'Gemeinsame Liste',store:shared.data().store||'Alle Geschäfte',sharedId:d.listId,ownerUid:shared.data().ownerUid};state.lists.push(l);}state.activeId=l.id;state.area=listArea(l);openedLists.clear();openedLists.add(l.id);persist();watchList(l);closeModal();alertToast('Gemeinsame Liste verbunden!');
 }catch(e){console.error(e);alertToast('Verbinden fehlgeschlagen: '+e.message);}}
function pairModal(){if(!active()){alertToast('Bitte zuerst eine Liste anlegen');return;}if(!needCloud())return;const l=active();openModal('Gemeinsam einkaufen',`<p class="info">Teilt eure Listen über einen QR-Code. Jedes Geschäft kann separat geteilt werden. Änderungen erscheinen auf beiden Geräten.</p><div class="modal-actions"><button id="createPair" class="primary wide">${l.sharedId?'Neuen Einladungscode anzeigen':'Diese Liste teilen'}</button><button id="cameraPair" class="secondary wide">QR-Code scannen</button></div><label class="field">Oder Einladungscode eingeben<input id="joinCode" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="EINLADUNGSCODE"></label><button id="joinBtn" class="secondary wide" style="margin-top:9px">Mit Liste verbinden</button><p class="info">Du kannst mehrere Listen teilen. QR-Einladungen werden nach 15 Minuten ungültig.</p>`);$('#createPair').onclick=()=>startShare();$('#joinBtn').onclick=()=>joinCode($('#joinCode').value);$('#cameraPair').onclick=()=>startQRScan();}
function stopScan(){qrLoop++;if(scanStream){scanStream.getTracks().forEach(t=>t.stop());scanStream=null;}}
async function startQRScan(){if(!needCloud())return;if(window.AndroidEinkauf?.scanQRCode){window.AndroidEinkauf.scanQRCode();return;}
 if(!('BarcodeDetector' in window)){alertToast('QR-Kamera hier nicht verfügbar – Code eingeben');return;}
 try{const detector=new BarcodeDetector({formats:['qr_code']});scanStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});openModal('QR-Code scannen',`<p class="info">Halte die Kamera auf den QR-Code des anderen Handys.</p><video id="qrVideo" class="camera-preview" autoplay playsinline muted></video><button class="secondary wide" id="stopQR">Abbrechen</button>`);$('#qrVideo').srcObject=scanStream;$('#stopQR').onclick=()=>{closeModal();pairModal();};let token=++qrLoop;const loop=async()=>{if(token!==qrLoop)return;try{const found=await detector.detect($('#qrVideo'));if(found.length){const c=found[0].rawValue;stopScan();await joinCode(c);return;}}catch(e){}if(token===qrLoop)setTimeout(loop,320);};loop();}
 catch(e){stopScan();alertToast('Kamera nicht verfügbar: '+e.message);}}
window.onAndroidQRCode=code=>joinCode(code);
// UI listeners
const listCards = $('#listCards');
let tileEditing = false;
let tileDrag = null;
let suppressTileClickUntil = 0;
let itemPress = null;
let heldItemButton = null;

function cancelItemPress() {
  clearTimeout(itemPress?.timer);
  itemPress = null;
}

let draggedItem = null;
let dragFrame;

function moveRow(listId, sourceId, targetId, after) {
  const source = state.items.find(item => item.listId === listId && item.id === sourceId);
  const target = state.items.find(item => item.listId === listId && item.id === targetId);
  if (!source || !target || source === target || source.done !== target.done) return;
  const list = state.lists.find(entry => entry.id === listId);
  if (!list || (isShopping(list) && !source.done &&
      itemDepartment(source) !== itemDepartment(target))) return;
  state.items.splice(state.items.indexOf(source), 1);
  state.items.splice(state.items.indexOf(target) + Number(after), 0, source);
  save();
}

function updateDragTarget() {
  const drag = draggedItem;
  drag.target?.classList.remove('drop-before', 'drop-after');
  drag.target = null;
  if (drag.x < 0 || drag.x > innerWidth) return;
  const groupRect = drag.row.parentElement.getBoundingClientRect();
  if (drag.x < groupRect.left || drag.x > groupRect.right) return;
  if (drag.y < groupRect.top - 12 || drag.y > groupRect.bottom + 12) return;
  const rows = [...drag.row.parentElement.children].filter(row =>
    row !== drag.row && row.matches('.item'));
  const target = rows.find(row => drag.y < row.getBoundingClientRect().bottom) || rows.at(-1);
  if (!target) return;
  const bounds = target.getBoundingClientRect();
  drag.after = drag.y >= bounds.top + bounds.height / 2;
  drag.target = target;
  target.classList.add(drag.after ? 'drop-after' : 'drop-before');
}

function dragTick() {
  const y = draggedItem.y;
  const edge = Math.min(78, innerHeight / 5);
  if (y < edge) window.scrollBy(0, -9);
  else if (y > innerHeight - edge) window.scrollBy(0, 9);
  updateDragTarget();
  dragFrame = requestAnimationFrame(dragTick);
}

function startItemDrag(grip, event) {
  const row = grip.closest('.item');
  draggedItem = {row, x: event.clientX, y: event.clientY, pointerId: event.pointerId};
  row.classList.add('item-dragging');
  grip.setPointerCapture(event.pointerId);
  dragFrame = requestAnimationFrame(dragTick);
}

function finishItemDrag(event) {
  if (draggedItem?.pointerId !== event.pointerId) return;
  cancelAnimationFrame(dragFrame);
  const {row, target, after} = draggedItem;
  draggedItem = null;
  if (event.type === 'pointerup' && target) {
    moveRow(row.closest('.list-card').dataset.list, row.dataset.id, target.dataset.id, after);
  }
  render();
}

listCards.addEventListener('keydown', event => {
  if (!event.target.matches('.item-grip') || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  const row = event.target.closest('.item');
  const after = event.key === 'ArrowDown';
  const target = after ? row.nextElementSibling : row.previousElementSibling;
  if (!target?.matches('.item')) return;
  const id = row.dataset.id;
  const listId = row.closest('.list-card').dataset.list;
  moveRow(listId, id, target.dataset.id, after);
  render();
  const card = [...listCards.querySelectorAll('.list-card')].find(entry => entry.dataset.list === listId);
  [...card.querySelectorAll('.item')].find(entry => entry.dataset.id === id)?.querySelector('.item-grip')?.focus();
});

listCards.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  heldItemButton = null;
  cancelItemPress();
  if (event.target.closest('.list-trash')) return;
  const summary = event.target.closest('.list-card > summary');
  if (tileEditing && summary) {
    event.preventDefault();
    startTileDrag(summary.closest('.list-card'), event);
    return;
  }
  const grip = event.target.closest('.item-grip');
  const button = summary || grip || event.target.closest('[data-kind=shopping] .item-main');
  if (!button) return;
  const {pointerId, clientX, clientY} = event;
  const timer = setTimeout(() => {
    cancelItemPress();
    if (!button.isConnected || !$('#overlay').hidden) return;
    heldItemButton = button;
    if (summary) {
      enterTileEditMode();
    } else if (grip) {
      startItemDrag(grip, event);
    } else {
      categoryModal(button.dataset.id);
    }
  }, 500);
  itemPress = {pointerId, clientX, clientY, timer};
});

window.addEventListener('pointermove', event => {
  if (draggedItem?.pointerId === event.pointerId) {
    draggedItem.x = event.clientX;
    draggedItem.y = event.clientY;
    updateDragTarget();
  }
  if (itemPress?.pointerId === event.pointerId &&
      Math.hypot(event.clientX - itemPress.clientX, event.clientY - itemPress.clientY) > 10) {
    cancelItemPress();
  }
}, {passive: true});
for (const type of ['pointerup', 'pointercancel']) {
  window.addEventListener(type, event => {
    if (itemPress?.pointerId === event.pointerId) cancelItemPress();
    finishItemDrag(event);
  });
}
window.addEventListener('blur', cancelItemPress);
listCards.addEventListener('contextmenu', event => {
  if (event.target.closest('.item-main, .item-grip, .list-card > summary') && (itemPress || heldItemButton)) event.preventDefault();
});
listCards.addEventListener('click', event => {
  if (heldItemButton && event.detail && heldItemButton.contains(event.target)) {
    heldItemButton = null;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}, true);

let listSwipe = null;
listCards.addEventListener('pointerdown', event => {
  if (event.pointerType === 'touch' || !event.isPrimary || event.button !== 0 || tileEditing || draggedItem) return;
  const summary = event.target.closest('.list-card[open] > summary');
  if (!summary || event.target.closest('button')) return;
  listSwipe = {id:event.pointerId, x:event.clientX, y:event.clientY, summary,
    card:summary.closest('.list-card'), moved:false};
  summary.setPointerCapture(event.pointerId);
});
window.addEventListener('pointermove', event => {
  const swipe = listSwipe;
  if (!swipe || swipe.id !== event.pointerId) return;
  const dx = event.clientX - swipe.x, dy = event.clientY - swipe.y;
  if (Math.hypot(dx,dy) > 10) { swipe.moved = true; cancelItemPress(); }
  if (swipe.moved) event.preventDefault();
}, {passive:false});
function finishListSwipe(event) {
  const swipe = listSwipe;
  if (!swipe || swipe.id !== event.pointerId) return;
  listSwipe = null;
  if (swipe.summary.hasPointerCapture(event.pointerId))
    swipe.summary.releasePointerCapture(event.pointerId);
  if (!swipe.moved) return;
  suppressTileClickUntil = Date.now() + 400;
  const dx = Math.abs(event.clientX - swipe.x), dy = event.clientY - swipe.y;
  if (event.type !== 'pointerup' || tileEditing || dy < 64 || dy < dx * 1.5) return;
  swipe.card.open = false;
  openedLists.delete(swipe.card.dataset.list);
  fitListOverview();
  window.scrollTo(0,0);
}
for (const type of ['pointerup','pointercancel']) window.addEventListener(type, finishListSwipe);
window.addEventListener('blur', () => { listSwipe = null; });


let listTouchSwipe = null;
listCards.addEventListener('touchstart', event => {
  listTouchSwipe = null;
  if (event.touches.length !== 1 || tileEditing || workClassEditing || draggedItem ||
      !$('#overlay').hidden || event.target.closest('input,textarea,select,.item-grip')) return;
  const card = event.target.closest('.list-card[open]');
  if (!card) return;
  const onHeading = !!event.target.closest('.list-card[open] > summary');
  // Decide at gesture start: scrolling back to the top must never fold the list.
  if (!onHeading && (document.scrollingElement?.scrollTop || window.scrollY || 0) > 2) return;
  const touch = event.touches[0];
  listTouchSwipe = {id:touch.identifier, x:touch.clientX, y:touch.clientY, card, down:false};
}, {passive:true});
listCards.addEventListener('touchmove', event => {
  const swipe = listTouchSwipe;
  if (!swipe) return;
  if (event.touches.length !== 1 || tileEditing || workClassEditing || draggedItem || !$('#overlay').hidden) {
    listTouchSwipe = null; return;
  }
  const touch = [...event.touches].find(t => t.identifier === swipe.id);
  if (!touch) return;
  const dx = Math.abs(touch.clientX - swipe.x), dy = touch.clientY - swipe.y;
  if (!swipe.down && (dy < -10 || (dx > 10 && dx > Math.abs(dy)))) {
    listTouchSwipe = null; return;
  }
  if (dy > 10 && dy > dx * 1.5) swipe.down = true;
  if (swipe.down) {
    cancelItemPress();
    if (event.cancelable) event.preventDefault();
  }
}, {passive:false});
listCards.addEventListener('touchend', event => {
  const swipe = listTouchSwipe;
  if (!swipe) return;
  const touch = [...event.changedTouches].find(t => t.identifier === swipe.id);
  if (!touch) return;
  listTouchSwipe = null;
  if (!swipe.down || tileEditing || workClassEditing || draggedItem || !$('#overlay').hidden) return;
  suppressTileClickUntil = Date.now() + 500;
  const dx = Math.abs(touch.clientX - swipe.x), dy = touch.clientY - swipe.y;
  if (dy < 64 || dy < dx * 1.5 || !swipe.card.isConnected) return;
  swipe.card.open = false;
  openedLists.delete(swipe.card.dataset.list);
  fitListOverview();
  window.scrollTo(0,0);
}, {passive:true});
listCards.addEventListener('touchcancel', () => { listTouchSwipe = null; });
window.addEventListener('blur', () => { listTouchSwipe = null; });


// Sorting class boxes is independent from sorting whole lists and individual entries.
function cancelWorkClassPress(){clearTimeout(workClassPress?.timer);workClassPress=null;}
function startWorkClassEdit(listId){
  const list=state.lists.find(entry=>entry.id===listId);if(!isCraftbook(list))return;
  list.workGroups=workGroupsFor(list).map((group,index)=>({...group,color:workClassColor(group,index)}));save();
  cancelWorkClassPress();cancelItemPress();listTouchSwipe=null;listSwipe=null;
  workClassEditing=listId;suppressTileClickUntil=Date.now()+650;
  for(const key of workClassOpen.keys())if(key.startsWith(listId+'|'))workClassOpen.delete(key);
  render();navigator.vibrate?.(25);
}
function finishWorkClassEdit(){
  if(workClassDrag)finishWorkClassDrag({pointerId:workClassDrag.pointerId,type:'pointercancel'});
  cancelWorkClassPress();workClassEditing=null;render();
}
function reorderWorkClasses(listId,sourceId,targetId){
  const list=state.lists.find(entry=>entry.id===listId);
  if(!isCraftbook(list))return false;
  const groups=workGroupsFor(list),from=groups.findIndex(group=>group.id===sourceId),to=groups.findIndex(group=>group.id===targetId);
  if(from<0||to<0||from===to)return false;
  const [group]=groups.splice(from,1);groups.splice(to,0,group);list.workGroups=groups;save();return true;
}
function updateWorkClassTarget(){
  const drag=workClassDrag;if(!drag)return;
  drag.target?.classList.remove('work-class-drop');
  const target=document.elementFromPoint(drag.x,drag.y)?.closest('.work-class');
  drag.target=target && target!==drag.card && target.parentElement===drag.card.parentElement?target:null;
  drag.target?.classList.add('work-class-drop');
}
function workClassDragTick(){
  if(!workClassDrag)return;
  if(workClassDrag.y<100)window.scrollBy(0,-8);
  else if(workClassDrag.y>innerHeight-65)window.scrollBy(0,8);
  updateWorkClassTarget();workClassDragFrame=requestAnimationFrame(workClassDragTick);
}
function beginWorkClassDrag(card,event){
  const rect=card.getBoundingClientRect(),ghost=card.cloneNode(true);
  ghost.className='work-class work-class-ghost';ghost.setAttribute('aria-hidden','true');
  ghost.style.cssText=`position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
  document.body.append(ghost);card.classList.add('work-class-source');
  workClassDrag={card,ghost,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY,target:null};
  listCards.setPointerCapture(event.pointerId);workClassDragFrame=requestAnimationFrame(workClassDragTick);
}
listCards.addEventListener('touchmove',event=>{
  if(workClassDrag && event.cancelable)event.preventDefault();
},{passive:false});
function finishWorkClassDrag(event){
  const drag=workClassDrag;if(!drag || drag.pointerId!==event.pointerId)return;
  cancelAnimationFrame(workClassDragFrame);
  if(event.type==='pointerup' && drag.target)reorderWorkClasses(workClassEditing,drag.card.dataset.groupId,drag.target.dataset.groupId);
  workClassDrag=null;drag.ghost.remove();
  if(listCards.hasPointerCapture(event.pointerId))listCards.releasePointerCapture(event.pointerId);
  suppressTileClickUntil=Date.now()+400;render();
}
listCards.addEventListener('pointerdown',event=>{
  if(!event.isPrimary||event.button!==0||event.target.closest('button'))return;
  const summary=event.target.closest('.work-class > summary');if(!summary)return;
  const card=summary.closest('.work-class'),listId=card.closest('.list-card').dataset.list;
  cancelWorkClassPress();
  if(workClassEditing===listId){event.preventDefault();beginWorkClassDrag(card,event);return;}
  const timer=setTimeout(()=>{
    if(!summary.isConnected || !$('#overlay').hidden)return;
    const groupId=card.dataset.groupId;startWorkClassEdit(listId);
    const fresh=[...listCards.querySelectorAll('.work-class')].find(entry=>entry.dataset.groupId===groupId);
    if(fresh)beginWorkClassDrag(fresh,event);
  },500);
  workClassPress={pointerId:event.pointerId,x:event.clientX,y:event.clientY,timer};
});
window.addEventListener('pointermove',event=>{
  if(workClassPress?.pointerId===event.pointerId && Math.hypot(event.clientX-workClassPress.x,event.clientY-workClassPress.y)>10)cancelWorkClassPress();
  const drag=workClassDrag;if(!drag||drag.pointerId!==event.pointerId)return;
  event.preventDefault();drag.x=event.clientX;drag.y=event.clientY;
  drag.ghost.style.transform=`translate(${drag.x-drag.startX}px,${drag.y-drag.startY}px) scale(1.04)`;updateWorkClassTarget();
},{passive:false});
for(const type of ['pointerup','pointercancel'])window.addEventListener(type,event=>{
  if(workClassPress?.pointerId===event.pointerId)cancelWorkClassPress();finishWorkClassDrag(event);
});
window.addEventListener('blur',()=>{cancelWorkClassPress();if(workClassDrag)finishWorkClassDrag({pointerId:workClassDrag.pointerId,type:'pointercancel'});});
listCards.addEventListener('contextmenu',event=>{if(event.target.closest('.work-class > summary') && (workClassPress||workClassEditing))event.preventDefault();});
listCards.addEventListener('click',event=>{
  if(!workClassEditing)return;
  const card=event.target.closest('.work-class');if(!card)return;
  event.preventDefault();event.stopImmediatePropagation();
  if(Date.now()<suppressTileClickUntil)return;
  const button=event.target.closest('[data-workbook-action="delete-class"]');
  if(button){const list=state.lists.find(entry=>entry.id===workClassEditing);if(list)deleteWorkClass(list,button.dataset.group);}
},true);
listCards.addEventListener('keydown',event=>{
  if(!workClassEditing || !event.target.matches('.work-class > summary'))return;
  const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-1,ArrowDown:1}[event.key];if(!offset)return;
  event.preventDefault();const list=state.lists.find(entry=>entry.id===workClassEditing),groups=workGroupsFor(list);
  const id=event.target.closest('.work-class').dataset.groupId,index=groups.findIndex(group=>group.id===id),target=groups[index+offset];
  if(target && reorderWorkClasses(list.id,id,target.id)){render();[...listCards.querySelectorAll('.work-class')].find(card=>card.dataset.groupId===id)?.querySelector('summary').focus();}
});
document.addEventListener('keydown',event=>{if(event.key==='Escape' && workClassEditing && $('#overlay').hidden)finishWorkClassEdit();});

// Tile editing stays separate from dragging individual entries.
const finishTilesButton = document.createElement('button');
finishTilesButton.type = 'button';
finishTilesButton.className = 'new-list-button finish-tiles';
finishTilesButton.textContent = 'Fertig';
finishTilesButton.hidden = true;
$('#newListBtn').after(finishTilesButton);
finishTilesButton.onclick = exitTileEditMode;

function applyTileEditMode() {
  document.body.classList.toggle('tile-editing', tileEditing);
  finishTilesButton.hidden = !tileEditing;
  $('#newListBtn').hidden = tileEditing;
  listCards.querySelectorAll('.list-trash').forEach(button => button.hidden = !tileEditing);
}
function enterTileEditMode() {
  if(workClassEditing)finishWorkClassEdit();
  state.lists.forEach((list,index) => { if (!LIST_COLORS.has(list.color)) list.color = listColor(list,index); });
  save();
  tileEditing = true;
  suppressTileClickUntil = Date.now() + 700;
  openedLists.clear();
  render();
  fitListOverview();
  navigator.vibrate?.(25);
}
function exitTileEditMode() {
  if (tileDrag) finishTileDrag({pointerId: tileDrag.pointerId, type: 'pointercancel'});
  tileEditing = false;
  cancelItemPress();
  applyTileEditMode();
}
function startTileDrag(card, event) {
  const rect = card.getBoundingClientRect();
  const ghost = card.cloneNode(true);
  ghost.className = 'list-card tile-drag-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;--tile:${getComputedStyle(card).getPropertyValue('--tile')}`;
  ghost.querySelectorAll('button').forEach(button => button.remove());
  document.body.append(ghost);
  tileDrag = {card, ghost, pointerId:event.pointerId, x:event.clientX, y:event.clientY, target:null};
  card.classList.add('tile-drag-source');
  listCards.setPointerCapture(event.pointerId);
}
function finishTileDrag(event) {
  if (tileDrag?.pointerId !== event.pointerId) return;
  const {card, ghost, target} = tileDrag;
  tileDrag = null;
  ghost.remove();
  if (listCards.hasPointerCapture(event.pointerId)) listCards.releasePointerCapture(event.pointerId);
  if (event.type === 'pointerup' && target) {
    const from = state.lists.findIndex(list => list.id === card.dataset.list);
    const to = state.lists.findIndex(list => list.id === target.dataset.list);
    if (from >= 0 && to >= 0 && from !== to) {
      const [list] = state.lists.splice(from, 1);
      state.lists.splice(to, 0, list);
      save();
    }
  }
  suppressTileClickUntil = Date.now() + 400;
  render();
  fitListOverview();
}
window.addEventListener('pointermove', event => {
  if (tileDrag?.pointerId !== event.pointerId) return;
  event.preventDefault();
  const drag = tileDrag;
  drag.ghost.style.transform = `translate(${event.clientX-drag.x}px,${event.clientY-drag.y}px) scale(1.04)`;
  drag.target?.classList.remove('tile-drop-target');
  const target = document.elementFromPoint(event.clientX,event.clientY)?.closest('#listCards > .list-card');
  drag.target = target && target !== drag.card ? target : null;
  drag.target?.classList.add('tile-drop-target');
}, {passive:false});
for (const type of ['pointerup','pointercancel']) window.addEventListener(type, finishTileDrag);
window.addEventListener('blur', () => {
  if (tileDrag) finishTileDrag({pointerId:tileDrag.pointerId,type:'pointercancel'});
});
listCards.addEventListener('click', event => {
  if (Date.now() < suppressTileClickUntil) {
    event.preventDefault();event.stopImmediatePropagation();return;
  }
  if (!tileEditing) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const card = event.target.closest('.list-card');
  if (card && event.target.closest('.list-trash')) {
    const list = state.lists.find(list => list.id === card.dataset.list);
    if (list) removeList(list);
  }
}, true);
listCards.addEventListener('keydown', event => {
  if (!tileEditing || !event.target.matches('.list-card > summary')) return;
  const offsets = {ArrowLeft:-1,ArrowUp:-1,ArrowRight:1,ArrowDown:1};
  if (!(event.key in offsets)) return;
  event.preventDefault();
  const id = event.target.closest('.list-card').dataset.list;
  const from = state.lists.findIndex(list => list.id === id);
  const visible=areaLists();
  const target=visible[visible.findIndex(list=>list.id===id)+offsets[event.key]];
  if(!target)return;
  const to=state.lists.indexOf(target);
  const [list] = state.lists.splice(from,1);
  state.lists.splice(to,0,list);save();render();fitListOverview();
  [...listCards.children].find(card => card.dataset.list === id)?.querySelector('summary').focus();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && tileEditing && $('#overlay').hidden) exitTileEditMode();
});
$('#closeModal').onclick=closeModal;$('#overlay').addEventListener('click',e=>{if(e.target===$('#overlay'))closeModal();});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#overlay').hidden)closeModal();});
$('#listCards').addEventListener('click',e=>{const card=e.target.closest('.list-card');if(!card)return;state.activeId=card.dataset.list;const workAction=e.target.closest('[data-workbook-action]');if(workAction){e.preventDefault();const w=workAction.dataset;if(w.workbookAction==='grades')return workGradesModal(active(),w.group);if(w.workbookAction==='participation')return participationModal(active(),w.group);if(w.workbookAction==='groupbook-settings')return groupbookMenu(active());if(w.workbookAction==='groupbook-edit')return groupbookWeekModal(active(),w.week);if(w.workbookAction==='groupbook-add')return groupbookAddWeekModal(active());if(w.workbookAction==='groupbook-pdf')return groupbookExportModal(active());if(w.workbookAction==='classes-done')return finishWorkClassEdit();if(w.workbookAction==='new-project')return workProjectCreateModal(active(),w.group);if(w.workbookAction==='project')return workProjectModal(active(),w.group,w.project);if(workAction.dataset.workbookAction==='groups')return workGroupsModal(active());if(workAction.dataset.workbookAction==='group')return workGroupModal(active(),workAction.dataset.group);}
const cb=e.target.closest('[data-classbook-entry]');if(cb)return classbookEntryModal(cb.dataset.classbookEntry);const item=e.target.closest('[data-act]');if(item){if(item.dataset.act==='toggle')toggleItem(item.dataset.id);if(item.dataset.act==='edit')itemModal(item.dataset.id);return;}const action=e.target.closest('[data-card-action]')?.dataset.cardAction;if(['new-week','reroll-day','save-week','copy-week','share-week','ingredients-week'].includes(action))return weekAction(active(),action,e.target.closest('[data-card-action]'));if(action==='clear-done')return clearDone(active());if(action==='menu')listModal();if(action==='scan')scanModal();if(action==='dictate')dictationModal(card.dataset.list);if(action==='share')pairModal();if(action==='recipe')recipeImportModal();if(action==='copy-gurkerl')copyCurrent();if(action==='export')exportModal();});
$('#listCards').addEventListener('submit',e=>{if(!e.target.matches('.card-add'))return;e.preventDefault();const id=e.target.closest('.list-card').dataset.list;state.activeId=id;const input=e.target.elements.article;const v=input.value;if(!v.trim())return;input.value='';addItem(v);const fresh=[...$('#listCards').querySelectorAll('.list-card')].find(c=>c.dataset.list===id);fresh.querySelector('input').focus();});
document.querySelectorAll('[data-list-area]').forEach(button=>{button.onclick=()=>switchArea(button.dataset.listArea);button.onkeydown=event=>{if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();const area=currentArea()==='school'?'private':'school';switchArea(area);document.querySelector(`[data-list-area="${area}"]`).focus();}};});
$('#newListBtn').onclick=newListModal;$('#settingsBtn').onclick=settingsModal;
$('#scanFile').onchange=e=>{handleImage(e.target.files?.[0]);e.target.value='';};$('#backupFile').onchange=e=>{restore(e.target.files?.[0]);e.target.value='';};
if(window.AndroidEinkauf && 'serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(rs=>rs.forEach(r=>r.unregister())).catch(()=>{});}else if('serviceWorker' in navigator && location.protocol.startsWith('http')){navigator.serviceWorker.register('./sw.js').catch(console.warn);}
window.addEventListener('online',()=>{if(firebaseReady){flushPending();render();}else if(cloud&&window.firebase&&firebase.auth().currentUser)applyUser(firebase.auth().currentUser);else if(!firebaseBusy&&window.WOHIN_FIREBASE_CONFIG)initFirebase();});window.addEventListener('offline',render);
window.einkaufAndroidBack=()=>{const deletion=$('.delete-dialog[open]');if(deletion){deletion.close('cancel');return true;}if(workClassEditing){finishWorkClassEdit();return true;}if(tileEditing){exitTileEditMode();return true;}if(!$('#overlay').hidden){closeModal();return true;}return false;};
window.addEventListener('resize', fitListOverview);
render();initFirebase();
})();


