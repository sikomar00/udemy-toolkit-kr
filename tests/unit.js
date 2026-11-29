// 순수 로직 단위 테스트 (Node vm)
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const EXT = path.resolve(__dirname, '../udemy-toolkit');
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

const ctx = {
  console, setTimeout, clearTimeout, setInterval, URLSearchParams, URL, Promise, Map, Set, Date, Math, JSON,
  location: { href: 'https://www.udemy.com/x', pathname: '/x', origin: 'https://www.udemy.com' },
  document: { addEventListener() {}, cookie: '', documentElement: { classList: { toggle() {}, contains: () => false } }, body: null },
  window: { addEventListener() {} }, navigator: {}, history: {},
};
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ['lib/common.js', 'lib/i18n.js', 'lib/ko.js', 'lib/vtt.js']) vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx, { filename: f });
const U = ctx.UXK;

// ---------- VTT ----------
const vtt = `WEBVTT
Kind: captions
Language: en

NOTE 주석 블록은 무시

1
00:00:01.000 --> 00:00:03.500 align:start position:0%
<v Speaker>First</v> line
continues

2
01:02:03,250 --> 01:02:05,000
Hour <c.yellow>cue</c> &lt;tag&gt;

00:00:03.500 --> 00:00:04.000
Third
`;
const cues = U.vtt.parse(vtt);
check('VTT: NOTE/헤더 무시, 큐 개수', cues.length === 3, JSON.stringify(cues.map((c) => c.text)));
check('VTT: 큐 설정(align/position) 무시하고 시간 파싱', cues[0].start === 1 && cues[0].end === 3.5);
check('VTT: 여러 줄 + 화자 태그 제거', cues[0].text === 'First line\ncontinues', JSON.stringify(cues[0].text));
check('VTT: 시 단위 + 쉼표 소수 + 엔티티', cues[2].start === 3723.25 && cues[2].text === 'Hour cue <tag>', `${cues[2].start} ${cues[2].text}`);
const roll = U.vtt.parse('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nA\n\n00:00:01.000 --> 00:00:02.000\nA\n\n00:00:02.000 --> 00:00:03.000\nB\n');
check('VTT: 연속 중복 큐 병합', roll.length === 2 && roll[0].end === 2, JSON.stringify(roll));
check('VTT: BOM/CRLF 처리', U.vtt.parse('﻿WEBVTT\r\n\r\n00:00:00.000 --> 00:00:01.000\r\nX\r\n').length === 1);
check('VTT: 빈 입력', U.vtt.parse('').length === 0 && U.vtt.parse(null).length === 0);

const many = Array.from({ length: 500 }, (_, i) => ({ start: i * 2, end: i * 2 + 1.5, text: 't' + i }));
check('find: 큐 안', U.vtt.find(many, 401) === 200);
check('find: 큐 사이 공백 → -1', U.vtt.find(many, 401.7) === -1);
check('find: hint 사용', U.vtt.find(many, 403, 200) === 201);
check('prevIndex: 공백에서 직전 큐', U.vtt.prevIndex(many, 401.7) === 200);
check('find: 범위 밖', U.vtt.find(many, -1) === -1 && U.vtt.find(many, 5000) === -1);

const p = [{ start: 0, end: 2, text: 'a' }, { start: 2, end: 4, text: 'b' }, { start: 4, end: 6, text: 'c' }];
const s2 = [{ start: 0.1, end: 2.1, text: '가' }, { start: 2.1, end: 3.0, text: '나1' }, { start: 3.0, end: 4.0, text: '나2' }];
const al = U.vtt.align(p, s2);
check('align: 시간 겹침으로 보조 자막 매칭 (분할된 문장 합침)', al[0] === '가' && al[1] === '나1 나2' && al[2] === '', JSON.stringify(al));
const srt = U.vtt.toSRT(p, al);
check('SRT 형식', srt.startsWith('1\n00:00:00,000 --> 00:00:02,000\na\n가\n') && srt.includes('3\n00:00:04,000 --> 00:00:06,000\nc\n'), JSON.stringify(srt.slice(0, 60)));
check('텍스트: 문장 끝 줄바꿈', U.vtt.toText([{ start: 0, end: 1, text: 'Hi there.' }, { start: 1, end: 2, text: 'Next\none!' }]) === 'Hi there.\nNext one!');

// ---------- 단축키 ----------
const ev = (code, mods = {}) => ({ code, key: '?', ctrlKey: !!mods.ctrl, altKey: !!mods.alt, shiftKey: !!mods.shift, metaKey: !!mods.meta });
check('단축키: 한글 IME 상태(key=ㅇ)여도 code=KeyD로 매칭', U.matchHotkey({ ...ev('KeyD'), key: 'ㅇ' }, 'D'));
check('단축키: 수정키가 다르면 불일치', !U.matchHotkey(ev('KeyD', { shift: true }), 'D') && U.matchHotkey(ev('KeyN', { alt: true }), 'Alt+N'));
check('단축키: 화살표/기호', U.matchHotkey(ev('ArrowLeft', { shift: true }), 'Shift+Left') && U.matchHotkey(ev('BracketLeft'), '['));
check('단축키: 이벤트 → 문자열', U.eventToHotkey(ev('KeyO')) === 'O' && U.eventToHotkey(ev('KeyS', { alt: true })) === 'Alt+S' && U.eventToHotkey(ev('Slash', { shift: true })) === 'Shift+Slash' && U.eventToHotkey(ev('ShiftLeft', { shift: true })) === null);
const defaults = Object.values(U.DEFAULTS.hotkeys).map((s) => JSON.stringify(U.parseHotkey(s)));
check('기본 단축키 중복 없음', new Set(defaults).size === defaults.length);
const reserved = new Set(U.UDEMY_RESERVED.map((s) => JSON.stringify(U.parseHotkey(s))));
check('기본 단축키가 Udemy 기본 키와 겹치지 않음', defaults.every((d) => !reserved.has(d)));

// ---------- 기타 ----------
const m = U.merge(U.DEFAULTS, { speed: { max: 4 }, hotkeys: { pip: '' }, unknown: 1 });
check('설정 병합: 부분 덮어쓰기, 빈 문자열 보존', m.speed.max === 4 && m.speed.step === 0.25 && m.hotkeys.pip === '' && m.hotkeys.next === 'N');
const poisoned = JSON.parse('{"__proto__":{"polluted":1},"subs":null,"stats":{"dailyGoalMin":"x"},"speed":{"max":null,"step":0.5},"hotkeys":{"pip":5},"junk":1,"_rev":7}');
const conformed = U.conform(U.DEFAULTS, poisoned);
check('설정 방어: 잘못된 자료형은 기본값으로, 맞는 값은 유지', conformed.subs.fontSize === 22 && conformed.stats.dailyGoalMin === 30 && conformed.speed.max === 16 && conformed.speed.step === 0.5 && conformed.hotkeys.pip === 'Alt+P', JSON.stringify(conformed.speed));
check('설정 방어: 모르는 키·__proto__는 버림', Object.keys(conformed).join() === Object.keys(U.DEFAULTS).join() && ({}).polluted === undefined);
check('CSV 셀: 수식 시작 문자는 \'로 막고 따옴표는 이스케이프', U.csvCell('=1+1') === '"\'=1+1"' && U.csvCell('@x') === '"\'@x"' && U.csvCell('-5 tips') === '"\'-5 tips"' && U.csvCell('a"b') === '"a""b"' && U.csvCell(null) === '""' && U.csvCell('Hello') === '"Hello"');
check('VTT: 공백만 있는 줄로 구분된 큐도 분리', U.vtt.parse('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nA\n \n00:00:01.000 --> 00:00:02.000\nB\n').length === 2);
check('시간 표시', U.fmtClock(3723) === '1:02:03' && U.fmtClock(65) === '01:05' && U.fmtDur(1500) === '25m' && U.fmtDur(3600 * 2 + 60 * 5) === '2h 5m');
check('숫자 축약', U.fmtCompact(22100) === '22.1K' && U.fmtCompact(1500000) === '1.5M' && U.fmtCompact(999) === '999');
check('라우팅', U.route('/home/my-courses/learning/') === 'library' && U.route('/course/abc/learn/lecture/12') === 'player' && U.route('/course/abc/') === 'landing' && U.route('/courses/search/') === 'catalog');
check('파일명 정리', U.safeFile('a/b:c*?"<>|d') === 'a_b_c_d');

// ---------- 화면 구조 점검 ----------
vm.runInContext(fs.readFileSync(path.join(EXT, 'content/diagnose.js'), 'utf8'), ctx, { filename: 'content/diagnose.js' });
const attr = (v) => ({ getAttribute: () => v });
const dom = { video: [{}, {}], '[data-purpose]': ['b', 'a', 'b'].map(attr), '[class*="--"]': [attr('video-player--container--YZ3dK x'), attr('ud-btn--large video-player--container--Qw9Zp')] };
ctx.document.querySelectorAll = (s) => dom[s] || [];
const diagAt = (p) => { ctx.location.pathname = p; return U.diagnose(); };
const PAGES = ['/course/abc/learn/lecture/1', '/home/my-courses/learning/', '/course/abc/', '/courses/search/'];
const dp = diagAt(PAGES[0]);
check('점검: 플레이어는 영상 2개를 세고 없는 요소는 0', dp.route === 'player' && dp.checks[0].count === 2 && dp.checks.slice(1).every((c) => c.count === 0), JSON.stringify(dp.checks.map((c) => c.count)));
check('점검: data-purpose 값은 중복 없이 정렬', dp.purposes.join() === 'a,b');
check('점검: 숨긴 기본 자막(nativeCc)은 없으면 빈 문자열, 영상 안 글자 목록은 배열', dp.capMode === '' && dp.nativeCc === '' && Array.isArray(dp.layout));
check('삭제한 기능(따라 말하기·A-B 반복·도크)의 설정·단축키가 기본값에 남아 있지 않음', !('shadowPause' in U.DEFAULTS.subs) && !('dock' in U.DEFAULTS.player) && !U.DEFAULTS.hotkeys.shadow && !U.DEFAULTS.hotkeys.abLoop);
check('점검: class 접두어는 해시 조각을 떼고 중복 없이', dp.classes.join() === 'ud-btn,video-player--container', dp.classes.join());
check('점검: 목차·메뉴처럼 열어야 보이는 항목은 선택 항목으로 표시', dp.checks.filter((c) => c.optional).length === 2 && diagAt(PAGES[1]).checks.filter((c) => c.optional).length === 1 && diagAt(PAGES[3]).checks.every((c) => c.optional));
check('점검: 화면 종류별 항목 수', [9, 3, 3, 2].every((n, i) => diagAt(PAGES[i]).checks.length === n));
const filesIn = (dir) => fs.readdirSync(path.join(EXT, dir)).filter((f) => f.endsWith('.js')).map((f) => dir + '/' + f);
const SPLITS = [['플레이어', 'content/player', filesIn('content/player')], ['내 학습', 'content/library', filesIn('content/library')]]; // 기능별로 나눈 폴더
const src = [...SPLITS.flatMap((s) => s[2]), 'content/catalog.js', 'content/style.css'].map((f) => fs.readFileSync(path.join(EXT, f), 'utf8')).join('\n');
const missing = PAGES.flatMap((p) => diagAt(p).checks.flatMap((c) => c.sel.split(/,\s*|\s+/))).filter((t) => !src.includes(t));
check('점검: 선택자가 실제 코드와 같음 (어긋나면 엉뚱한 요소를 확인함)', !missing.length, missing.join(' | '));
let onMsg = null, reply = null;
ctx.chrome = { runtime: { onMessage: { addListener: (fn) => { onMsg = fn; } } } };
vm.runInContext(fs.readFileSync(path.join(EXT, 'content/main.js'), 'utf8'), ctx, { filename: 'content/main.js' });
ctx.location.pathname = PAGES[0];
onMsg({ type: 'diagnose' }, {}, (r) => { reply = r; });
check('점검: main.js가 diagnose 메시지에 응답', reply && reply.ok && reply.route === 'player' && reply.checks.length === 9, JSON.stringify(reply && reply.route));
const loadOrder = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8')).content_scripts[0].js;
check('점검: manifest에서 diagnose.js가 main.js보다 먼저 로드', loadOrder.includes('content/diagnose.js') && loadOrder.indexOf('content/diagnose.js') < loadOrder.indexOf('content/main.js'));
// 파일 사이 호출은 P.이름: 쓰는 이름은 어딘가에서 등록(P.x = … 또는 Object.assign(P, { x }))되어야 하고, 등록만 하고 안 쓰는 이름은 없어야 한다
for (const [label, dir, files] of SPLITS) {
  const loaded = loadOrder.filter((f) => f.startsWith(dir + '/'));
  check(`${label} 분할: 폴더의 파일이 모두 매니페스트에 있고 core가 처음, index가 마지막`, loaded.length === files.length && loaded[0] === `${dir}/core.js` && loaded[loaded.length - 1] === `${dir}/index.js` && loadOrder.indexOf(`${dir}/index.js`) < loadOrder.indexOf('content/main.js'), loaded.join(','));
  const tooLong = files.filter((f) => fs.readFileSync(path.join(EXT, f), 'utf8').split('\n').length > 500);
  check(`${label} 분할: 파일마다 500줄 이하 (코드 규칙)`, !tooLong.length, tooLong.join(','));
  const joined = files.map((f) => fs.readFileSync(path.join(EXT, f), 'utf8')).join('\n');
  const used = new Set([...joined.matchAll(/\bP\.(\w+)/g)].map((m) => m[1]));
  const defined = new Set(['parts']);
  for (const m of joined.matchAll(/\bP\.(\w+)\s*=(?!=)/g)) defined.add(m[1]);
  for (const m of joined.matchAll(/Object\.assign\(P, \{([^}]*)\}\)/g)) m[1].split(',').map((s) => s.trim()).filter(Boolean).forEach((n) => defined.add(n));
  const missing = [...used].filter((n) => !defined.has(n));
  const dead = [...defined].filter((n) => !used.has(n));
  check(`${label} 분할: P.이름으로 쓰는 이름이 모두 등록되어 있음 (오타·등록 누락 방지)`, !missing.length, missing.join(','));
  check(`${label} 분할: 등록만 하고 쓰이지 않는 P 이름 없음`, !dead.length, dead.join(','));
}

(async () => {
  // throttle: 50ms 간격 연속 호출 1초 → 최소 여러 번 실행
  let n = 0;
  const th = U.throttle(() => n++, 200);
  const t0 = Date.now();
  await new Promise((resolve) => { const iv = setInterval(() => { th(); if (Date.now() - t0 > 1000) { clearInterval(iv); resolve(); } }, 50); });
  await new Promise((r) => setTimeout(r, 250));
  check('throttle: 연속 변화 중에도 주기적으로 실행 (debounce 고갈 방지)', n >= 5 && n <= 7, `실행 ${n}회`);

  // ---------- background: 번역 묶음/줄 수 불일치 처리 ----------
  const calls = [];
  const bgctx = {
    console, URL, setTimeout, Promise,
    chrome: { storage: { local: { get: async () => ({}), remove: async () => {} } }, runtime: { onInstalled: { addListener() {} }, onStartup: { addListener() {} }, onMessage: { addListener() {} }, openOptionsPage() {} }, commands: { onCommand: { addListener() {} } }, permissions: { contains: async () => true }, tabs: {}, windows: {} },
    fetch: async (url, opts) => {
      const q = decodeURIComponent(String(opts.body).slice(2));
      calls.push(q);
      // 묶음 요청 중 '#' 포함 묶음은 줄 수가 어긋나게 응답 (구글이 줄을 합치는 상황 재현)
      const out = q.includes('#') && q.includes('\n') ? q.replace(/\n/g, ' ') : q.split('\n').map((l) => 'KO:' + l).join('\n');
      return { ok: true, json: async () => [[[out, q]]] };
    },
  };
  vm.createContext(bgctx);
  vm.runInContext(fs.readFileSync(path.join(EXT, 'background.js'), 'utf8') + '\nglobalThis.__t = translateAll;', bgctx);
  const texts = Array.from({ length: 170 }, (_, i) => `line ${i}`);
  const res = await bgctx.__t(texts, 'ko');
  check('번역: 80줄 단위 묶음 요청', calls.length === 3 && res.length === 170 && res[169] === 'KO:line 169', `요청 ${calls.length}회`);
  calls.length = 0;
  const res2 = await bgctx.__t(['a#1', 'b', 'c'], 'ko');
  check('번역: 줄 수 불일치 시 문장별 재요청', calls.length === 4 && res2.join('|') === 'KO:a#1|KO:b|KO:c', `${calls.length}회 ${res2.join('|')}`);

  // 번역 요청이 막힌 경우: 계속 두드리지 않고, 하나도 못 옮기면 실패로 응답
  let failCalls = 0, blockedListener = null, blockedReply = null;
  const failctx = {
    console, URL, setTimeout, Promise,
    chrome: { storage: { local: { get: async () => ({}), remove: async () => {} } }, runtime: { onInstalled: { addListener() {} }, onStartup: { addListener() {} }, onMessage: { addListener(fn) { blockedListener = fn; } }, openOptionsPage() {} }, commands: { onCommand: { addListener() {} } }, permissions: { contains: async () => true }, tabs: {}, windows: {} },
    fetch: async () => { failCalls++; throw new Error('blocked'); },
  };
  vm.createContext(failctx);
  vm.runInContext(fs.readFileSync(path.join(EXT, 'background.js'), 'utf8') + '\nglobalThis.__t = translateAll;', failctx);
  const rFail = await failctx.__t(texts, 'ko');
  check('번역: 요청이 막히면 계속 두드리지 않고 중단', failCalls === 1 && rFail.every((t) => !t), `요청 ${failCalls}회`);
  blockedListener({ type: 'translate', texts: ['a', 'b'], tl: 'ko' }, {}, (r) => { blockedReply = r; });
  await new Promise((r) => setTimeout(r, 50));
  check('번역: 하나도 못 옮기면 실패로 응답 (빈 번역 캐시 방지)', blockedReply && blockedReply.ok === false, JSON.stringify(blockedReply));

  // ---------- 고아 컨텍스트(확장 업데이트 후 열린 탭) ----------
  const store = { uxk_notes: { 1: [{ id: 'a' }] } };
  const mk = (alive) => ({
    console, setTimeout, clearTimeout, setInterval, URLSearchParams, URL, Promise, Map, Set, Date, Math, JSON,
    location: { href: 'https://www.udemy.com/x', pathname: '/x', origin: 'https://www.udemy.com', host: 'www.udemy.com' },
    document: { addEventListener() {}, cookie: '', documentElement: { classList: { toggle() {} } }, body: null },
    window: { addEventListener() {} }, navigator: {}, history: {},
    chrome: {
      runtime: alive ? { id: 'ext' } : {},
      storage: {
        local: { get: async (k) => ({ [k]: store[k] }), set: async (o) => Object.assign(store, o), remove: async () => {} },
        sync: { get: async () => ({}), set: async () => {} },
        onChanged: { addListener() {} },
      },
    },
  });
  const dead = mk(false); dead.globalThis = dead; vm.createContext(dead);
  vm.runInContext(fs.readFileSync(path.join(EXT, 'lib/common.js'), 'utf8'), dead);
  let threw = null;
  try { await dead.UXK.local.update('uxk_notes', (a) => ({ ...a, 2: [] }), {}); } catch (e) { threw = e; }
  check('고아 컨텍스트: update가 DeadError를 던짐 (조용한 실패 방지)', threw && threw.dead === true, threw && threw.message);
  check('고아 컨텍스트: 기존 데이터 보존', JSON.stringify(store.uxk_notes) === JSON.stringify({ 1: [{ id: 'a' }] }));
  let threw2 = null;
  try { await dead.UXK.saveSettings({ speed: { max: 3 } }); } catch (e) { threw2 = e; }
  check('고아 컨텍스트: 설정 저장도 오류를 알림', threw2 && threw2.dead === true);
  const live = mk(true); live.globalThis = live; vm.createContext(live);
  vm.runInContext(fs.readFileSync(path.join(EXT, 'lib/common.js'), 'utf8'), live);
  await live.UXK.local.update('uxk_notes', (a) => { a[2] = [{ id: 'b' }]; return a; }, {});
  check('정상 컨텍스트: update 저장', store.uxk_notes[2] && store.uxk_notes[2][0].id === 'b');
  const d0 = JSON.stringify(live.UXK.DEFAULTS.subs);
  const s1 = live.UXK.merge(live.UXK.DEFAULTS, {});
  s1.subs.bottom = 99;
  check('merge 결과를 바꿔도 DEFAULTS는 그대로', JSON.stringify(live.UXK.DEFAULTS.subs) === d0);
  check('호스트별 캐시 키', live.UXK.KEYS.courses() === 'uxk_courses_v3:www.udemy.com' && live.UXK.KEYS.courses('acme.udemy.com') === 'uxk_courses_v3:acme.udemy.com');

  // ---------- 번역 (영어 / 한국어) ----------
  const I = U.i18n;
  check('번역: 영어가 기본이면 글이 그대로', I.lang() === 'en' && U.t('Close') === 'Close' && U.t('{0} selected', 3) === '3 selected' && I.locale() === 'en-US');
  I.setLang('ko');
  check('번역: 한국어 낱말·틀 채우기', U.t('Close') === '닫기' && U.t('{0} selected', 3) === '선택 3개' && I.locale() === 'ko-KR');
  check('번역: 이미 만든 문장을 틀로 찾아 번역 (바뀌는 부분 속 낱말도)', U.t('3 selected') === '선택 3개' && U.t('Archive... 2 / 5') === '보관 중... 2 / 5');
  check('번역: 앞뒤 공백은 그대로 둔 채 번역', U.t(' Queue only') === ' 학습 큐만' && U.t('Queue only ') === '학습 큐만 ');
  check('번역: 사전에 없는 글·사용자 글(강의 제목 등)은 건드리지 않음', ['Python Basics', 'Course 102 Python', 'Math', 'Lecture 5'].every((s) => U.t(s) === s));
  check('번역: 틀 속 사용자 글은 그대로 (사전에 똑같은 글이 없을 때)', U.t('Select Python Bootcamp') === 'Python Bootcamp 선택' && U.t('Select 5') === '5 선택');
  check('번역: 값을 넣는 전용 틀', U.t('Course {0}', 7) === '강의 7' && U.t('{0}h', '1.5') === '1.5시간');
  check('번역: 시간·숫자 표기도 한국어 (25분, 2시간 5분, 만 단위)', U.fmtDur(1500) === '25분' && U.fmtDur(3600 * 2 + 60 * 5) === '2시간 5분' && U.fmtCompact(22100) === '2.2만', [U.fmtDur(1500), U.fmtDur(7500), U.fmtCompact(22100)].join(' | '));
  I.setLang('en');
  check('번역: 영어로 되돌리면 시간·숫자 표기도 영어', U.t('Close') === 'Close' && U.fmtDur(1500) === '25m' && U.fmtCompact(22100) === '22.1K');
  I.setLang('auto');
  check('번역: auto는 브라우저 언어를 따르고 모르면 영어', I.lang() === 'en');
  // 평가 요청 카드: 충분히 써 본 사람에게만, 닫기·미루기를 존중
  const hrs = (n) => ({ sec: n * 3600 });
  const heavy = { days: { a: hrs(1), b: hrs(1), c: hrs(1.1) } };
  const NOW = 1e12;
  check('평가 요청: 처음 쓰는 사람·기록 없음에는 안 보임', !U.reviewDue({ days: {} }, {}, NOW) && !U.reviewDue(null, null, NOW) && !U.reviewDue({ days: { a: hrs(1) } }, {}, NOW));
  check('평가 요청: 하루에 몰아 본 사람(3일 미만)에게는 안 보임', !U.reviewDue({ days: { a: hrs(5), b: hrs(5) } }, {}, NOW));
  check('평가 요청: 3시간 이상, 3일 이상 쓴 사람에게 보임', U.reviewDue(heavy, {}, NOW) && U.reviewDue(heavy, null, NOW));
  check('평가 요청: 닫기(done)·미루기(snoozeUntil)를 존중, 미룬 기간이 지나면 다시', !U.reviewDue(heavy, { done: true }, NOW) && !U.reviewDue(heavy, { snoozeUntil: NOW + 1 }, NOW) && U.reviewDue(heavy, { snoozeUntil: NOW - 1 }, NOW));
  check('평가 요청: 최근에 물었으면(askedAt 30일) 카드도 쉼', !U.reviewDue(heavy, { askedAt: NOW - 864e5 }, NOW) && U.reviewDue(heavy, { askedAt: NOW - 31 * 864e5 }, NOW));
  check('만족한 순간: 문턱(일괄 5개·대본 복사 3번째·문장 10개)을 넘을 때만', !U.reviewMomentDue({}, 'bulk', 4, NOW) && U.reviewMomentDue({}, 'bulk', 5, NOW) && !U.reviewMomentDue({}, 'transcript', 2, NOW) && U.reviewMomentDue(null, 'transcript', 3, NOW) && U.reviewMomentDue({}, 'sentences', 10, NOW) && !U.reviewMomentDue({}, 'unknown', 99, NOW));
  check('만족한 순간: 닫기·미루기·최근 요청(30일)을 존중', !U.reviewMomentDue({ done: true }, 'bulk', 9, NOW) && !U.reviewMomentDue({ snoozeUntil: NOW + 1 }, 'bulk', 9, NOW) && !U.reviewMomentDue({ askedAt: NOW - 864e5 }, 'bulk', 9, NOW) && U.reviewMomentDue({ askedAt: NOW - 31 * 864e5 }, 'bulk', 9, NOW));
  check('후원 링크: 비어 있거나(숨김) Buy Me a Coffee 주소', U.LINKS.support === '' || /^https:\/\/(www\.)?buymeacoffee\.com\/[\w.-]+$/.test(U.LINKS.support), U.LINKS.support || '(empty)');
  check('후원 링크: 토스·카카오페이는 비어 있거나(숨김) 각 서비스 주소', (U.LINKS.toss === '' || /^https:\/\/toss\.me\/[\w.-]+$/.test(U.LINKS.toss)) && (U.LINKS.kakaopay === '' || /^https:\/\/qr\.kakaopay\.com\/[\w-]+$/.test(U.LINKS.kakaopay)), `${U.LINKS.toss || '(empty)'} ${U.LINKS.kakaopay || '(empty)'}`);
  {
    const keep = { ...U.LINKS };
    Object.assign(U.LINKS, { support: 'https://buymeacoffee.com/a', toss: 'https://toss.me/a', kakaopay: 'https://qr.kakaopay.com/a' });
    const en = U.supportLinks('en').map((l) => l.key).join(), ko = U.supportLinks('ko').map((l) => l.key).join();
    U.LINKS.toss = ''; U.LINKS.kakaopay = '';
    const koNoKr = U.supportLinks('ko').map((l) => l.key).join();
    U.LINKS.support = '';
    const none = U.supportLinks('en').length + U.supportLinks('ko').length;
    Object.assign(U.LINKS, keep);
    check('후원 링크 목록: 영어는 BMC만, 한국어는 토스·카카오페이·BMC 순, 빈 주소는 빠짐', en === 'support' && ko === 'toss,kakaopay,support' && koNoKr === 'support' && none === 0, `${en} / ${ko} / ${koNoKr} / ${none}`);
  }
  {
    // 의견 보내기 주소: 설문지가 없으면 GitHub Issues, 칸 ID가 있으면 버전·언어·종류를 미리 채움
    const keepL = { ...U.LINKS }, keepF = { ...U.FEEDBACK_FIELDS }, keepK = { ...U.FEEDBACK_KINDS };
    U.LINKS.feedback = '';
    const noForm = U.feedbackUrl('bug');
    U.LINKS.feedback = 'https://docs.google.com/forms/d/e/X/viewform';
    Object.assign(U.FEEDBACK_FIELDS, { version: '', lang: '', kind: '' });
    const plain = U.feedbackUrl('bug');
    Object.assign(U.FEEDBACK_FIELDS, { version: 'entry.1', lang: 'entry.2', kind: 'entry.3' });
    Object.assign(U.FEEDBACK_KINDS, { idea: 'Idea', bug: '문제 제보 (Bug)' });
    const pre = new URL(U.feedbackUrl('bug')), none = new URL(U.feedbackUrl());
    Object.assign(U.LINKS, keepL); Object.assign(U.FEEDBACK_FIELDS, keepF); Object.assign(U.FEEDBACK_KINDS, keepK);
    check('의견 보내기: 설문지가 없으면 GitHub Issues로', noForm === U.LINKS.issues, noForm);
    check('의견 보내기: 칸 ID가 없으면 설문지 주소 그대로', plain === 'https://docs.google.com/forms/d/e/X/viewform', plain);
    check('의견 보내기: 칸 ID가 있으면 버전·언어·종류를 미리 채움 (종류는 고른 경우만)', pre.searchParams.get('usp') === 'pp_url' && pre.searchParams.get('entry.1') === U.VERSION && pre.searchParams.get('entry.2') === 'en' && pre.searchParams.get('entry.3') === '문제 제보 (Bug)' && !none.searchParams.has('entry.3'), pre.search);
    check('의견 보내기: 설문지 주소는 Google 설문지 (비우면 숨김)', U.LINKS.feedback === '' || /^https:\/\/docs\.google\.com\/forms\/d\/e\/[\w-]+\/viewform$/.test(U.LINKS.feedback), U.LINKS.feedback);
  }
  {
    // 새 소식 알림: 처음 쓴 지 28일·누적 3시간 이상, 버전마다 한 번, 끄면 안 함, 평가 요청과 14일 안에 겹치지 않음
    const D = 864e5, T = Date.UTC(2026, 10, 29, 12);
    const day = (ago) => new Date(T - ago * D).toISOString().slice(0, 10);
    const used = { days: { [day(40)]: { sec: 7200 }, [day(2)]: { sec: 3600 } } };
    const V = U.NEWS_VERSION;
    check('새 소식: 버전 값이 있음', typeof V === 'string' && V.length > 0, V);
    check('새 소식: 오래(28일+) 충분히(3시간+) 쓴 사람에게 보임', U.newsDue(used, {}, T) && U.newsDue(used, null, T));
    check('새 소식: 새로 쓴 사람·조금 쓴 사람·기록 없음에는 안 보임', !U.newsDue({ days: { [day(10)]: { sec: 4 * 3600 } } }, {}, T) && !U.newsDue({ days: { [day(40)]: { sec: 3600 } } }, {}, T) && !U.newsDue({ days: {} }, {}, T) && !U.newsDue(null, {}, T));
    check('새 소식: 날짜가 아닌 키는 무시 (seed 같은 시험용 기록)', !U.newsDue({ days: { 'seed-1': { sec: 9 * 3600 }, [day(40)]: { sec: 60 } } }, {}, T));
    check('새 소식: 이 버전을 이미 봤거나 껐으면 안 보임, 다음 버전은 다시', !U.newsDue(used, { newsSeen: V }, T) && !U.newsDue(used, { newsNever: true }, T) && U.newsDue(used, { newsSeen: '0.0' }, T));
    check('새 소식: 평가 요청 14일 안에는 미룸', !U.newsDue(used, { askedAt: T - 3 * D }, T) && U.newsDue(used, { askedAt: T - 15 * D }, T));
  }
  check('평가 요청: 링크가 웹 스토어 상세·평가 페이지와 GitHub Issues', U.LINKS.store.startsWith('https://chromewebstore.google.com/detail/') && U.LINKS.reviews === U.LINKS.store + '/reviews' && U.LINKS.issues.endsWith('/issues') && !/utm_|\?/.test(U.LINKS.store));
  // 사전 점검: ko.js를 따로 읽어 틀 자리표시자({0}…)와 앞뒤 공백·줄바꿈이 영어와 한국어에서 같은지 본다
  const added = [];
  const kctx = { globalThis: null, UXK: { i18n: { add: (l, e) => added.push(e) } } };
  kctx.globalThis = kctx;
  vm.createContext(kctx);
  vm.runInContext(fs.readFileSync(path.join(EXT, 'lib/ko.js'), 'utf8'), kctx, { filename: 'lib/ko.js' });
  const entries = added.flatMap((e) => Object.entries(e));
  const holders = (s) => (s.match(/\{\d\}/g) || []).sort().join('');
  const badHold = entries.filter(([en, ko]) => holders(en) !== holders(ko)).map(([en]) => en);
  const badSpace = entries.filter(([en, ko]) => /^\s/.test(en) !== /^\s/.test(ko) || /\s$/.test(en) !== /\s$/.test(ko) || (en.match(/\n/g) || []).length !== (ko.match(/\n/g) || []).length).map(([en]) => en);
  check(`한국어 사전 ${entries.length}개: 자리표시자가 영어와 같음`, badHold.length === 0, badHold.slice(0, 3).join(' || '));
  check('한국어 사전: 앞뒤 공백·줄바꿈이 영어와 같음', badSpace.length === 0, badSpace.slice(0, 3).join(' || '));
  check('한국어 사전: 열쇠 중복·빈 번역 없음', new Set(entries.map(([en]) => en)).size === entries.length && entries.every(([, ko]) => ko.trim()), `${entries.length - new Set(entries.map(([en]) => en)).size} duplicates`);
  // 소스 훑기: UXK.t(...)의 글과 화면에 곧바로 들어가는 글(text/title/label/toast 등)이 모두 한국어 사전에 있는지 (새 글을 넣고 번역을 빠뜨리면 여기서 걸린다)
  const srcFiles = [];
  (function walk(d) { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name); if (n.isDirectory()) { if (!/^(icons|_locales)$/.test(n.name)) walk(p); } else if (/\.(js|html)$/.test(n.name) && !/^(ko|i18n)\.js$/.test(n.name)) srcFiles.push(p); } })(EXT);
  const koKeys = new Set(entries.map(([en]) => en));
  const uiTexts = new Set();
  const addText = (s) => { s = s.replace(/\\n/g, '\n').replace(/\\'/g, "'"); if (/[A-Za-z]{3,}/.test(s)) uiTexts.add(s); };
  const quoted = /(['"])((?:\\.|(?!\1).)*)\1/g;
  for (const f of srcFiles) {
    let src = fs.readFileSync(f, 'utf8');
    if (f.endsWith('.html')) {
      src = src.replace(/<(\w+)[^>]*\bdata-no-i18n\b[^>]*>[\s\S]*?<\/\1>/g, ''); // 번역하지 않기로 표시한 요소(제품 이름, 언어 이름 등)는 빼고 본다
      for (const m of src.matchAll(/>([^<>{}]*[A-Za-z]{3,}[^<>{}]*)</g)) addText(m[1].replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim());
      for (const m of src.matchAll(/\b(?:title|placeholder|aria-label)="([^"]*[A-Za-z]{3,}[^"]*)"/g)) addText(m[1].replace(/&amp;/g, '&'));
      continue;
    }
    for (const m of src.matchAll(/UXK\.t\(/g)) { // 첫 인자(조건식이면 두 글 모두)만 읽는다
      let i = m.index + m[0].length, depth = 0;
      const start = i;
      for (; i < src.length; i++) {
        const c = src[i];
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) { if (depth === 0) break; depth--; } else if (c === ',' && depth === 0) break;
        else if (c === "'" || c === '"' || c === '`') { for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++; }
      }
      for (const l of src.slice(start, i).matchAll(quoted)) addText(l[2]);
    }
    for (const m of src.matchAll(/\b(?:text|title|label|placeholder|aria-label|hint|okLabel|message)\s*:\s*(['"])((?:\\.|(?!\1).)*)\1/g)) addText(m[2]);
    for (const m of src.matchAll(/\b(?:toast|setStatus|confirm|prompt|flash|alert|setTitle)\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) addText(m[2]);
  }
  I.setLang('ko');
  const noKo = [...uiTexts].filter((s) => !koKeys.has(s) && U.t(s) === s);
  I.setLang('en');
  check(`한국어 사전: 소스의 화면 글 ${uiTexts.size}개가 모두 번역됨`, noKo.length === 0, noKo.slice(0, 6).join(' || '));
  // 브라우저 메시지(_locales): 두 언어의 열쇠가 같고 manifest가 쓰는 열쇠가 모두 있으며 설명은 132자 이하
  const loc = (l) => JSON.parse(fs.readFileSync(path.join(EXT, '_locales', l, 'messages.json'), 'utf8'));
  const [en, ko] = [loc('en'), loc('ko')];
  const manifestText = fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8');
  const used = [...manifestText.matchAll(/__MSG_(\w+)__/g)].map((m) => m[1]);
  check('_locales: en/ko 열쇠 동일, manifest가 쓰는 열쇠가 모두 있음', JSON.stringify(Object.keys(en).sort()) === JSON.stringify(Object.keys(ko).sort()) && used.every((k) => en[k] && ko[k]), used.filter((k) => !en[k] || !ko[k]).join(','));
  check('_locales: 설명 132자 이하 (웹스토어 한도)', en.extDescription.message.length <= 132 && ko.extDescription.message.length <= 132, `${en.extDescription.message.length}/${ko.extDescription.message.length}`);

  console.log(`\n단위 테스트: 통과 ${pass}, 실패 ${fail}`);
  process.exit(fail ? 1 : 0);
})();
