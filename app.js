// app.js - lógica do PWA (offline-first)
// Behaviors:
// - Carrega JSON (upload/colado)
// - Renderiza SVG no #svgContainer
// - Mantém estado em localStorage + actions queue em IndexedDB (fallback to localStorage if needed)
// - Sincroniza para /sync quando online

// tiny IndexedDB wrapper (promise)
const DB_NAME = 'string-art-db';
const DB_STORE = 'actions';
function openDb(){
  return new Promise((resolve, reject)=>{
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if(!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id', autoIncrement: true });
    };
    req.onsuccess = e => resolve(e.target.result);
    req.onerror = e => reject(e.target.error);
  });
}
async function addAction(action){
  try{
    const db = await openDb();
    return new Promise((res, rej)=>{
      const tx = db.transaction(DB_STORE, 'readwrite');
      const store = tx.objectStore(DB_STORE);
      store.add({action, createdAt: Date.now(), synced:false}).onsuccess = ()=>res(true);
      tx.oncomplete = ()=>db.close();
    });
  }catch(e){
    // fallback to localStorage queue
    const q = JSON.parse(localStorage.getItem('sa_queue')||'[]');
    q.push({action, createdAt:Date.now(), synced:false});
    localStorage.setItem('sa_queue', JSON.stringify(q));
    return false;
  }
}
async function getPendingActions(){
  try{
    const db = await openDb();
    return new Promise((res, rej)=>{
      const tx = db.transaction(DB_STORE, 'readonly');
      const store = tx.objectStore(DB_STORE);
      const req = store.getAll();
      req.onsuccess = e => {
        const all = e.target.result || [];
        res(all.filter(x=>!x.synced));
        db.close();
      };
      req.onerror = e => rej(e.target.error);
    });
  }catch(e){
    return JSON.parse(localStorage.getItem('sa_queue')||'[]');
  }
}
async function markSynced(ids){
  try{
    const db = await openDb();
    return new Promise((res, rej)=>{
      const tx = db.transaction(DB_STORE, 'readwrite');
      const store = tx.objectStore(DB_STORE);
      ids.forEach(id=>{
        const getReq = store.get(id);
        getReq.onsuccess = e=>{
          const obj = e.target.result;
          if(obj){ obj.synced = true; store.put(obj); }
        };
      });
      tx.oncomplete = ()=>{ db.close(); res(true); };
      tx.onerror = e=> rej(e.target.error);
    });
  }catch(e){
    // fallback: mark all in localStorage as synced
    localStorage.setItem('sa_queue', JSON.stringify([]));
    return false;
  }
}

// app state
let data = null;
let paths = [];
let total = 0;
let index = 0;
let timer = null;

const svgContainer = document.getElementById('svgContainer');
const statusEl = document.getElementById('status');
const peekEl = document.getElementById('peek');

function renderSVG(pins_count, fromIdx, toIdx, size = Math.min(window.innerWidth-24, 600)){
  // build svg DOM (like Python function)
  if(!pins_count || pins_count<=0){
    svgContainer.innerHTML = `<svg width="100%" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#fafafa"/><text x="${size/2}" y="${size/2}" font-size="16" text-anchor="middle" fill="#666">Sem pins definidos</text></svg>`;
    return;
  }
  const r = size * 0.42;
  const cx = cy = size/2;
  const pinRadius = Math.max(1, Math.floor(5 - pins_count/200));
  let svg = `<svg width="100%" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">`;
  svg += `<rect width="100%" height="100%" fill="transparent"/>`;
  svg += `<circle cx="${cx}" cy="${cy}" r="${r+10}" fill="none" stroke="#ddd" stroke-width="1"/>`;
  const positions = [];
  for(let i=0;i<pins_count;i++){
    const angle = 2*Math.PI*i/pins_count - Math.PI/2;
    const x = cx + r*Math.cos(angle);
    const y = cy + r*Math.sin(angle);
    positions.push([x,y]);
    svg += `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${pinRadius}" fill="#222"/>`;
    if(pins_count<=120){
      svg += `<text x="${(x+pinRadius+3).toFixed(2)}" y="${(y+pinRadius+3).toFixed(2)}" font-size="9" fill="#333">${i}</text>`;
    }
  }
  if(fromIdx>=0 && fromIdx<pins_count && toIdx>=0 && toIdx<pins_count){
    const [x1,y1]=positions[fromIdx], [x2,y2]=positions[toIdx];
    svg += `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="#e11d48" stroke-width="2"/>`;
    svg += `<circle cx="${x1.toFixed(2)}" cy="${y1.toFixed(2)}" r="${pinRadius+1}" fill="#2563eb"/>`;
    svg += `<circle cx="${x2.toFixed(2)}" cy="${y2.toFixed(2)}" r="${pinRadius+1}" fill="#16a34a"/>`;
    svg += `<text x="${(x1 + 10).toFixed(2)}" y="${(y1 + 10).toFixed(2)}" fill="#e11d48" font-size="40">${fromIdx}</text>`;
    svg += `<text x="${(x2 + 10).toFixed(2)}" y="${(y2 + 10).toFixed(2)}" fill="#e11d48" font-size="40">${toIdx}</text>`;
  }
  svg += `</svg>`;
  svgContainer.innerHTML = svg;
}

function inferPins(paths){
  let maxPin = 0;
  for(const p of paths){
    const fv = parseInt(p.from||p['from']||0);
    const tv = parseInt(p.to||p['to']||0);
    if(!isNaN(fv)) maxPin = Math.max(maxPin, fv);
    if(!isNaN(tv)) maxPin = Math.max(maxPin, tv);
  }
  return (maxPin>0)?(maxPin+1):0;
}

function updatePeek(){
  const peekN = 8;
  const start = index;
  const end = Math.min(start+peekN, total);
  const items = paths.slice(start,end).map((p,i)=>`<div>${start+i+1}: ${p.from} → ${p.to}</div>`).join('');
  peekEl.innerHTML = `<strong>Próximos passos</strong>${items}`;
}

function setStatus(msg){
  statusEl.innerText = "Status: "+msg;
}

async function enqueueAction(name, payload={}){
  await addAction({name, payload, index, createdAt: Date.now()});
  setStatus(navigator.onLine ? "online (ação enfileirada)" : "offline (ação enfileirada)");
}

async function syncPending(){
  if(!navigator.onLine) { setStatus("offline — sem sincronizar"); return; }
  const pend = await getPendingActions();
  if(!pend || pend.length===0){ setStatus("online — sem pendências"); return; }
  setStatus(`online — sincronizando ${pend.length} ações...`);
  try{
    const resp = await fetch('/sync', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({actions: pend})
    });
    if(resp.ok){
      const ids = pend.map(p=>p.id).filter(Boolean);
      await markSynced(ids);
      setStatus('online — sincronizado com sucesso');
    } else {
      setStatus('online — falha ao sincronizar (server returned '+resp.status+')');
    }
  }catch(e){
    setStatus('online — erro na sincronização: '+e.message);
  }
}

// wiring UI
document.getElementById('file').addEventListener('change', e=>{
  const f = e.target.files[0];
  if(!f) return;
  const r = new FileReader();
  r.onload = ev=>{
    try{
      data = JSON.parse(ev.target.result);
      paths = data.source_json.paths || [];
      total = paths.length;
      index = data.current_index;
      const pins = data.source_json.parameters && data.source_json.parameters.pins ? parseInt(data.source_json.parameters.pins) : inferPins(paths);
      renderSVG(pins, paths[index].from, paths[index].to, Math.min(window.innerWidth-24,600));
      updatePeek();
      enqueueAction('load_json', {source:'upload', length: total});
    }catch(err){
      alert('JSON inválido: '+err.message);
    }
  };
  r.readAsText(f);
});

document.getElementById('btnPaste').addEventListener('click', ()=>{
  const txt = document.getElementById('jsonInput').value;
  if(!txt) return alert('Cole o JSON no campo abaixo.');
  try{
    data = JSON.parse(txt);
    paths = data.source_json.paths || [];
    total = paths.length;
    index = data.current_index;
    const pins = data.source_json.parameters && data.source_json.parameters.pins ? parseInt(data.source_json.parameters.pins) : inferPins(paths);
    renderSVG(pins, paths[index].from, paths[index].to, Math.min(window.innerWidth-24,600));
    updatePeek();
    enqueueAction('load_json', {source:'paste', length: total});
  }catch(err){
    alert('JSON inválido: '+err.message);
  }
});

document.getElementById('btnPrev').addEventListener('click', ()=>{
  index = Math.max(0, index-1);
  const pins = data && data.source_json.parameters && data.source_json.parameters.pins ? parseInt(data.source_json.parameters.pins) : inferPins(paths);
  renderSVG(pins, paths[index].from, paths[index].to, Math.min(window.innerWidth-24,600));
  updatePeek();
  enqueueAction('prev');
});
document.getElementById('btnNext').addEventListener('click', ()=>{
  index = Math.min(total-1, index+1);
  const pins = data && data.source_json.parameters && data.source_json.parameters.pins ? parseInt(data.source_json.parameters.pins) : inferPins(paths);
  renderSVG(pins, paths[index].from, paths[index].to, Math.min(window.innerWidth-24,600));
  updatePeek();
  enqueueAction('next');
});

document.getElementById('btnPlay').addEventListener('click', ()=>{
  const sec = Math.max(1, parseInt(document.getElementById('interval').value||5));
  if(timer) clearInterval(timer);
  timer = setInterval(()=>{
    if(index < total-1){
      index++;
      const pins = data && data.source_json.parameters && data.source_json.parameters.pins ? parseInt(data.source_json.parameters.pins) : inferPins(paths);
      renderSVG(pins, paths[index].from, paths[index].to, Math.min(window.innerWidth-24,600));
      updatePeek();
      enqueueAction('auto_step');
      if(document.getElementById('chkVoice').checked){
        const txt = `De ${paths[index].from} para ${paths[index].to}`;
        try{ speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(txt)); }catch(e){}
      }
    } else {
      clearInterval(timer);
      timer = null;
    }
  }, sec*1000);
  enqueueAction('play', {interval:sec});
});

document.getElementById('btnPause').addEventListener('click', ()=>{
  if(timer) { clearInterval(timer); timer = null; }
  enqueueAction('pause');
});

document.getElementById('btnSave').addEventListener('click', ()=>{
  // save current JSON to localStorage for recovery
  try{
    localStorage.setItem('sa_last_json', JSON.stringify(data));
    localStorage.setItem('sa_last_index', String(index));
    setStatus('salvo localmente');
  }catch(e){
    setStatus('erro ao salvar localmente');
  }
});

document.getElementById('btnSync').addEventListener('click', ()=>syncPending());

// attempt to recover saved JSON on load
window.addEventListener('load', ()=>{
  const saved = localStorage.getItem('sa_last_json');
  if(saved){
    try{
      data = JSON.parse(saved);
      paths = data.source_json.paths || [];
      total = paths.length;
      index = parseInt(localStorage.getItem('sa_last_index')||data.current_index);
      const pins = data.source_json.parameters && data.source_json.parameters.pins ? parseInt(data.source_json.parameters.pins) : inferPins(paths);
      renderSVG(pins, paths[index].from, paths[index].to, Math.min(window.innerWidth-24,600));
      updatePeek();
      setStatus(navigator.onLine ? 'online' : 'offline');
    }catch(e){}
  }
  // try sync pending when online
  if(navigator.onLine) syncPending();
});

// online/offline events
window.addEventListener('online', ()=>{ setStatus('online — tentando sincronizar'); syncPending(); });
window.addEventListener('offline', ()=> setStatus('offline'));

navigator.serviceWorker.register('sw.js');
