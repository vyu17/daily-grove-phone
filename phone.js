'use strict';
const byId = id => document.getElementById(id);
const listPrefix = 'daily-grove/phone/v1/list/';
const markPrefix = 'daily-grove/phone/v1/done/';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let activeId = '';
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
  byId('manual').hidden = true;
  byId('save').disabled = byId('share').disabled = byId('copy').disabled = empty;
  for (const button of byId('bulk').children) {
    button.disabled = !current.rows.some(([,,key,track]) => key && (!button.value || button.value === track) && !localStorage.getItem(markPrefix + key));
  }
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
  try {
    const checked = completions();
    if (!checked.length) return;
    const payload = {format:'daily-grove-phone-checkoffs', version:1, day:current.day, checked};
    const name = 'daily-grove-' + current.day + '-' + activeId.slice(0,8) + '.checkoffs.json';
    const file = new File([JSON.stringify(payload)],name,{type:'application/json'});
    if (method === 'copy') {
      const text = JSON.stringify(payload);
      try {
        await navigator.clipboard.writeText(text);
        message('Checkoff text copied. Transfer it privately and paste it into Import phone checkoffs.');
      } catch {
        byId('manual').hidden = false;
        byId('output').value = text;
        byId('output').focus();
        byId('output').select();
        message('Use your phone’s Copy command on the selected text.');
      }
      return;
    }
    if (method === 'share') {
      message('Opening the share menu. If it stays closed, use Copy checkoff text or Save checkoff file.');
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
    message(error.name === 'AbortError' ? 'Export canceled. Your checkoffs are saved here.' : 'Export unavailable. Use Copy checkoff text or move the JSON from Downloads.');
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
    for (const list of plan.lists) localStorage.setItem(listPrefix + list.id,JSON.stringify(list));
    activeId = plan.lists[0].id;
    render();
    message('Plan saved. Choose a day under Saved checklists.');
  } catch (error) { message(error.message || 'Could not open this plan.'); }
  finally { event.target.value = ''; }
});
byId('copy').addEventListener('click',() => exportFile('copy'));
byId('save').addEventListener('click',() => exportFile('save'));
byId('share').addEventListener('click',() => exportFile('share'));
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
