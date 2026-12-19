"""비디오 그리드 편집 엔진 — 맥의 ffmpeg 로 프레임 단위 정확한 '구간 삭제'와 '덧붙이기'.

정확도 원칙
  · 자르는 위치는 시간(초)이 아니라 '프레임 번호'로 받는다. 앱은 /api/frames 로 받은 프레임 시각 목록에서 고른다.
  · 영상: trim(start_frame/end_frame) 필터로 프레임 단위 정확 → 다시 압축(맥 하드웨어 인코더, 원본과 같은 코덱·원본 이상 비트레이트).
  · 소리: 잘린 프레임의 시각에 맞춰 atrim → 다시 압축(샘플 단위 정확).
  · 손실 없는 '스트림 복사'는 1~2초 간격 기준 장면에서만 잘려 오차가 생기므로 쓰지 않는다.
안전
  · 결과는 같은 폴더의 임시 파일로 만들고, 프레임 수·길이를 검사한 뒤에만 원본을 휴지통으로 보내고 바꿔 끼운다.
"""
import json, os, subprocess, shutil, time, re

FF, FP = shutil.which('ffmpeg') or '/opt/homebrew/bin/ffmpeg', shutil.which('ffprobe') or '/opt/homebrew/bin/ffprobe'

def run(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)

def probe(path):
    r = run([FP, '-v', 'error', '-show_streams', '-show_format', '-of', 'json', path])
    if r.returncode: raise RuntimeError('ffprobe 실패: ' + r.stderr[-300:])
    d = json.loads(r.stdout)
    v = next((s for s in d['streams'] if s['codec_type'] == 'video'), None)
    a = next((s for s in d['streams'] if s['codec_type'] == 'audio'), None)
    if not v: raise RuntimeError('영상 트랙이 없어요')
    return {'v': v, 'a': a, 'format': d['format']}

def frames(path):
    """영상 프레임의 표시 시각(초) 목록 — 표시 순서대로. 디코딩 없이 패킷만 읽어서 빠르다."""
    r = run([FP, '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', path])
    if r.returncode: raise RuntimeError('프레임 목록 실패: ' + r.stderr[-300:])
    ts = sorted(float(x.split(',')[0]) for x in r.stdout.split() if x and x.split(',')[0] not in ('', 'N/A'))
    return ts

def _rot90(s):
    return abs(int(float(next((sd.get('rotation', 0) for sd in s.get('side_data_list', []) if 'rotation' in sd), 0)))) % 180 == 90

def info(path):
    p = probe(path); ts = frames(path)
    v, a = p['v'], p['a']; W, H = v.get('width'), v.get('height')
    if _rot90(v): W, H = H, W                      # 폰 세로 영상 — 화면에 보이는 크기로
    return {'path': path, 'name': os.path.basename(path), 'size': os.path.getsize(path), 'frames': ts,
            'vcodec': v['codec_name'], 'w': W, 'h': H, 'pix': v.get('pix_fmt'),
            'acodec': a['codec_name'] if a else None, 'duration': float(p['format'].get('duration') or 0)}

def _vbitrate(p):
    v = p['v']; br = int(v.get('bit_rate') or 0)
    if not br:
        dur = float(p['format'].get('duration') or 1); br = int(int(p['format'].get('bit_rate') or 0) * 0.9) or int(os.path.getsize(p['format']['filename']) * 8 / dur)
    return br

def _venc(p, mult=2.0):
    """원본과 같은 코덱, 원본의 2배 비트레이트(측정: H.264 PSNR 47dB·아이폰 HEVC 38dB)로 맥 하드웨어 인코더 사용."""
    v = p['v']; br = max(int(_vbitrate(p) * mult), 2_000_000)
    ten = '10' in (v.get('pix_fmt') or '')
    if v['codec_name'] == 'hevc':
        args = ['-c:v', 'hevc_videotoolbox', '-tag:v', 'hvc1', '-pix_fmt', 'p010le' if ten else 'nv12']
    else:
        args = ['-c:v', 'h264_videotoolbox', '-pix_fmt', 'nv12', '-profile:v', 'high']
    args += ['-b:v', str(br), '-maxrate', str(int(br * 1.5)), '-bufsize', str(int(br * 2)), '-allow_sw', '1']
    for k, opt in (('color_primaries', '-color_primaries'), ('color_transfer', '-color_trc'), ('color_space', '-colorspace')):
        if v.get(k) and v[k] != 'unknown': args += [opt, v[k]]
    if (v.get('color_range') == 'pc') or (v.get('pix_fmt') or '').startswith('yuvj'): args += ['-color_range', 'pc']
    return args

def _aenc(p):
    a = p['a']
    if not a: return []
    if a['codec_name'].startswith('pcm'): return ['-c:a', a['codec_name']]
    br = max(int(a.get('bit_rate') or 0), 192000)
    return ['-c:a', 'aac', '-b:a', str(br)]

def _fps(v):
    n, d = (v.get('avg_frame_rate') or v.get('r_frame_rate') or '30/1').split('/')
    return float(n) / float(d or 1) if float(d or 1) else 30.0

class Cancelled(Exception):
    pass

def encode(cmd_inputs, filt, p, out, total_sec, progress=None):
    """ffmpeg 실행 + 진행률(0~1) 콜백. progress.ctl(dict)이 있으면 ctl['cancel'] 이 켜지는 즉시 ffmpeg 를 멈춘다."""
    ctl = getattr(progress, 'ctl', None)
    if ctl is not None and ctl.get('cancel'): raise Cancelled('취소했어요')
    cmd = [FF, '-hide_banner', '-y', *cmd_inputs, '-filter_complex', filt, '-map', '[v]']
    if p['a']: cmd += ['-map', '[a]']
    # 가변 프레임(폰 영상에 흔함)에서 프레임을 버리거나 복제하지 않도록 타임스탬프를 그대로 넘긴다
    cmd += ['-fps_mode', 'passthrough', *_venc(p), *_aenc(p), '-map_metadata', '0', '-movflags', '+faststart+use_metadata_tags', '-progress', 'pipe:1', '-nostats', out]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if ctl is not None: ctl['proc'] = proc
    for line in proc.stdout:
        m = re.match(r'out_time_us=(\d+)', line)
        if m and progress and total_sec: progress(min(0.99, int(m.group(1)) / 1e6 / total_sec))
    err = proc.stderr.read(); proc.wait()
    if ctl is not None:
        ctl.pop('proc', None)
        if ctl.get('cancel'): raise Cancelled('취소했어요')
    if proc.returncode: raise RuntimeError('ffmpeg 실패: ' + err[-600:])

def count_frames(path):
    r = run([FP, '-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', path])
    return int(r.stdout.strip() or 0)

def cut(path, ranges, out, progress=None):
    """지울 구간들(프레임 번호 [시작, 끝) 목록)을 한 번에 지운다 — 다시 압축은 한 번만(여러 번 나눠 자르면 화질이 거듭 깎인다)."""
    p = probe(path); ts = frames(path); n = len(ts)
    rs = sorted((int(a), int(b)) for a, b in ranges)
    for a, b in rs:
        if not (0 <= a < b <= n): raise ValueError('지울 구간이 잘못됐어요')
    merged = []
    for a, b in rs:
        if merged and a <= merged[-1][1]: merged[-1][1] = max(merged[-1][1], b)
        else: merged.append([a, b])
    keep, cur = [], 0                      # 남길 조각 [시작, 끝)
    for a, b in merged:
        if a > cur: keep.append((cur, a))
        cur = b
    if cur < n: keep.append((cur, n))
    if not keep: raise ValueError('영상 전체를 지울 수는 없어요')
    t0 = ts[0]; fr = 1 / max(_fps(p['v']), 1)
    tt = lambda i: (ts[i] - t0) if i < n else (ts[-1] - t0 + fr)
    f, lab = [], ''
    for k, (a, b) in enumerate(keep):
        f.append(f'[0:v]trim=start_frame={a}:end_frame={b},setpts=PTS-STARTPTS[v{k}]')
        if p['a']: f.append(f'[0:a]atrim=start={tt(a):.6f}:end={tt(b):.6f},asetpts=PTS-STARTPTS[a{k}]')
        lab += f'[v{k}]' + (f'[a{k}]' if p['a'] else '')
    f.append(lab + f'concat=n={len(keep)}:v=1:a={1 if p["a"] else 0}[v]' + ('[a]' if p['a'] else ''))
    kept = sum(b - a for a, b in keep)
    encode(['-i', path], ';'.join(f), p, out, kept * fr, progress)
    got = count_frames(out)
    if got != kept: raise RuntimeError(f'검사 실패: 프레임 {kept}개가 남아야 하는데 {got}개예요 — 원본은 그대로 두었어요')
    return {'kept': kept, 'removed': n - kept, 'removedSec': sum(tt(b) - tt(a) for a, b in merged)}

def join(path, other, at_frame, out, progress=None):
    """other 를 path 의 at_frame 번째 프레임 앞에 끼워 넣는다(at_frame = 프레임 수 → 맨 뒤). 형식은 path 에 맞춘다."""
    p = probe(path); q = probe(other); ts = frames(path); n = len(ts)
    if not (0 <= at_frame <= n): raise ValueError('끼워 넣을 위치가 잘못됐어요')
    v = p['v']; W, H = v['width'], v['height']; fps = _fps(v)
    # 회전 정보가 있는 폰 영상은 ffmpeg 가 디코딩할 때 바로 세워 준다 — 크기를 맞출 때 세운 뒤 크기 기준
    if _rot90(v): W, H = H, W
    t0 = ts[0]; tA = (ts[at_frame] - t0) if at_frame < n else None
    norm = f'scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={fps:.6f},format=yuv420p'
    f, segs = [], []
    if at_frame > 0:
        f.append(f'[0:v]trim=end_frame={at_frame},setpts=PTS-STARTPTS,format=yuv420p[va]'); segs.append(('[va]', '[aa]'))
        if p['a']: f.append(f'[0:a]atrim=end={tA:.6f},asetpts=PTS-STARTPTS[aa]' if tA is not None else '[0:a]asetpts=PTS-STARTPTS[aa]')
    f.append(f'[1:v]{norm},setpts=PTS-STARTPTS[vo]'); segs.append(('[vo]', '[ao]'))
    if p['a']:
        a = p['a']; sr = a.get('sample_rate', '48000'); lay = a.get('channel_layout') or ('stereo' if int(a.get('channels', 2)) >= 2 else 'mono')
        if q['a']: f.append(f'[1:a]aresample={sr},aformat=channel_layouts={lay},asetpts=PTS-STARTPTS[ao]')
        else: f.append(f'anullsrc=r={sr}:cl={lay},atrim=duration={float(q["format"]["duration"]):.6f}[ao]')
    if at_frame < n:
        f.append(f'[0:v]trim=start_frame={at_frame},setpts=PTS-STARTPTS,format=yuv420p[vb]'); segs.append(('[vb]', '[ab]'))
        if p['a']: f.append(f'[0:a]atrim=start={tA:.6f},asetpts=PTS-STARTPTS[ab]')
    if p['a']:
        for i, (sv, sa) in enumerate(segs):   # 각 조각의 오디오 포맷을 맞춘다
            f.append(f'{sa}aresample={p["a"].get("sample_rate","48000")}[x{i}]')
        f.append(''.join(f'{sv}[x{i}]' for i, (sv, sa) in enumerate(segs)) + f'concat=n={len(segs)}:v=1:a=1[v][a]')
    else:
        f.append(''.join(sv for sv, sa in segs) + f'concat=n={len(segs)}:v=1:a=0[v]')
    m = len(frames(other))
    total = n / max(fps, 1) + float(q['format']['duration'])
    encode(['-i', path, '-i', other], ';'.join(f), p, out, total, progress)
    got = count_frames(out)
    same_fps = abs(_fps(q['v']) - fps) < 0.05
    if (same_fps and abs(got - (n + m)) > 1) or got < n:
        raise RuntimeError(f'검사 실패: 프레임 수가 맞지 않아요({got}) — 원본은 그대로 두었어요')
    return {'frames': got, 'base': n, 'otherFrames': m, 'refit': not same_fps}

def concat(paths, out, progress=None):
    """여러 영상을 순서대로 이어 붙여 새 파일 하나로. 형식(크기·프레임률·소리)은 첫 영상에 맞춘다. 원본은 건드리지 않는다."""
    if len(paths) < 2: raise ValueError('합칠 영상이 2개 이상이어야 해요')
    ps = [probe(x) for x in paths]; p = ps[0]; v = p['v']
    W, H = v['width'], v['height']; fps = _fps(v)
    if _rot90(v): W, H = H, W
    fmt = 'yuv420p10le' if '10' in (v.get('pix_fmt') or '') else 'yuv420p'
    ns = [len(frames(x)) for x in paths]
    norm = f'scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={fps:.6f}'
    f, lab = [], ''
    a0 = p['a']
    if a0: sr = a0.get('sample_rate', '48000'); lay = a0.get('channel_layout') or ('stereo' if int(a0.get('channels', 2)) >= 2 else 'mono')
    for i, q in enumerate(ps):
        f.append(f'[{i}:v]' + ('' if i == 0 else norm + ',') + f'format={fmt},setpts=PTS-STARTPTS[v{i}]')
        if a0:
            if q['a']: f.append(f'[{i}:a]aresample={sr},aformat=channel_layouts={lay},asetpts=PTS-STARTPTS[a{i}]')
            else: f.append(f'anullsrc=r={sr}:cl={lay},atrim=duration={float(q["format"]["duration"]):.6f}[a{i}]')
        lab += f'[v{i}]' + (f'[a{i}]' if a0 else '')
    f.append(lab + f'concat=n={len(ps)}:v=1:a={1 if a0 else 0}[v]' + ('[a]' if a0 else ''))
    total = sum(float(q['format'].get('duration') or 0) for q in ps)
    ins = [y for x in paths for y in ('-i', x)]
    encode(ins, ';'.join(f), p, out, total, progress)
    got = count_frames(out)
    same = all(abs(_fps(q['v']) - fps) < 0.05 for q in ps)
    want = sum(ns)
    if (same and abs(got - want) > len(ps)) or got < ns[0]:
        raise RuntimeError(f'검사 실패: 프레임 {want}개가 되어야 하는데 {got}개예요 — 만든 파일은 지웠어요')
    return {'frames': got, 'parts': ns, 'refit': not same}

def merged_name(first):
    d, b = os.path.split(first); stem, ext = os.path.splitext(b)
    ext = ext if ext.lower() in ('.mp4', '.mov', '.m4v') else '.mp4'
    if not stem.startswith('R_'): stem = 'R_' + stem          # 합본도 편집본이라 R_
    base = os.path.join(d, f'{stem}_합본_{time.strftime("%Y%m%d-%H%M")}')
    out, k = base + ext, 2
    while os.path.exists(out): out = f'{base}-{k}{ext}'; k += 1
    return out

def trash(path):
    """맥 휴지통으로 보낸다 — 휴지통에서 '되돌려 놓기'로 원래 자리에 복구할 수 있다.
    맥 기본 명령 /usr/bin/trash 를 먼저 쓰고(Finder 가 바쁠 때 멈추지 않음), 없거나 실패하면 Finder 에 부탁한다."""
    errs = []
    if os.path.exists('/usr/bin/trash'):
        try:
            r = subprocess.run(['/usr/bin/trash', path], capture_output=True, text=True, timeout=60)
            if r.returncode == 0 and not os.path.exists(path): return
            errs.append((r.stderr or r.stdout or '').strip()[-200:])
        except subprocess.TimeoutExpired: errs.append('trash 시간 초과')
    esc = path.replace('\\', '\\\\').replace('"', '\\"')
    try:
        r = subprocess.run(['osascript', '-e', f'with timeout of 300 seconds\ntell application "Finder" to delete (POSIX file "{esc}" as alias)\nend timeout'], capture_output=True, text=True, timeout=320)
        if r.returncode == 0 and not os.path.exists(path): return
        errs.append(r.stderr[-200:])
    except subprocess.TimeoutExpired: errs.append('Finder 시간 초과')
    raise RuntimeError('휴지통으로 못 보냈어요: ' + ' / '.join(e for e in errs if e))

def r_name(path):
    """편집본 이름 — 원래 이름 앞에 'R_'(이미 R_ 로 시작하면 그대로). 같은 이름의 다른 파일이 있으면 'R_이름 (2)'."""
    d, b = os.path.split(path)
    if b.startswith('R_'): return path
    stem, ext = os.path.splitext('R_' + b)
    out, k = os.path.join(d, stem + ext), 2
    while os.path.exists(out): out = os.path.join(d, f'{stem} ({k}){ext}'); k += 1
    return out

def replace_with(path, tmp):
    """원본을 휴지통으로 보내고 tmp 를 'R_원래이름' 으로 둔다(2026-12-19 사용자 요청). 원본 날짜(수정 시각)는 그대로. 돌려주는 것: 새 경로."""
    st = os.stat(path)
    new = r_name(path)
    trash(path)
    os.replace(tmp, new)
    os.utime(new, (st.st_atime, st.st_mtime))
    return new

def tmp_for(path):
    d, b = os.path.split(path); stem, ext = os.path.splitext(b)
    return os.path.join(d, f'.vg-편집중-{int(time.time())}-{stem}{ext.lower() if ext.lower() in (".mp4", ".mov", ".m4v") else ".mp4"}')
