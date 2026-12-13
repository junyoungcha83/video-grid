// 비디오 그리드 — 맥 편집 기능(127.0.0.1:8003 에서만 붙는다). 처리는 helper/vg_helper.py + vg_edit.py(ffmpeg).
//  · 💽 맥 파일: 외장하드·맥 폴더를 경로로 열기(큰 파일도 메모리에 올리지 않고 바로 재생)
//  · 칸 아래 ✂️ 줄: A·B 를 '프레임' 단위로 맞추고(◀1프레임·1프레임▶), 지울 구간을 담아 한 번에 지우기
//  · ➕ 덧붙이기: 다른 영상을 맨 뒤에 / 지금 화면 위치에 끼워 넣기
//  · 결과는 검사를 통과해야만 원본을 휴지통으로 보내고 같은 이름으로 바꿔 끼운다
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
  .editrow .chip{background:#7f1d1d;color:#fecaca;border-radius:6px;padding:1px 6px;display:inline-flex;gap:4px;align-items:center}
  .editrow .chip button{background:none;border:0;color:#fecaca;cursor:pointer;padding:0}
  .vg-prog{position:absolute;inset:0;background:rgba(0,0,0,.72);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:#fff;z-index:50;font-weight:700;text-align:center;padding:10px}
  .vg-prog .bar{width:70%;height:8px;background:#334155;border-radius:4px;overflow:hidden}
  .vg-prog .bar i{display:block;height:100%;background:#22c55e;width:0}
  `;
  document.head.appendChild(css);

  const modal = (html) => { const ov = document.createElement('div'); ov.className = 'vg-ov'; ov.innerHTML = `<div class="vg-box">${html}</div>`; document.body.appendChild(ov); return ov; };
  // 확인 창(브라우저 confirm 대신)
  const ask = (title, msg, okLabel, danger) => new Promise((res) => {
    const ov = modal(`<div class="vg-head">${title}</div><div class="vg-msg">${msg}</div>
      <div class="vg-foot"><button class="vg-btn" data-r="0">취소</button><button class="vg-btn ${danger ? 'red' : 'pri'}" data-r="1">${okLabel}</button></div>`);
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

  // 상단바에 💽 버튼
  const btn = document.createElement('button'); btn.className = 'btn'; btn.textContent = '💽 맥 파일'; btn.title = '맥·외장하드의 영상을 열기 — 편집(✂️ 구간 삭제·➕ 덧붙이기) 가능';
  document.getElementById('btnFolder').before(btn);
  btn.onclick = async () => {
    const picked = await browse('open'); if (!picked || !picked.length) return;
    currentSource = 'path'; try { setActiveSlot(null); } catch {}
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
    row.innerHTML = `<span class="fx">A <button class="ic fn" data-k="a" data-d="-1" title="지울 첫 프레임을 한 프레임 앞으로">◀1프레임</button><button class="ic fn" data-k="a" data-d="1" title="한 프레임 뒤로">1프레임▶</button></span>
      <span class="fx">B <button class="ic fn" data-k="b" data-d="-1" title="남길 첫 프레임을 한 프레임 앞으로">◀1프레임</button><button class="ic fn" data-k="b" data-d="1" title="한 프레임 뒤로">1프레임▶</button></span>
      <span class="fl">불러오는 중…</span><span class="grow"></span>
      <button class="ic e-add" title="지금 A~B 를 지울 구간 목록에 담기">✂️ 담기</button>
      <button class="ic e-run" title="담은 구간(없으면 지금 A~B)을 지우고 원본을 바꿔 끼우기">✂️ 지우기</button>
      <button class="ic e-join" title="다른 영상을 덧붙이기">➕ 덧붙이기</button>
      <span class="chips"></span>`;
    bar.insertBefore(row, bar.querySelector('.btnrow'));
    row.addEventListener('click', (e) => e.stopPropagation());
    const fl = row.querySelector('.fl'), chips = row.querySelector('.chips');
    const pend = (item._cuts ||= []);   // 담은 구간 [[fa,fb]] — 프레임 번호
    let inf = null;
    frameInfo(item).then((d) => { inf = d; item._rt = relTimes(d); show(); layoutSeek(); })
      .catch((e) => { fl.textContent = '⚠️ ' + e.message; });

    const cur = () => { const { A, B } = ab(); const rt = item._rt; return { fa: nearestIdx(rt, A), fb: B >= (v.duration || 0) - 1e-3 ? rt.length : nearestIdx(rt, B) }; };
    function show() {
      if (!item._rt) return;
      const { fa, fb } = cur(), rt = item._rt, end = (i) => (i < rt.length ? rt[i] : rt[rt.length - 1] + (rt[1] - rt[0] || 1 / 30));
      fl.innerHTML = `지울 구간 <b>#${fa} ~ #${fb - 1}</b> (${fb - fa}프레임 · ${(end(fb) - rt[fa]).toFixed(3)}초) · ${inf.vcodec.toUpperCase()} ${inf.w}×${inf.h}`;
      chips.innerHTML = pend.map(([a, b], i) => `<span class="chip">✂️ ${fmtMs(rt[a])}~${fmtMs(end(b))}<button data-i="${i}" title="빼기">×</button></span>`).join('');
      chips.querySelectorAll('button').forEach((b) => b.onclick = () => { pend.splice(+b.dataset.i, 1); show(); });
      row.querySelector('.e-run').textContent = pend.length ? `✂️ 지우기(${pend.length}구간)` : '✂️ 지우기';
    }
    v.addEventListener('timeupdate', () => { if (item._rt && !v.paused) return; show(); });
    // 한 프레임씩 — 옮긴 프레임을 화면에 띄워 바로 확인(A=지울 첫 프레임, B=다시 시작할 첫 프레임)
    row.querySelectorAll('.fn').forEach((b) => b.onclick = () => {
      if (!item._rt) return;
      const rt = item._rt, o = getOpt(item.key), { fa, fb } = cur(), step = +b.dataset.d;
      v.pause();
      if (b.dataset.k === 'a') { const i = Math.max(0, Math.min(fa + step, fb - 1)); o.loopA = rt[i]; setOpt(item.key, o); v.currentTime = rt[i] + 0.001; }
      else { const i = Math.max(fa + 1, Math.min(fb + step, rt.length)); o.loopB = i < rt.length ? rt[i] : v.duration; setOpt(item.key, o); v.currentTime = (i < rt.length ? rt[i] : rt[rt.length - 1]) + 0.001; }
      o.loopOn = false; setOpt(item.key, o); layoutSeek(); playhead(); show();
    });
    row.querySelector('.e-add').onclick = () => { if (!item._rt) return; const { fa, fb } = cur(); if (fb > fa) { pend.push([fa, fb]); show(); } };

    // 진행 표시 + 작업 기다리기
    async function runJob(kind, body, label) {
      const pg = document.createElement('div'); pg.className = 'vg-prog';
      pg.innerHTML = `<div>${label}</div><div class="bar"><i></i></div><div class="pm">시작…</div>`;
      tile.appendChild(pg); v.pause();
      try {
        const { id } = await api('/api/' + kind, body);
        for (;;) {
          await new Promise((r) => setTimeout(r, 700));
          const j = await api('/api/job?id=' + id);
          pg.querySelector('i').style.width = Math.round((j.progress || 0) * 100) + '%';
          pg.querySelector('.pm').textContent = j.msg + (j.state === 'running' ? ` · ${Math.round((j.progress || 0) * 100)}%` : '');
          if (j.state === 'error') throw new Error(j.msg);
          if (j.state === 'done') return j;
        }
      } finally { pg.remove(); }
    }
    function refresh(j) {
      const oldKey = item.key;
      item.size = j.size; item.mtime = Math.round(j.mtime * 1000); item.key = `${item.name}::${item.size}`;
      item.url = `/media?path=${enc(item.path)}&t=${item.mtime}`; item._info = null; item._rt = null; item._cuts = [];
      const o = getOpt(oldKey); delete o.loopA; delete o.loopB; o.loopOn = false; delete o.pos; setOpt(item.key, o);
      saveSession(); render();
    }

    row.querySelector('.e-run').onclick = async () => {
      if (!item._rt) return;
      const rt = item._rt, end = (i) => (i < rt.length ? rt[i] : rt[rt.length - 1] + (rt[1] - rt[0] || 1 / 30));
      const ranges = pend.length ? pend.slice() : [[cur().fa, cur().fb]];
      if (ranges.some(([a, b]) => b <= a)) return;
      const sec = ranges.reduce((n, [a, b]) => n + end(b) - rt[a], 0);
      const ok = await ask('✂️ 구간 지우기',
        `<b>${escapeHtml(item.name)}</b> 에서 ${ranges.length}구간 · <b>${sec.toFixed(3)}초</b>(${ranges.reduce((n, [a, b]) => n + b - a, 0)}프레임)를 지웁니다.<br>`
        + ranges.map(([a, b]) => `· ${fmtMs(rt[a])} ~ ${fmtMs(end(b))} (프레임 #${a}~#${b - 1})`).join('<br>')
        + `<br><br>프레임 단위로 정확히 자르기 위해 영상 전체를 다시 압축합니다(원본 비트레이트의 2배, 같은 코덱).<br>`
        + `완성본을 검사한 뒤 <b>원본은 맥 휴지통</b>으로 보내고 같은 이름으로 바꿔 끼웁니다. 휴지통에서 '되돌려 놓기'로 복구할 수 있어요.`,
        '지우고 바꿔 끼우기', true);
      if (!ok) return;
      try { const j = await runJob('cut', { path: item.path, ranges }, `✂️ ${escapeHtml(item.name)} 편집 중`); setHint(`✂️ ${j.result.removedSec.toFixed(3)}초를 지웠어요 — 원본은 휴지통에`); refresh(j); }
      catch (e) { await ask('⚠️ 실패', escapeHtml(e.message) + '<br><br>원본은 그대로 있어요.', '확인'); }
    };

    row.querySelector('.e-join').onclick = async () => {
      if (!item._rt) return;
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
        setHint(`➕ ${other.name} 을(를) 붙였어요${j.result.refit ? ' (해상도·프레임 수를 맞춰 다시 압축)' : ''} — 원본은 휴지통에`); refresh(j);
      } catch (e) { await ask('⚠️ 실패', escapeHtml(e.message) + '<br><br>원본은 그대로 있어요.', '확인'); }
    };
  };
})();
