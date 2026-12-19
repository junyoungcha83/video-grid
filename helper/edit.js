// 비디오 그리드 — 맥 편집 기능(127.0.0.1:8003 에서만 붙는다). 처리는 helper/vg_helper.py + vg_edit.py(ffmpeg).
//  · 💽 맥 파일: 외장하드·맥 폴더를 경로로 열기(큰 파일도 메모리에 올리지 않고 바로 재생)
//  · 칸 아래 ✂️ 줄: A·B 를 '프레임' 단위로 맞추고(◀1프레임·1프레임▶), 지울 구간을 담아 한 번에 지우기
//  · ➕ 덧붙이기: 다른 영상을 맨 뒤에 / 지금 화면 위치에 끼워 넣기
//  · 결과는 검사를 통과해야만 원본을 휴지통으로 보내고 편집본을 「R_원래이름」으로 둔다
(() => {
  const H = { 'Content-Type': 'application/json', 'X-VG': '1' };
  const api = async (path, body) => {
    const r = await fetch(path, body ? { method: 'POST', headers: H, body: JSON.stringify(body) } : {});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ('오류 ' + r.status));
    return j;
  };
  const enc = encodeURIComponent;
  const pathItem = (f) => ({ key: `${f.name}::${f.size}`, name: f.name, size: f.size, mtime: f.mtime, path: f.path,
    url: `/media?path=${enc(f.path)}&t=${f.mtime}`, getFile: async () => null });

  // ── 스타일 ──
  const css = document.createElement('style');
  css.textContent = `
  .vg-ov{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9000;display:flex;align-items:center;justify-content:center}
  .vg-box{background:#151a24;color:#e5e7eb;border:1px solid #334155;border-radius:14px;width:min(720px,94vw);max-height:86vh;display:flex;flex-direction:column;box-shadow:0 10px 40px rgba(0,0,0,.5)}
  .vg-head{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #334155;font-weight:700}
  .vg-head .grow{flex:1}
  .vg-path{font-size:12px;color:#94a3b8;padding:6px 14px;word-break:break-all}
  .vg-list{overflow:auto;padding:6px 10px;flex:1}
  .vg-row{display:flex;align-items:center;gap:8px;padding:7px 8px;border-radius:8px;cursor:pointer}
  .vg-row:hover{background:#1e293b}
  .vg-row small{color:#94a3b8;margin-left:auto;white-space:nowrap}
  .vg-foot{display:flex;gap:8px;justify-content:flex-end;padding:10px 14px;border-top:1px solid #334155;flex-wrap:wrap}
  .vg-btn{background:#1e293b;color:#e5e7eb;border:1px solid #475569;border-radius:9px;padding:7px 12px;font-weight:700;cursor:pointer}
  .vg-btn.pri{background:#2563eb;border-color:#2563eb}
  .vg-btn.red{background:#b91c1c;border-color:#b91c1c}
  .vg-btn:disabled{opacity:.4}
  .vg-msg{padding:12px 16px;line-height:1.6;font-size:14px}
  .vg-msg b{color:#fde047}
  .editrow{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;padding:2px 6px 4px;font-size:12px}
  .editrow .fx{display:inline-flex;gap:2px;align-items:center}
  .editrow .fl{color:#cbd5e1;font-variant-numeric:tabular-nums}
  /* 버리기(A옵션)=빨강, 살리기(B옵션)=파랑 */
  body.vg-mac{--cut:#ef4444;--cut-bg:#7f1d1d;--cut-fg:#fecaca}
  body.vg-mac.vg-keep{--cut:#3b82f6;--cut-bg:#1e3a8a;--cut-fg:#dbeafe}
  body.vg-mac .seek-region{background:color-mix(in srgb,var(--cut) 40%,transparent)}
  body.vg-mac .seek.looping .seek-region{background:color-mix(in srgb,var(--cut) 70%,transparent)}
  .seek .vg-mark{position:absolute;top:50%;transform:translateY(-50%);height:10px;background:var(--cut);opacity:.85;border-radius:2px;pointer-events:none}
  #btnModeDrop.sel{background:#ef4444;border-color:#ef4444;color:#fff;font-weight:800}
  #btnModeKeep.sel{background:#3b82f6;border-color:#3b82f6;color:#fff;font-weight:800}
  .editrow .e-add{border-color:var(--cut);color:var(--cut-fg)}
  .editrow .chip{background:var(--cut-bg);color:var(--cut-fg);border-radius:6px;padding:1px 6px;display:inline-flex;gap:4px;align-items:center}
  .editrow .chip button{background:none;border:0;color:var(--cut-fg);cursor:pointer;padding:0}
  .vg-prog{position:absolute;inset:0;background:rgba(0,0,0,.72);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:#fff;z-index:50;font-weight:700;text-align:center;padding:10px}
  .vg-prog .bar{width:70%;height:8px;background:#334155;border-radius:4px;overflow:hidden}
  .vg-prog .vg-cancel{margin-top:6px;font-size:14px;padding:8px 18px}
  .editrow .e-play{min-width:72px;font-size:13px}
  .vg-prog .bar i{display:block;height:100%;background:#22c55e;width:0}
  #grid{position:relative}
  /* 편집 1+4 배열(styles.css 가 옛것이어도 깨지지 않게 여기에도 둔다): 큰 화면 = 가로 80% × 세로 전체, 대기 1~4 = 오른쪽 세로 한 줄 */
  .grid.layout-edit{grid-template-columns:80% 1fr;grid-template-rows:repeat(4,minmax(0,1fr))}
  .grid.layout-edit>.tile:first-child{grid-column:1;grid-row:1 / span 4}
  .grid.layout-edit>.tile:not(:first-child){grid-column:2}
  .tile.vg-drop{outline:3px dashed #fde047;outline-offset:-3px}
  .tile.vg-dragging{opacity:.45}
  .editrow .e-park{cursor:grab}
  .vg-ord{padding:4px 18px 10px;line-height:1.9;font-size:13px}
  .vg-wl{display:flex;flex-direction:column;gap:6px;padding:4px 14px 10px}
  .vg-wl .w{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px;border:1px solid #334155;border-radius:10px}
  .vg-wl .w b{flex:1 1 100%;font-size:13px;word-break:break-all}
  /* 상단 메뉴를 한 줄로(좁으면 두 줄) */
  body.vg-mac .topbar{flex-wrap:wrap;gap:4px 5px;padding:4px 8px;padding-top:max(4px,env(safe-area-inset-top))}
  body.vg-mac .brand{width:auto;font-size:12px;margin-right:0}
  body.vg-mac .btn{padding:4px 8px;font-size:12px;border-radius:7px}
  body.vg-mac .seg button{padding:4px 7px;font-size:11.5px}
  body.vg-mac .slot{width:30px;height:26px;font-size:12px}
  body.vg-mac .lbl{font-size:11px}
  body.vg-mac .sep{height:18px;margin:0 2px}
  body.vg-mac .hint{width:auto;order:0;flex:1 1 120px;min-width:0;margin-left:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  body.vg-mac #swVer{flex:0 0 auto}
  body.vg-mac .topbar .btn:last-child{margin-left:0}
  body.vg-mac #btnFolder{display:none}   /* 맥 편집에선 💽 맥 파일로 연다 — 📂 폴더 열기는 안 씀 */
  `;
  document.head.appendChild(css);

  const modal = (html) => { const ov = document.createElement('div'); ov.className = 'vg-ov'; ov.innerHTML = `<div class="vg-box">${html}</div>`; document.body.appendChild(ov); return ov; };
  // 확인 창(브라우저 confirm 대신)
  const ask = (title, msg, okLabel, danger, noLabel = '취소') => new Promise((res) => {
    const ov = modal(`<div class="vg-head">${title}</div><div class="vg-msg">${msg}</div>
      <div class="vg-foot"><button class="vg-btn" data-r="0">${noLabel}</button><button class="vg-btn ${danger ? 'red' : 'pri'}" data-r="1">${okLabel}</button></div>`);
    ov.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => { ov.remove(); res(b.dataset.r === '1'); });
  });

  // ── 💽 맥 파일 탐색기 ── mode 'open'(여러 개 불러오기) | 'pick'(하나 고르기 — 덧붙이기용)
  const LAST_DIR = 'vg:helperDir';
  function browse(mode = 'open') {
    return new Promise((resolve) => {
      const ov = modal(`<div class="vg-head">💽 ${mode === 'pick' ? '덧붙일 영상 고르기' : '맥 파일 열기'}<span class="grow"></span><button class="vg-btn" data-x>닫기</button></div>
        <div class="vg-path"></div><div class="vg-list"></div>
        <div class="vg-foot">${mode === 'open' ? '<button class="vg-btn" data-all>이 폴더 전체 선택</button><button class="vg-btn pri" data-ok disabled>불러오기</button>' : ''}</div>`);
      const list = ov.querySelector('.vg-list'), pth = ov.querySelector('.vg-path'), sel = new Set();
      let files = [];
      const done = (v) => { ov.remove(); resolve(v); };
      ov.querySelector('[data-x]').onclick = () => done(null);
      const okBtn = ov.querySelector('[data-ok]');
      const sync = () => { if (okBtn) { okBtn.disabled = !sel.size; okBtn.textContent = sel.size ? `불러오기 (${sel.size})` : '불러오기'; } };
      if (okBtn) okBtn.onclick = () => { localStorage.setItem(LAST_DIR, cur); done(files.filter((f) => sel.has(f.path))); };
      const allBtn = ov.querySelector('[data-all]');
      if (allBtn) allBtn.onclick = () => { files.forEach((f) => sel.add(f.path)); draw(lastData); sync(); };
      let cur = '', lastData = null;
      const fmtSize = (b) => b > 1e9 ? (b / 1e9).toFixed(2) + 'GB' : (b / 1e6).toFixed(0) + 'MB';
      function draw(d) {
        lastData = d; files = d.files;
        pth.textContent = d.dir || '맥 / 외장하드';
        list.innerHTML = (d.dir ? `<div class="vg-row" data-up>⬆️ 위로</div>` : '')
          + d.dirs.map((x) => `<div class="vg-row" data-d="${escapeHtml(x.path)}">📁 ${escapeHtml(x.name)}</div>`).join('')
          + d.files.map((f) => `<div class="vg-row" data-f="${escapeHtml(f.path)}">${mode === 'open' ? `<input type="checkbox" ${sel.has(f.path) ? 'checked' : ''}>` : '🎬'} ${escapeHtml(f.name)}<small>${fmtSize(f.size)}</small></div>`).join('')
          + (!d.dirs.length && !d.files.length ? '<div class="vg-msg">MP4·MOV 영상이나 폴더가 없어요.</div>' : '');
        list.querySelectorAll('[data-d]').forEach((r) => r.onclick = () => go(r.dataset.d));
        const up = list.querySelector('[data-up]'); if (up) up.onclick = () => go(d.parent || '');
        list.querySelectorAll('[data-f]').forEach((r) => r.onclick = (e) => {
          const p = r.dataset.f;
          if (mode === 'pick') { localStorage.setItem(LAST_DIR, cur); return done(files.find((f) => f.path === p)); }
          if (sel.has(p)) sel.delete(p); else sel.add(p);
          r.querySelector('input').checked = sel.has(p); sync();
        });
      }
      async function go(dir) {
        try { cur = dir; draw(await api('/api/ls?dir=' + enc(dir))); }
        catch (e) { list.innerHTML = `<div class="vg-msg">⚠️ ${escapeHtml(e.message)}</div>`; if (dir) setTimeout(() => go(''), 1500); }
      }
      go(localStorage.getItem(LAST_DIR) || '');
    });
  }

  document.body.classList.add('vg-mac');
  // 배열에 '편집(1+4)' — 왼쪽 큰 화면 1개 + 오른쪽 대기 칸 4개
  const seg = document.getElementById('layoutSeg');
  const eb = document.createElement('button'); eb.dataset.layout = 'edit'; eb.textContent = '편집 1+4'; eb.title = '왼쪽 큰 화면에서 편집, 오른쪽 작은 칸 4개는 대기';
  seg.prepend(eb);
  // 맥 편집 창은 늘 「편집 1+4」로 시작(전에 3×2 등으로 저장된 배열이 남아 있어도)
  try { const s0 = loadSessionRaw(); if (s0.layout !== 'edit') { s0.layout = 'edit'; localStorage.setItem('vg:session', JSON.stringify(s0)); } } catch {}
  layout = 'edit'; setLayoutUI();
  const addPath = (f) => { const it = videos.find((x) => x.path === f.path) || pathItem(f); if (!videos.includes(it)) videos.push(it); return it; };
  const pad5 = (arr) => Array.from({ length: 5 }, (_, i) => arr[i] || null);

  // 편집 배열의 빈 칸 ＋ = 그 칸에 영상 열기(큰 화면이면 편집용, 대기 칸이면 대기)
  window.vgAddToCell = async (idx) => {
    const f = await browse('pick'); if (!f) return;
    const it = addPath(f); currentSource = 'path';
    const was = cells.indexOf(it); if (was >= 0 && was !== idx) cells[was] = null;
    cells[idx] = it;
    setHint(layout === 'edit' ? (idx === 0 ? `${it.name} — 편집 화면에 열었어요` : `${it.name} — 대기 ${idx}에 넣었어요`) : `${it.name} 추가`);
    saveSession(); render();
  };

  // ── 편집 배열: 끌어다 놓기 ── 큰 화면 → 대기 칸(편집 화면은 비워짐), 대기 칸끼리 순서 바꾸기, 대기 → 큰 화면(맞바꾸기)
  function insertWait(w, i, it) {          // w = 대기 4칸 배열. i 자리에 넣고, 차 있으면 가까운 빈칸 쪽으로 밀어낸다
    if (!w[i]) { w[i] = it; return true; }
    let j = w.indexOf(null, i); if (j >= 0) { w.splice(j, 1); w.splice(i, 0, it); return true; }
    j = w.lastIndexOf(null, i); if (j >= 0) { w.splice(j, 1); w.splice(i, 0, it); return true; }
    return false;
  }
  function moveCell(from, to) {
    if (layout !== 'edit' || from === to || !cells[from]) return;
    const it = cells[from], w = cells.slice(1, 5);
    while (w.length < 4) w.push(null);
    if (to === 0) { [cells[0], cells[from]] = [cells[from], cells[0]]; saveSession(); render(); return; }
    if (from === 0) {
      if (insertWait(w, to - 1, it)) { cells = [null, ...w]; setHint(`${it.name} → 대기 ${cells.indexOf(it)} · 편집 화면이 비었어요(＋로 다음 영상 열기)`); }
      else { const out = w[to - 1]; w[to - 1] = it; cells = [out, ...w]; setHint(`대기 칸이 가득 차서 ${out.name} 와(과) 자리를 바꿨어요`); }
    } else { w[from - 1] = null; insertWait(w, to - 1, it); cells = [cells[0], ...w]; }
    saveSession(); render();
  }
  window.vgMoveCell = moveCell;
  let dragFrom = -1, downInBar = false;
  window.vgTile = ({ tile, item, idx, waiting }) => {
    if (layout !== 'edit') return;
    if (item) {
      tile.draggable = true;
      tile.addEventListener('pointerdown', (e) => { downInBar = !!e.target.closest('.tilebar') && !e.target.closest('.e-park'); }, true);
      tile.addEventListener('dragstart', (e) => {
        if (downInBar) { e.preventDefault(); return; }          // 타임라인·버튼을 끄는 중이면 칸 끌기 아님
        dragFrom = idx; tile.classList.add('vg-dragging');
        e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'vg:' + idx);
      });
      tile.addEventListener('dragend', () => { dragFrom = -1; tile.classList.remove('vg-dragging'); document.querySelectorAll('.vg-drop').forEach((x) => x.classList.remove('vg-drop')); });
    }
    tile.addEventListener('dragover', (e) => { if (dragFrom < 0 || dragFrom === idx) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; tile.classList.add('vg-drop'); });
    tile.addEventListener('dragleave', () => tile.classList.remove('vg-drop'));
    tile.addEventListener('drop', (e) => { e.preventDefault(); tile.classList.remove('vg-drop'); const f = dragFrom; dragFrom = -1; if (f >= 0) moveCell(f, idx); });
  };

  // ── 🔗 대기 합치기: 대기 1→4 순서대로 이어 붙여 새 파일 하나로(원본들은 그대로) ──
  const mergeBtn = document.createElement('button'); mergeBtn.className = 'btn'; mergeBtn.id = 'btnMerge';
  mergeBtn.title = '오른쪽 대기 칸의 영상들을 위에서 아래 순서(1→4)로 이어 붙여 새 파일로 저장';
  document.getElementById('btnHideCtl').after(mergeBtn);
  const syncMerge = () => {
    const w = layout === 'edit' ? cells.slice(1).filter((c) => c && c.path) : [];
    mergeBtn.hidden = layout !== 'edit'; mergeBtn.disabled = w.length < 2;
    mergeBtn.textContent = w.length >= 2 ? `🔗 대기 합치기 (${w.length}개)` : '🔗 대기 합치기';
    mergeBtn.classList.toggle('on', w.length >= 4);
  };
  // ── 작업 옵션: A옵션 버리기(담은 부분을 지움) / B옵션 살리기(담은 부분만 남김) ──
  const MODE = 'vg:mode';
  const modeNow = () => { try { return localStorage.getItem(MODE) === 'keep' ? 'keep' : 'drop'; } catch { return 'drop'; } };
  window.vgMode = modeNow;
  const mDrop = document.createElement('button'), mKeep = document.createElement('button');
  mDrop.className = mKeep.className = 'btn'; mDrop.id = 'btnModeDrop'; mKeep.id = 'btnModeKeep';
  mDrop.textContent = '🗑 A 버리기'; mDrop.title = 'A옵션 — 담은 부분(빨강)을 지우고 나머지를 남김';
  mKeep.textContent = '💙 B 살리기'; mKeep.title = 'B옵션 — 담은 부분(파랑)만 남기고 나머지를 지움';
  mergeBtn.after(mDrop); mDrop.after(mKeep);
  const syncMode = () => { const m = modeNow(); document.body.classList.toggle('vg-keep', m === 'keep'); mDrop.classList.toggle('sel', m === 'drop'); mKeep.classList.toggle('sel', m === 'keep'); };
  syncMode();
  async function switchMode(to) {
    if (modeNow() === to) return;
    const n = videos.reduce((k, it) => k + ((it._cuts && it._cuts.length) || 0), 0);
    let saved = 0; try { for (let i = 0; i < localStorage.length; i++) if ((localStorage.key(i) || '').startsWith('vg:cuts:')) saved++; } catch {}
    const ok = await ask('⚠️ 옵션 바꾸기', `<b>정말로 진행하시겠습니까?</b><br><br>
      ${to === 'keep' ? '🗑 A 버리기 → <b>💙 B 살리기</b>(담은 부분만 남김)' : '💙 B 살리기 → <b>🗑 A 버리기</b>(담은 부분을 지움)'}로 바꿉니다.<br>
      지금 옵션으로 담아 둔 구간${n || saved ? ` (${Math.max(n, saved)}개 영상/구간)` : ''}은 <b>모두 지워집니다</b>. 영상 파일은 그대로예요.`, '예', true, '아니요');
    if (!ok) return;
    videos.forEach((it) => { it._cuts = []; });
    try { const ks = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i) || ''; if (k.startsWith('vg:cuts:')) ks.push(k); } ks.forEach((k) => localStorage.removeItem(k)); } catch {}
    try { localStorage.setItem(MODE, to); } catch {}
    syncMode(); render();
    setHint(to === 'keep' ? '💙 B 살리기 — 남길 부분을 담으세요(파랑). 실행하면 담은 부분만 남아요' : '🗑 A 버리기 — 지울 부분을 담으세요(빨강). 실행하면 담은 부분이 지워져요');
  }
  mDrop.onclick = () => switchMode('drop'); mKeep.onclick = () => switchMode('keep');

  new MutationObserver(syncMerge).observe(document.getElementById('grid'), { childList: true });
  syncMerge();
  mergeBtn.onclick = async () => {
    const w = cells.slice(1).filter((c) => c && c.path); if (w.length < 2) return;
    const ok = await ask('🔗 대기 합치기',
      `대기 칸의 영상 <b>${w.length}개</b>를 이 순서대로 이어 붙여 <b>새 파일 하나</b>로 만듭니다.</div>
      <div class="vg-ord">${w.map((x, i) => `${i + 1}. ${escapeHtml(x.name)}`).join('<br>')}</div><div class="vg-msg">
      크기·프레임 수·소리 형식은 1번 영상에 맞춥니다. 새 파일은 1번 영상과 같은 폴더에 <b>「R_1번이름_합본_날짜」</b>로 저장되고,
      <b>원래 영상들은 그대로</b> 남아요.`, '합치기', false);
    if (!ok) return;
    try {
      const j = await runJobOn(document.getElementById('grid'), 'concat', { paths: w.map((x) => x.path) }, `🔗 ${w.length}개 합치는 중`);
      const it = addPath(j.out); currentSource = 'path';
      cells = pad5([it]); saveSession(); render();
      setHint(`🔗 ${w.length}개를 합쳐 ${j.out.name} 을(를) 만들었어요(${j.result.frames}프레임) — 원래 영상들은 그대로`);
    } catch (e) { if (e.cancelled) setHint('✋ 취소했어요 — 원래 영상들은 그대로예요'); else await ask('⚠️ 실패', escapeHtml(e.message) + '<br><br>원래 영상들은 그대로 있어요.', '확인'); }
  };

  // 진행 표시 + 작업 기다리기(host 위에 덮개)
  async function runJobOn(host, kind, body, label) {
    const pg = document.createElement('div'); pg.className = 'vg-prog';
    pg.innerHTML = `<div>${label}</div><div class="bar"><i></i></div><div class="pm">시작…</div><button class="vg-btn red vg-cancel" hidden>✋ 취소</button>`;
    host.appendChild(pg); host.querySelectorAll('video').forEach((x) => x.pause());
    try {
      const { id } = await api('/api/' + kind, body);
      const cb = pg.querySelector('.vg-cancel'); cb.hidden = false;
      cb.onclick = async (e) => {
        e.stopPropagation(); cb.disabled = true; cb.textContent = '취소하는 중…';
        try { await api('/api/cancel', { id }); } catch (err) { cb.disabled = false; cb.textContent = '✋ 취소'; pg.querySelector('.pm').textContent = err.message; }
      };
      for (;;) {
        await new Promise((r) => setTimeout(r, 700));
        const j = await api('/api/job?id=' + id);
        pg.querySelector('i').style.width = Math.round((j.progress || 0) * 100) + '%';
        pg.querySelector('.pm').textContent = j.msg + (j.state === 'running' ? ` · ${Math.round((j.progress || 0) * 100)}%` : '');
        if (j.state === 'error') throw new Error(j.msg);
        if (j.state === 'cancelled') { const er = new Error(j.msg); er.cancelled = true; throw er; }
        if (j.state === 'done') return j;
      }
    } finally { pg.remove(); }
  }

  // 상단바에 💽 버튼
  const btn = document.createElement('button'); btn.className = 'btn'; btn.textContent = '💽 맥 파일'; btn.title = '맥·외장하드의 영상을 열기 — 편집(✂️ 구간 삭제·➕ 덧붙이기) 가능';
  document.getElementById('btnFolder').before(btn);
  btn.onclick = async () => {
    const picked = await browse('open'); if (!picked || !picked.length) return;
    currentSource = 'path'; try { setActiveSlot(null); } catch {}
    // 맥 파일은 편집 배열로 연다(첫 영상 = 큰 화면, 나머지 = 대기)
    const s0 = loadSessionRaw(); s0.layout = 'edit'; s0.cellKeys = []; localStorage.setItem('vg:session', JSON.stringify(s0));
    restoreFromSettingsThenLoad(picked.map(pathItem).sort((a, b) => a.name.localeCompare(b.name, 'ko')));
    setHint(`맥 파일 ${picked.length}개 — 칸 아래 ✂️ 줄에서 편집할 수 있어요`);
  };

  // 지난번 맥 파일 다시 열기(파일이 그대로 있으면 자동)
  window.vgRestorePaths = async (sess) => {
    if (!Array.isArray(sess.paths) || !sess.paths.length) return false;
    try {
      const r = await api('/api/stat?' + sess.paths.map((p) => 'path=' + enc(p)).join('&'));
      if (!r.files.length) { setHint('지난번 맥 파일을 찾지 못했어요(외장하드 연결 확인) — 💽 맥 파일로 다시 여세요'); return true; }
      currentSource = 'path';
      restoreFromSettingsThenLoad(r.files.map(pathItem));
      setHint(`지난번 맥 파일 ${r.files.length}개를 다시 열었어요`);
      return true;
    } catch { return false; }
  };

  // ── 담은 구간 저장(localStorage) ──
  const CK = (it) => 'vg:cuts:' + it.path;
  function loadCuts(it) {
    try { const d = JSON.parse(localStorage.getItem(CK(it)) || 'null');
      if (d && d.size === it.size && d.mtime === it.mtime && Array.isArray(d.cuts)) return d.cuts.filter((c) => Array.isArray(c) && c[1] > c[0]); } catch {}
    return [];
  }
  function saveCuts(it) {
    try { if (it._cuts && it._cuts.length) localStorage.setItem(CK(it), JSON.stringify({ size: it.size, mtime: it.mtime, cuts: it._cuts }));
          else localStorage.removeItem(CK(it)); } catch {}
  }

  // ── 프레임 정보 ──
  const frameInfo = (item) => (item._info ||= api('/api/info?path=' + enc(item.path)).catch((e) => { item._info = null; throw e; }));
  // 화면 시각(currentTime) ↔ 프레임 번호. 화면 시각 0 = 첫 프레임.
  const relTimes = (inf) => inf.frames.map((t) => t - inf.frames[0]);
  const nearestIdx = (rt, t) => { let lo = 0, hi = rt.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (rt[m] < t) lo = m + 1; else hi = m; } return lo > 0 && Math.abs(rt[lo - 1] - t) < Math.abs(rt[lo] - t) ? lo - 1 : lo; };
  const fmtMs = (t) => { const s = Math.max(0, t); const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r.toFixed(3).padStart(6, '0')}`; };
  window.vgFmtAB = (t, item, k) => {
    if (!item || !item._rt) return fmtTime(t);
    const i = nearestIdx(item._rt, t); return `${fmtMs(item._rt[i])} #${i}`;
  };

  // ── 칸마다 ✂️ 줄 ──
  window.vgDecorate = ({ tile, bar, v, item, idx, layoutSeek, playhead, ab }) => {
    const row = document.createElement('div'); row.className = 'editrow';
    const keep = modeNow() === 'keep';   // B옵션(살리기)
    row.innerHTML = `<button class="ic e-play" title="재생 / 멈춤 (스페이스바는 전체)">⏸ 멈춤</button>
      <span class="fx e-rate" title="재생 속도(소리 높낮이는 그대로)"><button class="ic" data-r="1">1배</button><button class="ic" data-r="1.5">1.5배</button><button class="ic" data-r="2">2배</button></span>
      <span class="fx">A <button class="ic fn" data-k="a" data-d="-1" title="지울 첫 프레임을 한 프레임 앞으로">◀1프레임</button><button class="ic fn" data-k="a" data-d="1" title="한 프레임 뒤로">1프레임▶</button></span>
      <span class="fx">B <button class="ic fn" data-k="b" data-d="-1" title="남길 첫 프레임을 한 프레임 앞으로">◀1프레임</button><button class="ic fn" data-k="b" data-d="1" title="한 프레임 뒤로">1프레임▶</button></span>
      <span class="fl">불러오는 중…</span><span class="grow"></span>
      ${keep ? '<button class="ic e-add" title="지금 A~B 를 남길 부분 목록에 담기(파랑)">💙 넣을 부분 담기</button>'
             : '<button class="ic e-add" title="지금 A~B 를 자를 부분 목록에 담기(빨강)">✂️ 자를 부분 담기</button>'}
      <button class="ic e-run" title="${keep ? '담은 부분(없으면 지금 A~B)만 남기고 나머지를 지우기' : '담은 구간(없으면 지금 A~B)을 지우고 원본을 바꿔 끼우기'}">${keep ? '💙 남기기' : '✂️ 지우기'}</button>
      <button class="ic e-join" title="다른 영상을 덧붙이기">➕ 덧붙이기</button>
      <button class="ic e-park" title="편집을 마친 영상을 오른쪽 대기 칸으로 보내기(눌러도 되고, 칸 자체를 대기 칸으로 끌어다 놓아도 됨)">⤵ 대기로</button>
      <span class="chips"></span>`;
    bar.insertBefore(row, bar.querySelector('.btnrow'));
    row.addEventListener('click', (e) => e.stopPropagation());
    const fl = row.querySelector('.fl'), chips = row.querySelector('.chips');
    // 담은 구간 [[fa,fb]] — 프레임 번호. 새로고침해도 남도록 파일별로 저장(파일이 바뀌면 크기·날짜가 달라 버림)
    const pend = (item._cuts ||= loadCuts(item));
    let inf = null;
    frameInfo(item).then((d) => { inf = d; item._rt = relTimes(d); show(); layoutSeek(); })
      .catch((e) => { fl.textContent = '⚠️ ' + e.message; });

    // A 없으면 처음, B 없거나 영상 끝이면 끝까지(영상 길이를 아직 못 읽었을 때 '전체'로 잘못 잡지 않게 저장값으로 판단)
    const cur = () => { const o = getOpt(item.key), rt = item._rt, d = v.duration;
      const fa = typeof o.loopA === 'number' ? nearestIdx(rt, o.loopA) : 0;
      const fb = typeof o.loopB !== 'number' || (isFinite(d) && d > 0 && o.loopB >= d - 1e-3) ? rt.length : nearestIdx(rt, o.loopB);
      return { fa, fb }; };
    let lastSig = '';
    function show() {
      if (!item._rt) return;
      const { fa, fb } = cur(), sig = `${fa},${fb},${JSON.stringify(pend)}`;
      if (sig === lastSig && fl.innerHTML) return;            // 바뀐 게 없으면 그대로(재생 중 자주 불려도 가볍게)
      lastSig = sig; saveCuts(item);
      const rt = item._rt, end = (i) => (i < rt.length ? rt[i] : rt[rt.length - 1] + (rt[1] - rt[0] || 1 / 30));
      fl.innerHTML = `${keep ? '남길' : '지울'} 구간 <b>#${fa} ~ #${fb - 1}</b> (${fb - fa}프레임 · ${(end(fb) - rt[fa]).toFixed(3)}초) · ${inf.vcodec.toUpperCase()} ${inf.w}×${inf.h}`;
      chips.innerHTML = pend.map(([a, b], i) => `<span class="chip">${keep ? '💙' : '✂️'} ${fmtMs(rt[a])}~${fmtMs(end(b))}<button data-i="${i}" title="빼기">×</button></span>`).join('');
      chips.querySelectorAll('button').forEach((b) => b.onclick = () => { pend.splice(+b.dataset.i, 1); show(); });
      row.querySelector('.e-run').textContent = keep ? (pend.length ? `💙 남기기(${pend.length}구간)` : '💙 남기기') : (pend.length ? `✂️ 지우기(${pend.length}구간)` : '✂️ 지우기');
      // 재생바 위에 담은 구간 표시(빨강/파랑)
      const sk = bar.querySelector('.seek'), tot = end(rt.length) || 1;
      sk.querySelectorAll('.vg-mark').forEach((x) => x.remove());
      pend.forEach(([a, b]) => { const m = document.createElement('div'); m.className = 'vg-mark'; m.style.left = (rt[a] / tot * 100) + '%'; m.style.width = Math.max(0.3, (end(b) - rt[a]) / tot * 100) + '%'; sk.insertBefore(m, sk.firstChild); });
    }
    v.addEventListener('timeupdate', () => show());          // 1초·5초 버튼·손잡이로 A·B 를 옮기면 재생 중에도 바로 반영
    v.addEventListener('loadedmetadata', () => show());
    // 한 프레임씩 — 옮긴 프레임을 화면에 띄워 바로 확인(A=지울 첫 프레임, B=다시 시작할 첫 프레임)
    row.querySelectorAll('.fn').forEach((b) => b.onclick = () => {
      if (!item._rt) return;
      const rt = item._rt, o = getOpt(item.key), { fa, fb } = cur(), step = +b.dataset.d;
      v.pause();
      if (b.dataset.k === 'a') { const i = Math.max(0, Math.min(fa + step, fb - 1)); o.loopA = rt[i]; setOpt(item.key, o); v.currentTime = rt[i] + 0.001; }
      else { const i = Math.max(fa + 1, Math.min(fb + step, rt.length)); o.loopB = i < rt.length ? rt[i] : v.duration; setOpt(item.key, o); v.currentTime = (i < rt.length ? rt[i] : rt[rt.length - 1]) + 0.001; }
      o.loopOn = false; setOpt(item.key, o); layoutSeek(); playhead(); show();
    });
    const pb = row.querySelector('.e-play');
    const syncPlay = () => { pb.textContent = v.paused ? '▶ 재생' : '⏸ 멈춤'; pb.classList.toggle('on', v.paused); };
    pb.onclick = () => { if (v.paused) v.play().catch(() => {}); else v.pause(); };
    // 재생 속도 — 고른 값을 기억해 다음 영상·다음 실행에도 그대로
    const RATE = 'vg:rate', rateBtns = row.querySelectorAll('.e-rate button');
    const setRate = (r) => { v.playbackRate = r; v.defaultPlaybackRate = r; rateBtns.forEach((b) => b.classList.toggle('on', +b.dataset.r === r)); try { localStorage.setItem(RATE, String(r)); } catch {} };
    rateBtns.forEach((b) => b.onclick = () => setRate(+b.dataset.r));
    let r0 = 1; try { r0 = +localStorage.getItem(RATE) || 1; } catch {}
    setRate([1, 1.5, 2].includes(r0) ? r0 : 1);
    v.addEventListener('loadedmetadata', () => { v.playbackRate = v.defaultPlaybackRate; });
    v.addEventListener('play', syncPlay); v.addEventListener('pause', syncPlay); syncPlay();
    row.querySelector('.e-park').onclick = () => {
      if (layout !== 'edit') { setHint('배열을 「편집 1+4」로 바꾸면 대기 칸을 쓸 수 있어요'); return; }
      const i = cells.slice(1, 5).findIndex((c) => !c);
      if (i < 0) { setHint('대기 칸 4개가 다 찼어요 — 🔗 대기 합치기를 하거나 하나를 비워 주세요'); return; }
      moveCell(0, i + 1);
    };
    // 담기: 지금 A~B 를 목록에 넣고 → A·B(반복 구간)는 풀고 → 담은 구간 바로 다음 프레임(B)부터 이어서 재생
    row.querySelector('.e-add').onclick = () => {
      if (!item._rt) return;
      const rt = item._rt, { fa, fb } = cur(); if (fb <= fa) return;
      pend.push([fa, fb]);
      // A(구간 시작)는 담은 구간 바로 다음 프레임으로 — 반복은 끈 채로(재생 위치와 같은 곳에서 다음 구간을 잡기 쉽게)
      // B 는 A 에서 10초 뒤 프레임(영상 끝을 넘으면 끝)
      const o = getOpt(item.key); delete o.loopB; o.loopOn = false;
      if (fb < rt.length) { o.loopA = rt[fb]; const ib = nearestIdx(rt, rt[fb] + 10); if (ib > fb && rt[fb] + 10 < rt[rt.length - 1]) o.loopB = rt[ib]; }
      else delete o.loopA;
      setOpt(item.key, o);
      try { v.currentTime = fb < rt.length ? rt[fb] + 0.001 : rt[rt.length - 1]; } catch {}
      layoutSeek(); playhead(); show();
      v.play().catch(() => {});
      setHint(`${keep ? '💙 남길' : '✂️ 자를'} 부분 ${pend.length}번째를 담았어요 (#${fa}~#${fb - 1}) — 구간 시작(A)·재생 위치를 #${Math.min(fb, rt.length - 1)} 로 옮겼어요`);
    };

    const runJob = (kind, body, label) => runJobOn(tile, kind, body, label);
    function refresh(j, it = item) {
      const oldKey = it.key;
      if (j.path && j.path !== it.path) {                 // 편집본은 'R_원래이름' 으로 저장된다 — 새 이름으로 다시 열기
        try { localStorage.removeItem('vg:cuts:' + it.path); } catch {}
        it.path = j.path; it.name = j.name || j.path.split('/').pop();
      }
      it.size = j.size; it.mtime = Math.floor(j.mtime * 1000); it.key = `${it.name}::${it.size}`;   // mtime 은 /api/stat 과 같이 내림
      it.url = `/media?path=${enc(it.path)}&t=${it.mtime}`; it._info = null; it._rt = null; it._cuts = []; saveCuts(it);
      const o = getOpt(oldKey); delete o.loopA; delete o.loopB; o.loopOn = false; delete o.pos; setOpt(it.key, o);
      saveSession(); render();
    }

    row.querySelector('.e-run').onclick = async () => {
      if (!item._rt) return;
      if (keep) return runKeep();
      const rt = item._rt, end = (i) => (i < rt.length ? rt[i] : rt[rt.length - 1] + (rt[1] - rt[0] || 1 / 30));
      const ranges = pend.length ? pend.slice() : [[cur().fa, cur().fb]];
      if (ranges.some(([a, b]) => b <= a)) return;
      const sec = ranges.reduce((n, [a, b]) => n + end(b) - rt[a], 0);
      const ok = await ask('✂️ 구간 지우기',
        `<b>${escapeHtml(item.name)}</b> 에서 ${ranges.length}구간 · <b>${sec.toFixed(3)}초</b>(${ranges.reduce((n, [a, b]) => n + b - a, 0)}프레임)를 지웁니다.<br>`
        + ranges.map(([a, b]) => `· ${fmtMs(rt[a])} ~ ${fmtMs(end(b))} (프레임 #${a}~#${b - 1})`).join('<br>')
        + `<br><br>프레임 단위로 정확히 자르기 위해 영상 전체를 다시 압축합니다(원본 비트레이트의 2배, 같은 코덱).<br>`
        + `완성본을 검사한 뒤 <b>원본은 맥 휴지통</b>으로 보내고 편집본은 <b>「R_원래이름」</b>으로 저장합니다. 휴지통에서 '되돌려 놓기'로 원본을 복구할 수 있어요.`,
        '지우고 바꿔 끼우기', true);
      if (!ok) return;
      try { const j = await runJob('cut', { path: item.path, ranges }, `✂️ ${escapeHtml(item.name)} 편집 중`); setHint(`✂️ ${j.result.removedSec.toFixed(3)}초를 지웠어요 → ${j.name || ''} (원본은 휴지통에)`); refresh(j); }
      catch (e) { if (e.cancelled) setHint('✋ ' + e.message); else await ask('⚠️ 실패', escapeHtml(e.message) + '<br><br>원본은 그대로 있어요.', '확인'); }
    };

    // B옵션: 담은 부분만 남기기 = 담은 구간의 '나머지'를 지우기(남는 부분은 원래 순서대로 이어짐)
    async function runKeep() {
      const rt = item._rt, n = rt.length, end = (i) => (i < n ? rt[i] : rt[n - 1] + (rt[1] - rt[0] || 1 / 30));
      const src = (pend.length ? pend.slice() : [[cur().fa, cur().fb]]).map(([a, b]) => [Math.max(0, a), Math.min(n, b)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
      const keeps = [];
      for (const [a, b] of src) { if (keeps.length && a <= keeps[keeps.length - 1][1]) keeps[keeps.length - 1][1] = Math.max(keeps[keeps.length - 1][1], b); else keeps.push([a, b]); }
      if (!keeps.length) return;
      const dels = []; let c = 0;
      for (const [a, b] of keeps) { if (a > c) dels.push([c, a]); c = b; }
      if (c < n) dels.push([c, n]);
      if (!dels.length) { await ask('💙 남기기', '남길 구간이 영상 전체라서 지울 부분이 없어요.', '확인'); return; }
      const ks = keeps.reduce((t, [a, b]) => t + end(b) - rt[a], 0), ds = dels.reduce((t, [a, b]) => t + end(b) - rt[a], 0);
      const ok = await ask('💙 담은 부분만 남기기',
        `<b>${escapeHtml(item.name)}</b> 에서 담은 <b>${keeps.length}구간 · ${ks.toFixed(3)}초</b>만 남기고, 나머지 ${dels.length}곳 · <b>${ds.toFixed(3)}초</b>(${dels.reduce((t, [a, b]) => t + b - a, 0)}프레임)를 지웁니다.<br>`
        + keeps.map(([a, b]) => `· 남김 ${fmtMs(rt[a])} ~ ${fmtMs(end(b))} (프레임 #${a}~#${b - 1})`).join('<br>')
        + `<br><br>남는 부분은 원래 순서대로 이어집니다. 영상 전체를 다시 압축하고(원본 비트레이트의 2배, 같은 코덱),<br>`
        + `완성본을 검사한 뒤 <b>원본은 맥 휴지통</b>으로 보내고 편집본은 <b>「R_원래이름」</b>으로 저장합니다.`,
        '남기고 바꿔 끼우기', true);
      if (!ok) return;
      try { const j = await runJob('cut', { path: item.path, ranges: dels }, `💙 ${escapeHtml(item.name)} 편집 중`); setHint(`💙 ${ks.toFixed(3)}초를 남기고 ${j.result.removedSec.toFixed(3)}초를 지웠어요 → ${j.name || ''} (원본은 휴지통에)`); refresh(j); }
      catch (e) { if (e.cancelled) setHint('✋ ' + e.message); else await ask('⚠️ 실패', escapeHtml(e.message) + '<br><br>원본은 그대로 있어요.', '확인'); }
    }

    row.querySelector('.e-join').onclick = async () => {
      if (!item._rt) return;
      // 편집 배열: 대기 중인 영상(앞서 고친 a 파일)에 지금 큰 화면 영상을 이어 붙이기
      const waits = layout === 'edit' ? cells.slice(1).filter((c) => c && c.path && c !== item) : [];
      if (waits.length) {
        const ovw = modal(`<div class="vg-head">➕ 덧붙이기</div>
          <div class="vg-msg">지금 큰 화면의 <b>${escapeHtml(item.name)}</b> 을(를) 대기 중인 영상에 붙여 한 파일로 만듭니다.<br>
          합친 결과는 <b>「R_대기 영상 이름」</b>으로 저장되고(그 원본은 맥 휴지통으로), ${escapeHtml(item.name)} 파일은 그대로 남아요.</div>
          <div class="vg-wl">${waits.map((w, i) => `<div class="w"><b>⏸ ${escapeHtml(w.name)}</b>
            <button class="vg-btn pri" data-w="${i}" data-at="-1">이 영상 뒤에 붙이기</button>
            <button class="vg-btn" data-w="${i}" data-at="0">이 영상 앞에 붙이기</button></div>`).join('')}</div>
          <div class="vg-foot"><button class="vg-btn" data-w="x">취소</button><button class="vg-btn" data-w="other">📁 다른 파일을 이 영상에 붙이기…</button></div>`);
        const pick = await new Promise((r) => ovw.querySelectorAll('[data-w]').forEach((b) => b.onclick = () => { ovw.remove(); r(b); }));
        if (pick.dataset.w === 'x') return;
        if (pick.dataset.w !== 'other') {
          const w = waits[+pick.dataset.w], at = +pick.dataset.at;
          try {
            const j = await runJob('join', { path: w.path, other: item.path, at }, `➕ ${escapeHtml(w.name)} ${at === 0 ? '앞' : '뒤'}에 붙이는 중`);
            cells = pad5([w, ...cells.filter((c) => c && c !== w && c !== item)]);   // 합친 영상이 큰 화면으로, 붙인 영상은 칸에서 뺌
            setHint(`➕ ${w.name} ${at === 0 ? '앞' : '뒤'}에 ${item.name} 을(를) 붙였어요 → ${j.name || ''} 이 큰 화면에(원본은 휴지통)`);
            refresh(j, w);
          } catch (e) { if (e.cancelled) setHint('✋ ' + e.message); else await ask('⚠️ 실패', escapeHtml(e.message) + '<br><br>원본은 그대로 있어요.', '확인'); }
          return;
        }
      }
      const other = await browse('pick'); if (!other) return;
      if (other.path === item.path) { await ask('⚠️', '같은 영상을 자기 자신에게 붙일 수는 없어요.', '확인'); return; }
      const rt = item._rt, here = nearestIdx(rt, v.currentTime);
      const ov = modal(`<div class="vg-head">➕ 덧붙이기</div>
        <div class="vg-msg"><b>${escapeHtml(other.name)}</b> 을(를) <b>${escapeHtml(item.name)}</b> 에 붙입니다.<br>
        붙이는 영상은 지금 영상의 해상도·프레임 수에 맞춰집니다. 완성본을 검사한 뒤 원본은 맥 휴지통으로 보내요.</div>
        <div class="vg-foot"><button class="vg-btn" data-p="x">취소</button>
          <button class="vg-btn pri" data-p="here">지금 화면 위치(${fmtMs(rt[here])}, #${here}) 앞에 끼우기</button>
          <button class="vg-btn pri" data-p="end">맨 뒤에 붙이기</button></div>`);
      const pos = await new Promise((r) => ov.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { ov.remove(); r(b.dataset.p); }));
      if (pos === 'x') return;
      try {
        const j = await runJob('join', { path: item.path, other: other.path, at: pos === 'end' ? -1 : here }, `➕ ${escapeHtml(item.name)} 에 붙이는 중`);
        setHint(`➕ ${other.name} 을(를) 붙였어요${j.result.refit ? ' (해상도·프레임 수를 맞춰 다시 압축)' : ''} → ${j.name || ''} (원본은 휴지통에)`); refresh(j);
      } catch (e) { if (e.cancelled) setHint('✋ ' + e.message); else await ask('⚠️ 실패', escapeHtml(e.message) + '<br><br>원본은 그대로 있어요.', '확인'); }
    };
  };
})();
