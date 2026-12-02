/* =====================================================================
 *  리듬미러 결과 화면  -  result.js
 * =====================================================================
 *
 *  연습 화면(rhythmmirror.js)이 메트로놈 [정지] 또는 [결과 보기] 때 브라우저에 저장한
 *  "가장 최근 연습"(localStorage 의 rm_lastPractice)을 읽어서 보여 준다.
 *
 *  저장된 연습의 모양
 *    { startedAt, endedAt, bpm, subdiv, tol, full, strMin, strMax, calibrated,
 *      hits: [ { n, at(초), err(ms 또는 null), str(%), sum, zone, x, y, sat }, ... ] }
 *
 *  보여 주는 것
 *   1. 한눈에 보기 : 타격 수, 시간, 박자 정확도, 알맞은 세기 비율, 가장 많이 친 곳
 *   2. 박자        : 평균 오차 / 흔들림 / 허용 오차 안 비율, 타격별 오차 그래프, 오차 분포
 *   3. 세기        : 평균 / 고르기 / 알맞은 범위 안 비율, 타격별 세기 그래프
 *   4. 타점 분포   : 패드 위 모든 타점, 구역별 타격 수
 *   5. 표          : 타격별 기록
 * ===================================================================== */

'use strict';

const $ = id => document.getElementById(id);
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const ZONES = ['center', 'top', 'right', 'bottom', 'left'];
const ZNAME = { center: '중앙', top: '위', right: '오른쪽', bottom: '아래', left: '왼쪽' };
const SENSOR_POS = [[0, -1], [1, 0], [0, 1], [-1, 0], [0, 0]];   // 연습 화면과 같은 센서 자리

/** 저장된 연습 불러오기 (없거나 깨졌으면 null) */
function loadPractice() {
  try {
    const v = JSON.parse(localStorage.getItem('rm_lastPractice'));
    return v && Array.isArray(v.hits) && v.hits.length ? v : null;
  } catch (e) {
    return null;
  }
}

const P = loadPractice();

/* ---------------------------------------------------------------------
 *  계산 도우미
 * --------------------------------------------------------------------- */
const sum = a => a.reduce((s, v) => s + v, 0);
const mean = a => (a.length ? sum(a) / a.length : NaN);
const sd = a => {
  const m = mean(a);
  return a.length ? Math.sqrt(sum(a.map(v => (v - m) * (v - m))) / a.length) : NaN;
};
const pct = (n, d) => (d ? Math.round(n / d * 100) : 0);
const signed = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Math.round(v));

/** 비율에 따른 짧은 평가 */
function grade(p) {
  return p >= 80 ? '아주 좋아요' : p >= 60 ? '좋아요' : p >= 40 ? '조금 더 연습해 봐요' : '천천히 다시 해 봐요';
}

/** 박자 오차 v(ms)의 판정: 'ok' | 'early' | 'late' */
const timingClass = v => (Math.abs(v) <= P.tol ? 'ok' : v < 0 ? 'early' : 'late');
/** 세기 v(%)의 판정: 'ok' | 'weak' | 'strong' */
const strengthClass = v => (v < P.strMin ? 'weak' : v > P.strMax ? 'strong' : 'ok');

/** 판정별 색 (연습 화면과 같은 색 체계) */
const TCOL = { ok: '--ok', early: '--early', late: '--late' };
const SCOL = { ok: '--ok', weak: '--late', strong: '--early' };


/* =====================================================================
 *  1. 숫자 계산과 글 채우기
 * ===================================================================== */
function fillText() {
  const hits = P.hits;
  const timed = hits.filter(h => h.err !== null);
  const errs = timed.map(h => h.err);
  const strs = hits.map(h => h.str);

  // ---- 상단 정보 ----
  const d = new Date(P.startedAt);
  const two = n => String(n).padStart(2, '0');
  $('chipInfo').textContent =
    `${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())} · ${P.bpm} BPM · ` +
    (P.subdiv === 2 ? '8분음표' : '4분음표') + ` · 허용 ±${P.tol}ms`;

  const secs = Math.max(0, Math.round(((P.endedAt || P.startedAt) - P.startedAt) / 1000));
  $('sumHits').textContent = hits.length + '번';
  $('sumTime').textContent = secs >= 60 ? `${Math.floor(secs / 60)}분 ${secs % 60}초` : `${secs}초`;

  // ---- 박자 ----
  const tCount = { ok: 0, early: 0, late: 0 };
  for (const v of errs) tCount[timingClass(v)]++;
  const tOk = pct(tCount.ok, errs.length);
  const tMean = mean(errs), tSd = sd(errs);

  if (errs.length) {
    $('sumTiming').textContent = tOk + '%';
    $('tMean').textContent = signed(tMean) + ' ms';
    $('tSd').textContent = '±' + Math.round(tSd) + ' ms';
    $('tOk').textContent = tOk + '%';
  } else {
    $('sumTiming').textContent = '-';
    $('sumTimingLbl').textContent = '박자 정확도 (측정 안 됨)';
  }
  $('tLegend').innerHTML =
    legendItem('--ok', `정확 ${tCount.ok}번`) +
    legendItem('--early', `빠름 ${tCount.early}번`) +
    legendItem('--late', `느림 ${tCount.late}번`);

  let tc;
  if (!errs.length) {
    tc = '박자를 잴 수 없었습니다. 아두이노를 연결한 뒤 화면 위쪽에 "시계: ±n ms"가 뜰 때까지 기다렸다가 시작해 주세요.';
  } else {
    const bias = Math.abs(tMean) <= P.tol / 3
      ? '빠르거나 느린 쪽으로 치우치지 않고 박자 가운데를 잘 맞췄습니다.'
      : tMean < 0
        ? `평균 ${Math.round(-tMean)}ms 빠르게 쳤습니다. 소리를 조금 더 기다렸다가 치는 연습을 해 보세요.`
        : `평균 ${Math.round(tMean)}ms 늦게 쳤습니다. 소리를 미리 예상하고 치는 연습을 해 보세요.`;
    const steady = tSd <= P.tol / 2
      ? '타격 간격도 아주 일정합니다.'
      : tSd <= P.tol
        ? '타격마다 조금씩 흔들립니다.'
        : '타격마다 박자가 많이 흔들립니다. BPM을 낮춰서 일정하게 치는 연습부터 해 보세요.';
    // 앞 절반과 뒤 절반 비교 (연습하면서 나아졌는지)
    let trend = '';
    if (errs.length >= 10) {
      const h = errs.length >> 1;
      const a = pct(errs.slice(0, h).filter(v => Math.abs(v) <= P.tol).length, h);
      const b = pct(errs.slice(h).filter(v => Math.abs(v) <= P.tol).length, errs.length - h);
      if (b - a >= 10) trend = ` 연습 후반에 정확도가 ${a}% → ${b}%로 올랐습니다.`;
      else if (a - b >= 10) trend = ` 연습 후반에 정확도가 ${a}% → ${b}%로 떨어졌습니다. 지치면 잠깐 쉬어 가세요.`;
    }
    tc = `<b>${grade(tOk)}</b> · 허용 오차(±${P.tol}ms) 안에 ${tCount.ok}/${errs.length}번 들어왔습니다. ${bias} ${steady}${trend}`;
    if (timed.length < hits.length) {
      tc += ` <span class="sub">(시계를 맞추는 중이던 ${hits.length - timed.length}번은 박자 계산에서 뺐습니다.)</span>`;
    }
  }
  $('tComment').innerHTML = tc;

  // ---- 세기 ----
  const sCount = { ok: 0, weak: 0, strong: 0 };
  for (const v of strs) sCount[strengthClass(v)]++;
  const sOk = pct(sCount.ok, strs.length);
  const sAvg = mean(strs), sCv = sd(strs) / (sAvg || 1);

  $('sumStr').textContent = sOk + '%';
  $('sAvg').textContent = Math.round(sAvg) + '%';
  $('sCv').textContent = Math.round(sCv * 100) + '%';
  $('sOk').textContent = sOk + '%';
  $('sOkLbl').textContent = `알맞은 범위(${P.strMin}~${P.strMax}%) 안`;
  $('sBandLbl').textContent = `타격 순서별 세기 (초록 띠 = 알맞은 범위 ${P.strMin}~${P.strMax}%)`;
  $('sLegend').innerHTML =
    legendItem('--ok', `알맞음 ${sCount.ok}번`) +
    legendItem('--late', `약함 ${sCount.weak}번`) +
    legendItem('--early', `셈 ${sCount.strong}번`);

  const level = sAvg < P.strMin
    ? '전체적으로 약하게 쳤습니다. 조금 더 힘 있게 쳐 보세요.'
    : sAvg > P.strMax
      ? '전체적으로 세게 쳤습니다. 힘을 조금 빼고 쳐 보세요.'
      : '평균 세기는 알맞은 범위 안입니다.';
  const even = sCv < 0.15
    ? '세기가 고르게 유지되었습니다.'
    : sCv < 0.3
      ? '세기가 조금 들쭉날쭉합니다.'
      : '타격마다 세기 차이가 큽니다. 같은 높이에서 같은 힘으로 치는 연습을 해 보세요.';
  const satN = P.hits.filter(h => h.sat).length;
  $('sComment').innerHTML = `<b>${grade(sOk)}</b> · ${strs.length}번 중 ${sCount.ok}번을 알맞은 세기로 쳤습니다. ${level} ${even}` +
    (satN ? ` <span class="sub">(${satN}번은 너무 세게 쳐서 센서 값이 최대에 가까웠습니다.)</span>` : '');

  // ---- 타점 ----
  const zc = {};
  for (const z of ZONES) zc[z] = 0;
  for (const h of hits) zc[h.zone] = (zc[h.zone] || 0) + 1;
  const top = ZONES.reduce((a, z) => (zc[z] > zc[a] ? z : a), 'center');
  $('sumZone').textContent = ZNAME[top];
  $('sumZoneLbl').textContent = `가장 많이 친 곳 (${pct(zc[top], hits.length)}%)`;

  const mx = mean(hits.map(h => h.x)), my = mean(hits.map(h => h.y));
  const spread = mean(hits.map(h => Math.hypot(h.x - mx, h.y - my)));   // 평균 위치에서 평균 거리 (패드 반지름=1)
  const centerPct = pct(zc.center, hits.length);
  const tight = spread < 0.2
    ? '타점이 한곳에 잘 모여 있습니다.'
    : spread < 0.4
      ? '타점이 조금 퍼져 있습니다.'
      : '타점이 넓게 퍼져 있습니다. 패드의 한 지점을 보고 치는 연습을 해 보세요.';
  const dir = [];
  if (my > 0.2) dir.push('위쪽'); else if (my < -0.2) dir.push('아래쪽');
  if (mx > 0.2) dir.push('오른쪽'); else if (mx < -0.2) dir.push('왼쪽');
  $('pComment').innerHTML = `중앙을 친 비율은 <b>${centerPct}%</b>입니다. ${tight}` +
    (dir.length ? ` 평균 타점이 ${dir.join(' ')}으로 치우쳐 있습니다.` : '');
  $('padNote').textContent = P.calibrated ? `타점 ${hits.length}개` : `타점 ${hits.length}개 · 위치 보정 전에 친 기록이라 위치는 대략적인 추정입니다`;

  // ---- 한눈에 보기 문장 ----
  const parts = [];
  if (errs.length) parts.push(`박자는 ${tOk}% 정확했고`);
  parts.push(`세기는 ${sOk}%가 알맞았으며`);
  parts.push(`주로 ${ZNAME[top]}을(를) 쳤습니다.`);
  let next = '';
  if (errs.length && tOk < sOk && tOk < 70) next = ' 다음에는 박자에 더 집중해 보세요.';
  else if (sOk < 70) next = ' 다음에는 세기를 일정하게 맞추는 데 집중해 보세요.';
  else if (errs.length && tOk >= 80 && sOk >= 80) next = ' 아주 잘했어요! BPM을 조금 올려서 도전해 보세요.';
  $('sumComment').textContent = `이번 연습에서 ${parts.join(', ')}${next}`;

  // 색: 요약 숫자를 등급에 맞게
  const tone = p => (p >= 60 ? 'okc' : p >= 40 ? 'early' : 'badc');
  if (errs.length) $('sumTiming').className = tone(tOk);
  $('sumStr').className = tone(sOk);

  // ---- 표 ----
  let html = '<tr><th>#</th><th>시간(초)</th><th>박자 오차</th><th>판정</th><th>세기</th><th>세기 판정</th><th>구역</th></tr>';
  const tName = { ok: '정확', early: '빠름', late: '느림' };
  const sName = { ok: '알맞음', weak: '약함', strong: '셈' };
  for (const h of hits) {
    html += `<tr><td>${h.n}</td><td>${h.at}</td>` +
      `<td>${h.err === null ? '-' : signed(h.err) + 'ms'}</td>` +
      `<td>${h.err === null ? '-' : tName[timingClass(h.err)]}</td>` +
      `<td>${Math.round(h.str)}%</td><td>${sName[strengthClass(h.str)]}</td><td>${ZNAME[h.zone]}</td></tr>`;
  }
  $('hitTable').innerHTML = html;
}

function legendItem(color, text) {
  return `<span><i style="background:var(${color})"></i>${text}</span>`;
}


/* =====================================================================
 *  2. 그래프 그리기 (canvas)
 * ===================================================================== */

/** 캔버스를 화면 해상도에 맞게 준비한다 (연습 화면의 setup과 같음). */
function setup(canvas) {
  if (!canvas.dataset.r) canvas.dataset.r = canvas.height / canvas.width;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 300;
  const h = Math.max(w * canvas.dataset.r, +canvas.dataset.minh || 0);   // 좁은 화면에서도 너무 납작해지지 않게
  canvas.style.height = h + 'px';
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

/** 모서리가 둥근 막대 (끝만 둥글게, 기준선 쪽은 각지게) */
function bar(g, x, y0, y1, bw) {
  const top = Math.min(y0, y1), hgt = Math.max(2, Math.abs(y1 - y0));
  const r = Math.min(4, bw / 2, hgt);
  g.beginPath();
  if (y1 <= y0) {   // 위로 솟은 막대: 위쪽 모서리만 둥글게
    g.moveTo(x, top + hgt); g.lineTo(x, top + r); g.arcTo(x, top, x + r, top, r);
    g.lineTo(x + bw - r, top); g.arcTo(x + bw, top, x + bw, top + r, r); g.lineTo(x + bw, top + hgt);
  } else {          // 아래로 내려간 막대: 아래쪽 모서리만 둥글게
    g.moveTo(x, top); g.lineTo(x, top + hgt - r); g.arcTo(x, top + hgt, x + r, top + hgt, r);
    g.lineTo(x + bw - r, top + hgt); g.arcTo(x + bw, top + hgt, x + bw, top + hgt - r, r); g.lineTo(x + bw, top);
  }
  g.closePath();
  g.fill();
}

/**
 * 타격 순서별 점 그래프 (박자 / 세기 공용)
 *  vals: [{i: 타격번호, v: 값, label: 툴팁 글}], opts: {min, max, ticks, unit, band:[lo,hi], color(v), avgLine}
 */
function drawSeries(canvas, vals, opts) {
  const { g, w, h } = setup(canvas);
  const L = 44, R = 10, T = 10, B = 22;
  const pw = w - L - R, ph = h - T - B;
  const n = Math.max(1, P.hits.length);
  const X = i => L + (n === 1 ? pw / 2 : (i - 1) / (n - 1) * pw);
  const Y = v => T + ph * (1 - (Math.max(opts.min, Math.min(opts.max, v)) - opts.min) / (opts.max - opts.min));

  g.font = '11px sans-serif';
  g.textBaseline = 'middle';

  // 목표 범위 띠
  if (opts.band) {
    g.fillStyle = css('--accsoft');
    g.fillRect(L, Y(opts.band[1]), pw, Y(opts.band[0]) - Y(opts.band[1]));
  }
  // 가로 눈금
  g.textAlign = 'right';
  for (const t of opts.ticks) {
    g.strokeStyle = css('--line');
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(L, Y(t)); g.lineTo(L + pw, Y(t)); g.stroke();
    g.fillStyle = css('--mute');
    g.fillText(t + (opts.unit || ''), L - 6, Y(t));
  }
  // 가로축: 타격 번호
  g.textAlign = 'center';
  g.textBaseline = 'top';
  const step = Math.max(1, Math.ceil(n / 8));
  for (let i = 1; i <= n; i += step) g.fillText(i + '번', X(i), T + ph + 6);

  // 이동 평균선 (최근 8번)
  if (opts.avgLine && vals.length >= 3) {
    g.strokeStyle = css('--mute');
    g.lineWidth = 2;
    g.beginPath();
    vals.forEach((p, k) => {
      const win = vals.slice(Math.max(0, k - 7), k + 1);
      const y = Y(mean(win.map(q => q.v)));
      k ? g.lineTo(X(p.i), y) : g.moveTo(X(p.i), y);
    });
    g.stroke();
  }

  // 점: 바탕색 테두리를 둘러 겹쳐도 구분되게
  const pts = [];
  const r = n > 150 ? 3 : 4;
  for (const p of vals) {
    const x = X(p.i), y = Y(p.v);
    g.fillStyle = css(opts.color(p.v));
    g.strokeStyle = css('--card');
    g.lineWidth = 1.5;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.stroke();
    pts.push({ x, y, text: p.label });
  }
  canvas._pts = pts;
  canvas._mode = 'x';
}

/** 박자 오차 분포 (히스토그램) */
function drawHist(canvas, errs) {
  const { g, w, h } = setup(canvas);
  const L = 44, R = 20, T = 10, B = 22;
  const pw = w - L - R, ph = h - T - B;
  const lo = -150, hi = 150, bin = 10;
  const nb = (hi - lo) / bin;
  const counts = new Array(nb).fill(0);
  for (const v of errs) counts[Math.max(0, Math.min(nb - 1, Math.floor((v - lo) / bin)))]++;
  const maxC = Math.max(1, ...counts);
  const bw = pw / nb;
  const Y = c => T + ph * (1 - c / maxC);

  g.font = '11px sans-serif';
  // 세로 눈금 (횟수)
  g.textAlign = 'right'; g.textBaseline = 'middle';
  const tStep = Math.max(1, Math.ceil(maxC / 3));
  for (let c = 0; c <= maxC; c += tStep) {
    g.strokeStyle = css('--line'); g.lineWidth = 1;
    g.beginPath(); g.moveTo(L, Y(c)); g.lineTo(L + pw, Y(c)); g.stroke();
    g.fillStyle = css('--mute'); g.fillText(c + '번', L - 6, Y(c));
  }
  // 막대
  const rects = [];
  counts.forEach((c, k) => {
    const a = lo + k * bin, b = a + bin;
    const mid = a + bin / 2;
    const x = L + k * bw + 1;
    if (c) {
      g.fillStyle = css(TCOL[timingClass(mid)]);
      bar(g, x, Y(0), Y(c), bw - 2);
    }
    const edge = k === 0 ? `${a}ms 이하` : k === nb - 1 ? `${a}ms 이상` : `${a}~${b}ms`;
    rects.push({ x0: L + k * bw, x1: L + (k + 1) * bw, text: `${edge}: ${c}번` });
  });
  // 가로축
  g.textAlign = 'center'; g.textBaseline = 'top'; g.fillStyle = css('--mute');
  for (let v = -150; v <= 150; v += 50) {
    const x = L + (v - lo) / (hi - lo) * pw;
    g.fillText((v > 0 ? '+' : '') + v + (v === 0 ? 'ms' : ''), x, T + ph + 6);
  }
  // 0 선
  g.strokeStyle = css('--ink'); g.lineWidth = 1; g.setLineDash([3, 3]);
  const x0 = L + (0 - lo) / (hi - lo) * pw;
  g.beginPath(); g.moveTo(x0, T); g.lineTo(x0, T + ph); g.stroke();
  g.setLineDash([]);

  canvas._rects = rects;
  canvas._mode = 'rect';
}

/** 패드 위 타점 분포 */
function drawPad(canvas) {
  const { g, w, h } = setup(canvas);
  const cx = w / 2, cy = h / 2;
  const R = Math.min(w, h) / 2 - 22;

  g.strokeStyle = css('--line'); g.fillStyle = css('--bg'); g.lineWidth = 2;
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill(); g.stroke();
  g.setLineDash([4, 4]);
  g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
  g.setLineDash([]);

  // 센서 자리 (작고 흐리게)
  g.fillStyle = css('--line');
  for (const s of SENSOR_POS) { g.beginPath(); g.arc(cx + s[0] * R, cy + s[1] * R, 5, 0, Math.PI * 2); g.fill(); }
  g.font = '12px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = css('--mute');
  g.fillText('위', cx, cy - R - 12); g.fillText('아래', cx, cy + R + 12);
  g.textAlign = 'left'; g.fillText('오른쪽', cx + R - 30, cy - 12);
  g.textAlign = 'right'; g.fillText('왼쪽', cx - R + 26, cy - 12);

  // 타점: 많을수록 진하게 겹쳐 보이도록 반투명
  const pts = [];
  const alpha = P.hits.length > 100 ? 0.3 : 0.5;
  g.fillStyle = css('--acc');
  g.globalAlpha = alpha;
  for (const hit of P.hits) {
    const x = cx + hit.x * R * 0.85, y = cy - hit.y * R * 0.85;
    g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fill();
    pts.push({ x, y, text: `${hit.n}번째 · ${ZNAME[hit.zone]} · 세기 ${Math.round(hit.str)}%` });
  }
  g.globalAlpha = 1;

  // 평균 위치
  const mx = mean(P.hits.map(q => q.x)), my = mean(P.hits.map(q => q.y));
  const ax = cx + mx * R * 0.85, ay = cy - my * R * 0.85;
  g.fillStyle = css('--early'); g.strokeStyle = css('--card'); g.lineWidth = 2;
  g.beginPath(); g.arc(ax, ay, 7, 0, Math.PI * 2); g.fill(); g.stroke();

  canvas._pts = pts;
  canvas._mode = 'xy';
}

/** 구역별 타격 수 (가로 막대) */
function drawZones(canvas) {
  const { g, w, h } = setup(canvas);
  const counts = ZONES.map(z => P.hits.filter(q => q.zone === z).length);
  const total = P.hits.length;
  const maxC = Math.max(1, ...counts);
  const L = 56, R = 96, T = 6;
  const rowH = (h - T * 2) / ZONES.length;
  const bh = Math.min(22, rowH - 8);
  const pw = w - L - R;
  const rects = [];

  g.font = '13px sans-serif'; g.textBaseline = 'middle';
  ZONES.forEach((z, k) => {
    const yc = T + rowH * (k + 0.5);
    g.fillStyle = css('--ink'); g.textAlign = 'right';
    g.fillText(ZNAME[z], L - 10, yc);
    // 바탕 트랙
    g.fillStyle = css('--bg');
    g.fillRect(L, yc - bh / 2, pw, bh);
    // 막대 (가로 막대: 오른쪽 끝만 둥글게)
    const bw = counts[k] / maxC * pw;
    if (counts[k]) {
      g.fillStyle = css(z === 'center' ? '--acc' : '--mute');
      const r = Math.min(4, bw / 2);
      g.beginPath();
      g.moveTo(L, yc - bh / 2); g.lineTo(L + bw - r, yc - bh / 2); g.arcTo(L + bw, yc - bh / 2, L + bw, yc - bh / 2 + r, r);
      g.lineTo(L + bw, yc + bh / 2 - r); g.arcTo(L + bw, yc + bh / 2, L + bw - r, yc + bh / 2, r); g.lineTo(L, yc + bh / 2);
      g.closePath(); g.fill();
    }
    g.fillStyle = css('--mute'); g.textAlign = 'left';
    g.fillText(`${counts[k]}번 · ${pct(counts[k], total)}%`, L + pw + 8, yc);
    rects.push({ y0: yc - rowH / 2, y1: yc + rowH / 2, text: `${ZNAME[z]}: ${counts[k]}번 (${pct(counts[k], total)}%)` });
  });
  canvas._rects = rects;
  canvas._mode = 'row';
}

function drawAll() {
  const timed = P.hits.filter(q => q.err !== null);
  drawSeries($('chTime'), timed.map(q => ({
    i: q.n, v: q.err,
    label: `${q.n}번째 · ${signed(q.err)}ms (${{ ok: '정확', early: '빠름', late: '느림' }[timingClass(q.err)]})`,
  })), {
    min: -150, max: 150, ticks: [-100, -50, 0, 50, 100], unit: '', band: [-P.tol, P.tol],
    color: v => TCOL[timingClass(v)], avgLine: true,
  });
  drawHist($('chHist'), timed.map(q => q.err));
  drawSeries($('chStrength'), P.hits.map(q => ({
    i: q.n, v: q.str,
    label: `${q.n}번째 · 세기 ${Math.round(q.str)}% (${{ ok: '알맞음', weak: '약함', strong: '셈' }[strengthClass(q.str)]})`,
  })), {
    min: 0, max: 100, ticks: [0, 25, 50, 75, 100], unit: '%', band: [P.strMin, P.strMax],
    color: v => SCOL[strengthClass(v)], avgLine: true,
  });
  drawPad($('chPad'));
  drawZones($('chZone'));
}


/* =====================================================================
 *  3. 마우스를 올리면 값 보여 주기 (툴팁)
 * ===================================================================== */
function hover(canvas) {
  const tip = $('tip');
  const showAt = (ev, text) => {
    tip.textContent = text;
    tip.style.display = 'block';
    const tw = tip.offsetWidth;
    const left = ev.clientX + 14 + tw > window.innerWidth ? ev.clientX - tw - 10 : ev.clientX + 14;
    tip.style.left = left + 'px';
    tip.style.top = (ev.clientY - 32) + 'px';
  };
  canvas.addEventListener('mousemove', ev => {
    const r = canvas.getBoundingClientRect();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    let text = null;
    if (canvas._mode === 'x' || canvas._mode === 'xy') {
      let best = null, bd = Infinity;
      for (const p of canvas._pts || []) {
        const d = canvas._mode === 'x' ? Math.abs(p.x - mx) + Math.abs(p.y - my) * 0.15 : Math.hypot(p.x - mx, p.y - my);
        if (d < bd) { bd = d; best = p; }
      }
      if (best && bd < 16) text = best.text;
    } else if (canvas._mode === 'rect') {
      const hit = (canvas._rects || []).find(q => mx >= q.x0 && mx < q.x1);
      if (hit) text = hit.text;
    } else if (canvas._mode === 'row') {
      const hit = (canvas._rects || []).find(q => my >= q.y0 && my < q.y1);
      if (hit) text = hit.text;
    }
    if (text) showAt(ev, text); else tip.style.display = 'none';
  });
  canvas.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
}


/* =====================================================================
 *  시작
 * ===================================================================== */
if (!P) {
  $('empty').hidden = false;
  $('chipInfo').textContent = '기록 없음';
} else {
  $('report').hidden = false;
  fillText();
  drawAll();
  for (const id of ['chTime', 'chHist', 'chStrength', 'chPad', 'chZone']) hover($(id));
  window.addEventListener('resize', drawAll);
  // 밝은/어두운 모드가 바뀌면 다시 그린다
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', drawAll);
  }
}
