#!/usr/bin/env python3
"""비디오 그리드 맥 편집 도우미 — http://127.0.0.1:8003/

  · 비디오 그리드 앱을 이 주소로 띄우고(같은 출처), 맥 파일(외장하드 포함)을 경로로 열고 재생(Range)한다.
  · ✂️ 구간 삭제 / ➕ 덧붙이기를 맥의 ffmpeg 로 처리(vg_edit.py) → 검사 통과하면 원본을 휴지통으로 보내고 같은 이름으로 바꿔 끼운다.
  · 127.0.0.1 에만 열리고, 다른 웹사이트가 이 도우미를 부르지 못하게 Origin·전용 헤더를 확인한다.
실행: python3 helper/vg_helper.py  (독의 '비디오 그리드 편집' 앱이 대신 실행)
"""
import json, mimetypes, os, re, sys, threading, time, traceback, uuid, urllib.parse
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import vg_edit as E

PORT = int(os.environ.get('VG_PORT', 8003))           # 시험은 다른 포트로(쓰고 있는 도우미를 건드리지 않게)
APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOME = os.path.expanduser('~')
ROOTS = ['/Volumes', HOME]                         # 이 아래만 열람·편집 허용
VIDEO_RE = re.compile(r'\.(mp4|m4v|mov)$', re.I)    # 편집 가능한 형식(재생은 브라우저가 되는 것만)
ORIGINS = {f'http://127.0.0.1:{PORT}', f'http://localhost:{PORT}'}
JOBS = {}
CTL = {}                                            # 작업별 취소 신호·ffmpeg 프로세스(화면에 안 보냄)
LOCK = threading.Lock()                             # 한 번에 한 작업만(같은 파일을 동시에 고치지 않도록)

def allowed(p):
    p = os.path.realpath(p)
    return any(p == r or p.startswith(r.rstrip('/') + '/') for r in ROOTS)

class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw): super().__init__(*a, directory=APP_DIR, **kw)
    def log_message(self, *a): pass
    def end_headers(self):
        # 앱 파일(app.js·styles.css 등)을 브라우저가 옛것으로 재사용하지 않게 — 고친 화면이 바로 보이도록
        if not any(h.lower().startswith(b'cache-control') for h in getattr(self, '_headers_buffer', [])):
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def _json(self, obj, code=200):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code); self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(b))); self.send_header('Cache-Control', 'no-store'); self.end_headers(); self.wfile.write(b)

    def _guard(self, write=False):
        o = self.headers.get('Origin')
        if o and o not in ORIGINS: self._json({'error': 'forbidden_origin'}, 403); return False
        if write and self.headers.get('X-VG') != '1': self._json({'error': 'missing_header'}, 403); return False
        return True

    def do_GET(self):
        u = urllib.parse.urlparse(self.path); q = urllib.parse.parse_qs(u.query)
        if u.path == '/api/hello':
            return self._json({'ok': True, 'ffmpeg': os.path.exists(E.FF), 'home': HOME})
        if u.path == '/api/ls':
            if not self._guard(): return
            return self._ls(q.get('dir', [''])[0])
        if u.path == '/api/info':
            if not self._guard(): return
            p = q.get('path', [''])[0]
            if not allowed(p) or not os.path.isfile(p): return self._json({'error': '파일이 없어요'}, 404)
            try: return self._json(E.info(p))
            except Exception as e: return self._json({'error': str(e)}, 500)
        if u.path == '/api/stat':
            if not self._guard(): return
            out = []
            for p in q.get('path', []):
                if allowed(p) and os.path.isfile(p): st = os.stat(p); out.append({'path': p, 'name': os.path.basename(p), 'size': st.st_size, 'mtime': int(st.st_mtime * 1000)})
            return self._json({'files': out})
        if u.path == '/api/job':
            j = JOBS.get(q.get('id', [''])[0]); return self._json(j or {'error': 'no_job'}, 200 if j else 404)
        if u.path == '/media':
            return self._media(q.get('path', [''])[0])
        return super().do_GET()

    def do_POST(self):
        if not self._guard(write=True): return
        u = urllib.parse.urlparse(self.path)
        n = int(self.headers.get('Content-Length') or 0)
        try: body = json.loads(self.rfile.read(n) or b'{}')
        except Exception: return self._json({'error': 'bad_json'}, 400)
        if not isinstance(body, dict): return self._json({'error': 'bad_json'}, 400)
        if u.path == '/api/cancel':
            jid = str(body.get('id', '')); c = CTL.get(jid); j = JOBS.get(jid)
            if not c or not j: return self._json({'error': 'no_job'}, 404)
            if c.get('replacing'): return self._json({'error': '이미 바꿔 끼우는 중이라 취소할 수 없어요(곧 끝나요)'}, 409)
            c['cancel'] = True
            pr = c.get('proc')
            if pr and pr.poll() is None:
                try: pr.terminate()
                except Exception: pass
            j['msg'] = '취소하는 중…'
            return self._json({'ok': True})
        if u.path == '/api/concat':
            ps = body.get('paths') or []
            if not isinstance(ps, list) or not (2 <= len(ps) <= 8): return self._json({'error': '합칠 영상은 2~8개'}, 400)
            for x in ps:
                if not isinstance(x, str) or not allowed(x) or not os.path.isfile(x): return self._json({'error': '파일이 없어요: ' + str(x)}, 404)
                if not VIDEO_RE.search(x): return self._json({'error': 'MP4·MOV 만 합칠 수 있어요'}, 400)
            jid = uuid.uuid4().hex[:10]
            JOBS[jid] = {'id': jid, 'state': 'queued', 'progress': 0, 'msg': '기다리는 중'}; CTL[jid] = {}
            threading.Thread(target=self._run_concat, args=(jid, ps), daemon=True).start()
            return self._json({'id': jid})
        if u.path in ('/api/cut', '/api/join'):
            p = body.get('path', '')
            if not allowed(p) or not os.path.isfile(p): return self._json({'error': '파일이 없어요'}, 404)
            if not VIDEO_RE.search(p): return self._json({'error': 'MP4·MOV 만 편집할 수 있어요'}, 400)
            if u.path == '/api/join':
                o = body.get('other', '')
                if not allowed(o) or not os.path.isfile(o): return self._json({'error': '덧붙일 파일이 없어요'}, 404)
            jid = uuid.uuid4().hex[:10]
            JOBS[jid] = {'id': jid, 'state': 'queued', 'progress': 0, 'msg': '기다리는 중'}; CTL[jid] = {}
            threading.Thread(target=self._run, args=(jid, u.path, body), daemon=True).start()
            return self._json({'id': jid})
        return self._json({'error': 'not_found'}, 404)

    @staticmethod
    def _run(jid, kind, body):
        j = JOBS[jid]; c = CTL[jid]; p = body['path']; tmp = E.tmp_for(p)
        def prog(x): j['progress'] = round(x, 3)
        prog.ctl = c
        with LOCK:
            try:
                if c.get('cancel'): raise E.Cancelled('취소했어요')
                j.update(state='running', msg='처리 중 (맥 하드웨어 인코더)')
                if kind == '/api/cut': r = E.cut(p, body.get('ranges') or [], tmp, prog)
                else: r = E.join(p, body['other'], int(body.get('at', -1)) if int(body.get('at', -1)) >= 0 else len(E.frames(p)), tmp, prog)
                if c.get('cancel'): raise E.Cancelled('취소했어요')
                c['replacing'] = True                    # 여기부터는 취소 불가(원본 교체 중)
                j.update(msg='검사 통과 — 원본을 휴지통으로 보내고 바꿔 끼우는 중', progress=0.995)
                newp = E.replace_with(p, tmp)          # 편집본은 'R_원래이름'
                j.update(state='done', progress=1, msg='완료', result=r, path=newp, name=os.path.basename(newp), size=os.path.getsize(newp), mtime=os.path.getmtime(newp))
            except Exception as e:
                try:
                    if os.path.exists(tmp): os.remove(tmp)
                except Exception: pass
                if isinstance(e, E.Cancelled): j.update(state='cancelled', msg='취소했어요 — 원본은 그대로예요')
                else: j.update(state='error', msg=str(e)); traceback.print_exc()

    @staticmethod
    def _run_concat(jid, ps):
        j = JOBS[jid]; c = CTL[jid]; out = E.merged_name(ps[0]); tmp = E.tmp_for(out)
        def prog(x): j['progress'] = round(x, 3)
        prog.ctl = c
        with LOCK:
            try:
                if c.get('cancel'): raise E.Cancelled('취소했어요')
                j.update(state='running', msg=f'{len(ps)}개 합치는 중 (맥 하드웨어 인코더)')
                r = E.concat(ps, tmp, prog)
                if c.get('cancel'): raise E.Cancelled('취소했어요')
                c['replacing'] = True
                os.replace(tmp, out)                     # 새 파일 — 원본들은 그대로
                st = os.stat(out)
                j.update(state='done', progress=1, msg='완료', result=r, out={'path': out, 'name': os.path.basename(out), 'size': st.st_size, 'mtime': int(st.st_mtime * 1000)})
            except Exception as e:
                try:
                    if os.path.exists(tmp): os.remove(tmp)
                except Exception: pass
                if isinstance(e, E.Cancelled): j.update(state='cancelled', msg='취소했어요 — 원본은 그대로예요')
                else: j.update(state='error', msg=str(e)); traceback.print_exc()

    def _ls(self, d):
        if not d:
            vols = [{'name': n, 'path': os.path.join('/Volumes', n)} for n in sorted(os.listdir('/Volumes')) if not n.startswith('.') and n != 'Macintosh HD']
            homes = [{'name': n, 'path': os.path.join(HOME, n)} for n in ('Movies', 'Desktop', 'Downloads', 'Documents') if os.path.isdir(os.path.join(HOME, n))]
            return self._json({'dir': '', 'parent': None, 'dirs': vols + homes, 'files': [], 'top': True})
        if not allowed(d) or not os.path.isdir(d): return self._json({'error': '폴더를 열 수 없어요'}, 404)
        dirs, files = [], []
        try:
            for n in sorted(os.listdir(d), key=lambda s: s.lower()):
                if n.startswith('.'): continue
                fp = os.path.join(d, n)
                if os.path.isdir(fp): dirs.append({'name': n, 'path': fp})
                elif VIDEO_RE.search(n):
                    st = os.stat(fp); files.append({'name': n, 'path': fp, 'size': st.st_size, 'mtime': int(st.st_mtime * 1000)})
        except PermissionError:
            return self._json({'error': '이 폴더는 권한이 없어요(맥 설정 > 개인정보 보호 > 파일 및 폴더 접근 확인)'}, 403)
        par = os.path.dirname(d.rstrip('/'))
        return self._json({'dir': d, 'parent': par if allowed(par) and par not in ('/', '/Volumes') else '', 'dirs': dirs, 'files': files})

    def _media(self, p):
        if not allowed(p) or not os.path.isfile(p): self.send_error(404); return
        size = os.path.getsize(p); ctype = 'video/mp4' if not p.lower().endswith('.mov') else 'video/quicktime'
        rng = self.headers.get('Range'); start, end = 0, size - 1
        m = re.match(r'bytes=(\d*)-(\d*)', rng or '')
        if m:
            if m.group(1): start = int(m.group(1))
            if m.group(2): end = min(int(m.group(2)), size - 1)
            elif not m.group(1): start = max(0, size - int(m.group(2) or 0))
            self.send_response(206); self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        else: self.send_response(200)
        self.send_header('Content-Type', ctype); self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(end - start + 1)); self.send_header('Cache-Control', 'no-store'); self.end_headers()
        try:
            with open(p, 'rb') as f:
                f.seek(start); left = end - start + 1
                while left > 0:
                    b = f.read(min(1 << 20, left))
                    if not b: break
                    self.wfile.write(b); left -= len(b)
        except (BrokenPipeError, ConnectionResetError): pass

if __name__ == '__main__':
    srv = ThreadingHTTPServer(('127.0.0.1', PORT), H)
    print(f'비디오 그리드 편집 도우미: http://127.0.0.1:{PORT}/', flush=True)
    srv.serve_forever()
