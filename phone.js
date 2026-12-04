'use strict';
const byId = id => document.getElementById(id);
const listPrefix = 'daily-grove/phone/v1/list/';
const markPrefix = 'daily-grove/phone/v1/done/';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let activeDay = '';
let downloadUrl;
let exportAttempt = 0;
let current;
const message = text => { byId('message').textContent = text; };

function validList(list) {
  return (list?.v === 1 || list?.v === 2) && uuid.test(list.id) && /^\d{4}-\d{2}-\d{2}$/.test(list.day) &&
    !Number.isNaN(Date.parse(list.day + 'T12:00:00')) && Array.isArray(list.rows) && list.rows.length >= 1 && list.rows.length <= 32 &&
    list.rows.every(row => Array.isArray(row) && row.length === (list.v === 1 ? 3 : 4) &&
      (list.v === 1 || ['Training','Conditioning','Food','Lifestyle','Work'].includes(row[3])) &&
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
  if (list?.v === 1 && Array.isArray(list.categories) && validList(list)) {
    list = {...list, v:2, rows:list.rows.map((row,index) => [...row,list.categories[index]])};
  }
  if (!validList(list)) throw new Error('This checklist is unreadable. Scan a fresh code from Daily Grove.');
  storeList(list,savedLists());
  activeDay = list.day;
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

// Keep the original records and checkoff keys. A regenerated QR has a new list ID.
function storeList(list, existing) {
  const duplicate = existing.find(old => old.day === list.day && old.id !== list.id &&
    JSON.stringify(old.rows) === JSON.stringify(list.rows) &&
    JSON.stringify(old.viewOnlyKeys) === JSON.stringify(list.viewOnlyKeys));
  if (!duplicate) {
    localStorage.setItem(listPrefix + list.id,JSON.stringify(list));
    existing.push(list);
  }
}

function rowsForDay(lists) {
  const rows = new Map();
  const retired = new Set();
  for (const list of lists) {
    list.rows.forEach((row,index) => {
      const oldKey = list.viewOnlyKeys?.[index];
      if (!row[2] && uuid.test(oldKey)) retired.add(oldKey);
    });
  }
  for (const list of lists) {
    const counts = new Map();
    for (const row of list.rows) {
      const key = row[2];
      if (retired.has(key)) continue;
      if (key) {
        rows.set(key,row);
      } else {
        // Preserve repeated view-only blocks within a single schedule.
        const label = JSON.stringify(row);
        const index = counts.get(label) || 0;
        counts.set(label,index + 1);
        rows.set(label + '/' + index,row);
      }
    }
  }
  return [...rows.values()].sort((a,b) => (a[1] || '24:00').localeCompare(b[1] || '24:00'));
}

const exportStatus = text => { byId('export-status').textContent = text; };

function resetTransfer() {
  exportAttempt++;
  byId('manual').hidden = true;
  byId('output').value = '';
  byId('download').removeAttribute('href');
  byId('download').hidden = true;
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = undefined;
}

function updateExport() {
  resetTransfer();
  const count = completions().length;
  const parts = Math.ceil(count / 32);
  const part = Math.min(Number(byId('part').value) || 0,Math.max(0,parts-1));
  byId('parts').hidden = parts < 2;
  byId('part').replaceChildren(...Array.from({length:parts},(_,i) =>
    new Option('Part ' + (i+1) + ' of ' + parts,String(i),false,i === part)));
  byId('save').disabled = byId('share').disabled = byId('copy').disabled = !count;
  exportStatus(count ? count + (count === 1 ? ' task' : ' tasks') + ' checked. ' +
    (parts > 1 ? 'Export each part separately.' : 'Ready to export.') : 'Check a task to enable export.');
  for (const button of byId('bulk').children) {
    button.disabled = !current.rows.some(([,,key,track]) => key && (!button.value || button.value === track) && !localStorage.getItem(markPrefix + key));
  }

}

function render() {
  const lists = savedLists();
  const days = [...new Set(lists.map(list => list.day))];
  if (!days.includes(activeDay)) activeDay = days[0] || '';
  byId('checklist').hidden = !activeDay;
  byId('empty').hidden = Boolean(activeDay);
  if (!activeDay) { current = undefined; resetTransfer(); return; }
  current = {day:activeDay,rows:rowsForDay(lists.filter(list => list.day === activeDay))};
  byId('switcher').hidden = days.length < 2;
  byId('lists').replaceChildren(...days.map(day => new Option(day,day,false,day === activeDay)));
  byId('day').textContent = new Date(current.day + 'T12:00:00').toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
  const categories = [...new Set(current.rows.filter(row => row[2] && row[3]).map(row => row[3]))];
  byId('bulk').replaceChildren(...['',...categories].map(category => {
    const button = document.createElement('button');
    button.textContent = 'Check all' + (category ? ' ' + category : '');
    button.value = category;
    button.onclick = () => {
      let count = 0;
      try {
        for (const [,,key,track] of current.rows) {
          if (!key || (category && track !== category) || localStorage.getItem(markPrefix + key)) continue;
          localStorage.setItem(markPrefix + key,'1');
          count++;
        }
        message(count + ' checked. Tap an individual box to undo it before exporting.');
      } catch { message(count + ' checked before storage became unavailable. Review the list and retry.'); }
      render();
    };
    return button;
  }));
  const rows = current.rows.map(([name,time,key,track]) => {
    const li = document.createElement('li');
    const line = document.createElement(key ? 'label' : 'div');
    const copy = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = name;
    const detail = document.createElement('small');
    detail.textContent = (time || 'Any time') + (track ? ' · ' + track : '') + (key ? '' : ' · View only');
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

async function exportFile(method) {
  const attempt = ++exportAttempt;
  const status = text => { if (attempt === exportAttempt) exportStatus(text); };
  const part = Number(byId('part').value) || 0;
  const checked = completions().slice(part*32,(part+1)*32);
  if (!checked.length) { status('Check a task to enable export.'); return; }
  const text = JSON.stringify({format:'daily-grove-phone-checkoffs',version:1,day:current.day,checked});
  const name = 'daily-grove-' + current.day + (byId('parts').hidden ? '' : '-part-' + (part+1)) + '.checkoffs.json';
  // Prepare the manual transfer synchronously, even if a native prompt never settles.
  const output = byId('output');
  output.value = text;
  byId('manual').hidden = false;
  const fallback = 'You can also press and hold the checkoff text below to copy it.';
  status('Preparing export. ' + fallback);
  try {
    const blob = new Blob([text],{type:'application/json'});
    const link = byId('download');
    if (!downloadUrl) downloadUrl = URL.createObjectURL(blob);
    link.href = downloadUrl;
    link.download = name;
    link.hidden = false;
    if (method === 'copy') {
      output.focus();
      output.select();
      status('Checkoff text selected. Use Copy if Brave asks. ' + fallback);
      await navigator.clipboard.writeText(text);
      status('Copied. Paste this text into Import phone checkoffs on your computer.');
    } else if (method === 'share') {
      const file = new File([blob],name,{type:blob.type});
      const data = navigator.canShare?.({files:[file]}) ? {files:[file]} : {text};
      status('Opening the share menu. If it stays closed, use Download JSON file or copy the text below.');
      await navigator.share(data);
      status('Share menu finished. Your checkoffs are still saved here.');
    } else if (window.showSaveFilePicker) {
      status('Opening the save dialog. If it stays closed, use Download JSON file below.');
      const handle = await window.showSaveFilePicker({id:'daily-grove-checkoffs',suggestedName:name,
        types:[{description:'Checkoff file',accept:{'application/json':['.json']}}]});
      const stream = await handle.createWritable();
      try { await stream.write(blob); await stream.close(); }
      catch (error) { await stream.abort().catch(() => {}); throw error; }
      status('Saved ' + name + '. Import it on your computer.');
    } else {
      link.click();
      status('Download requested. Look for ' + name + ' in Downloads, or use the link below.');
    }
  } catch (error) {
    status((error?.name === 'AbortError' ? 'Export canceled. ' : 'Browser export unavailable. ') +
      'Your checkoffs are saved here. ' + fallback);
  }
}

byId('plan').addEventListener('change',async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 1024*1024) throw new Error('Choose a plan file up to 1 MB.');
    const plan = JSON.parse(await file.text());
    if (plan?.format !== 'daily-grove-phone-plan' || plan.version !== 1 ||
        !Array.isArray(plan.lists) || !plan.lists.length || !plan.lists.every(validList)) throw new Error('Choose a Daily Grove plan file.');
    const existing = savedLists();
    for (const list of plan.lists) storeList(list,existing);
    activeDay = plan.lists[0].day;
    render();
    message('Plan saved. Choose a day under Saved checklists.');
  } catch (error) { message(error.message || 'Could not open this plan.'); }
  finally { event.target.value = ''; }
});
byId('copy').addEventListener('click',() => exportFile('copy'));
byId('save').addEventListener('click',() => exportFile('save'));
byId('share').addEventListener('click',() => exportFile('share'));
byId('lists').addEventListener('change',event => { activeDay = event.target.value; message(''); render(); });
byId('part').addEventListener('change',updateExport);
byId('remove').addEventListener('click',() => {
  if (!confirm('Remove all saved lists for this day from this phone? Export any checkoffs you still need first.')) return;
  const removed = savedLists().filter(list => list.day === activeDay);
  for (const list of removed) localStorage.removeItem(listPrefix + list.id);
  const retained = new Set(savedLists().flatMap(list => list.rows.map(row => row[2])));
  for (const [,,key] of removed.flatMap(list => list.rows)) if (key && !retained.has(key)) localStorage.removeItem(markPrefix + key);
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
