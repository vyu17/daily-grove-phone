'use strict';
const byId = id => document.getElementById(id);
const listPrefix = 'daily-grove/phone/v1/list/';
const markPrefix = 'daily-grove/phone/v1/done/';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let activeId = '';
let current;
const message = text => { byId('message').textContent = text; };

function validList(list) {
  return list?.v === 1 && uuid.test(list.id) && /^\d{4}-\d{2}-\d{2}$/.test(list.day) &&
    !Number.isNaN(Date.parse(list.day + 'T12:00:00')) && Array.isArray(list.rows) && list.rows.length >= 1 && list.rows.length <= 32 &&
    list.rows.every(row => Array.isArray(row) && row.length === 3 &&
      row.every(value => typeof value === 'string') && row[0].length > 0 &&
      (row[1] === '' || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row[1])) && (row[2] === '' || uuid.test(row[2])));
}

function readScan() {
  const fragment = location.hash;
  if (!fragment) return;
  if (!/^#list=[A-Za-z0-9_-]{1,1500}$/.test(fragment)) throw new Error('This QR code is unreadable. Scan a fresh code from Daily Grove.');
  let list;
  try {
    const binary = atob(fragment.slice(6).replaceAll('-','+').replaceAll('_','/'));
    list = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(binary,c => c.charCodeAt(0))));
  } catch { /* Reject incomplete codes below. */ }
  if (!validList(list)) throw new Error('This checklist is unreadable. Scan a fresh code from Daily Grove.');
  localStorage.setItem(listPrefix + list.id,JSON.stringify(list));
  activeId = list.id;
  history.replaceState(null,'',location.pathname);
  message('Checklist saved on this phone.');
}

function savedLists() {
  return Object.keys(localStorage).filter(key => key.startsWith(listPrefix))
    .map(key => JSON.parse(localStorage.getItem(key))).filter(validList)
    .sort((a,b) => b.day.localeCompare(a.day));
}

function completions() {
  return current.rows.map(row => row[2]).filter(key => key && localStorage.getItem(markPrefix + key) === '1');
}

const shareFiles = typeof navigator.share === 'function' &&
  navigator.canShare?.({files:[new File(['{}'],'checkoffs.json',{type:'application/json'})]});

function updateExport() {
  const empty = !completions().length;
  byId('save').disabled = byId('share').disabled = empty;
  byId('share').hidden = !shareFiles;
}

function render() {
  const lists = savedLists();
  current = lists.find(list => list.id === activeId) ?? lists[0];
  byId('checklist').hidden = !current;
  byId('empty').hidden = Boolean(current);
  if (!current) return;
  activeId = current.id;
  byId('switcher').hidden = lists.length < 2;
  byId('lists').replaceChildren(...lists.map(list => new Option(list.day + ' · ' + list.rows[0][0],list.id,false,list.id === activeId)));
  byId('day').textContent = new Date(current.day + 'T12:00:00').toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
  const rows = current.rows.map(([name,time,key]) => {
    const li = document.createElement('li');
    const line = document.createElement(key ? 'label' : 'div');
    const copy = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = name;
    const detail = document.createElement('small');
    detail.textContent = (time || 'Any time') + (key ? '' : ' · View only');
    if (key) {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = localStorage.getItem(markPrefix + key) === '1';
      input.addEventListener('change',() => {
        try {
          if (input.checked) localStorage.setItem(markPrefix + key,'1');
          else localStorage.removeItem(markPrefix + key);
          message(input.checked ? 'Checkoff saved on this phone.' : 'Checkoff cleared on this phone.');
          updateExport();
        } catch {
          input.checked = !input.checked;
          message('Could not save this change. Check browser storage and try again.');
        }
      });
      line.append(input);
    }
    copy.append(title,detail);
    line.append(copy);
    li.append(line);
    return li;
  });
  byId('rows').replaceChildren(...rows);
  updateExport();
}

function openChecklist() {
  try { readScan(); } catch (error) { message(error.message || 'Could not save this checklist on the phone.'); }
  try { render(); } catch { message('Phone storage is unavailable. Allow browser storage and scan the checklist again.'); }
}

async function exportFile(share) {
  try {
    const checked = completions();
    if (!checked.length) return;
    const payload = {format:'daily-grove-phone-checkoffs', version:1, day:current.day, checked};
    const name = 'daily-grove-' + current.day + '-' + activeId.slice(0,8) + '.checkoffs.json';
    const file = new File([JSON.stringify(payload)],name,{type:'application/json'});
    if (share) {
      await navigator.share({files:[file]});
    } else if (window.showSaveFilePicker) {
      const handle = await window.showSaveFilePicker({id:'daily-grove-checkoffs',suggestedName:name,
        types:[{description:'Checkoff file',accept:{'application/json':['.json']}}]});
      const stream = await handle.createWritable();
      try { await stream.write(file); await stream.close(); }
      catch (error) { await stream.abort().catch(() => {}); throw error; }
    } else {
      const link = document.createElement('a');
      const url = URL.createObjectURL(file);
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url),60000);
    }
    message('Your checkoffs are still saved here. Import the file on your computer.');
  } catch (error) {
    if (error.name !== 'AbortError') message('Could not export the file. Try another save or share destination.');
  }
}

byId('save').addEventListener('click',() => exportFile(false));
byId('share').addEventListener('click',() => exportFile(true));
byId('lists').addEventListener('change',event => { activeId = event.target.value; message(''); render(); });
byId('remove').addEventListener('click',() => {
  if (!confirm('Remove this checklist from this phone? Export any checkoffs you still need first.')) return;
  localStorage.removeItem(listPrefix + activeId);
  const retained = new Set(savedLists().flatMap(list => list.rows.map(row => row[2])));
  for (const [,,key] of current.rows) if (key && !retained.has(key)) localStorage.removeItem(markPrefix + key);
  message('Checklist removed from this phone.');
  render();
});
window.addEventListener('storage',render);
window.addEventListener('hashchange',openChecklist);
openChecklist();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready)
    .then(() => { byId('offline').textContent = 'Ready to reopen offline in this browser.'; })
    .catch(() => { byId('offline').textContent = 'Offline setup is unavailable. Keep this page open until you export.'; });
} else byId('offline').textContent = 'Keep this page open until you export.';
