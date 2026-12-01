// Udemy Toolkit KR — Playwright 통합 테스트 (모의 Udemy)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createMock } = require('./mock');

const EXT = path.resolve(__dirname, '../udemy-toolkit');
// 브라우저 표시 언어: 기본은 영어(en-US). 한국어 화면을 시험하려면 UXK_TEST_LANG=ko 로 실행한다
const TEST_LANG = process.env.UXK_TEST_LANG || 'en-US';
// 국내 송금 후원 주소(비어 있으면 숨김)는 lib/common.js의 UXK.LINKS 값을 그대로 따른다
const LINK_SRC = fs.readFileSync(path.join(EXT, 'lib/common.js'), 'utf8');
const TOSS_QR = (/\btossQr: '([^']*)'/.exec(LINK_SRC) || [])[1] || '';
const FORM = (/\bfeedback: '(https:[^']*)'/.exec(LINK_SRC) || [])[1] || ''; // UXK.LINKS.feedback (저장소 키 KEYS.feedback과 헷갈리지 않게 https만)
const TOSS = (/\btoss: '([^']*)'/.exec(LINK_SRC) || [])[1] || '', KAKAOPAY = (/\bkakaopay: '([^']*)'/.exec(LINK_SRC) || [])[1] || '';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch(mockOpts = {}, lang = TEST_LANG) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uxk-'));
  const context = await chromium.launchPersistentContext(dir, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1400, height: 900 },
    acceptDownloads: true,
    locale: lang,
    env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--lang=${lang}`, '--autoplay-policy=no-user-gesture-required'],
  });
  // 번역이 빠진 영어 문장 수집: UXK_I18N_MISSING=<파일 경로> 로 실행하면 [UXK i18n missing] 기록을 그 파일에 모은다
  if (process.env.UXK_I18N_MISSING) {
    context.on('console', (m) => { const t = m.text(); if (t.startsWith('[UXK i18n missing]')) fs.appendFileSync(process.env.UXK_I18N_MISSING, t.slice(19) + '\n'); });
    await context.addInitScript(() => { try { localStorage.setItem('uxk_i18n_missing', '1'); } catch (e) { /* 저장소를 못 쓰는 화면은 기록하지 않는다 */ } });
  }
  const mock = createMock(mockOpts);
  await context.route('https://www.udemy.com/**', mock.handle);
  await context.route('https://udemy-captions.s3.amazonaws.com/**', mock.handle);
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extId = sw.url().split('/')[2];
  // 첫 설치 시 열리는 옵션 탭 닫기
  await sleep(500);
  for (const p of context.pages()) if (p.url().includes('options.html')) await p.close();
  return { context, mock, sw, extId };
}

async function readDownload(page, trigger) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), trigger()]);
  const p = await dl.path();
  return { name: dl.suggestedFilename(), text: fs.readFileSync(p, 'utf8') };
}
const toastText = (page) => page.evaluate(() => Array.from(document.querySelectorAll('.uxk-toast-text')).map((n) => n.textContent).join(' | '));
const waitToast = (page, re, timeout = 8000) => page.waitForFunction((src) => Array.from(document.querySelectorAll('.uxk-toast-text')).some((n) => new RegExp(src).test(n.textContent)), re.source, { timeout });

// 글자 색 대비(WCAG AA: 4.5:1, 큰 글자 3:1)가 모자란 글자를 찾는다. 장식(aria-hidden)과 꺼진 단추는 뺀다
const lowContrastOf = (page, rootSel) => page.evaluate((sel) => {
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const parse = (str) => { const m = str.match(/[\d.]+/g).map(Number); return { rgb: m.slice(0, 3), a: m.length > 3 ? m[3] : 1 }; };
  const bgOf = (n) => { for (let e = n; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a > 0.9) return c.rgb; } return [255, 255, 255]; };
  const out = [];
  const walker = document.createTreeWalker(document.querySelector(sel), NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const e = t.parentElement;
    if (!e || seen.has(e) || !t.nodeValue.trim() || !e.getClientRects().length) continue;
    seen.add(e);
    const cs = getComputedStyle(e);
    if (e.closest('[aria-hidden="true"]') || cs.visibility === 'hidden' || (e.closest('button, input, select') && e.disabled)) continue;
    const fg = parse(cs.color).rgb, bg = bgOf(e);
    const L1 = lum(fg), L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const px = parseFloat(cs.fontSize), bold = parseInt(cs.fontWeight, 10) >= 700;
    const need = px >= 24 || (px >= 18.66 && bold) ? 3 : 4.5;
    if (ratio < need && !e.closest('button:disabled')) out.push(e.className.toString().slice(0, 24) + ' "' + t.nodeValue.trim().slice(0, 18) + '" ' + ratio.toFixed(2));
  }
  return out.slice(0, 8);
}, rootSel);

async function libraryTests(page, mock) {
  await page.goto('https://www.udemy.com/home/my-courses/learning/');
  await page.waitForSelector('#uxk-fab', { timeout: 10000 });
  check('내 학습: 플로팅 버튼 표시', true);
  await page.waitForSelector('.uxk-card-badges', { timeout: 30000 });
  const badges = await page.$$eval('.uxk-card-badges', (n) => n.map((x) => x.textContent));
  check('카드 배지 3개 삽입 (자동 데이터 로드)', badges.length === 3, badges[0]);

  // 새로고침 없는 보관 (Udemy 카드 메뉴 가로채기)
  const loads0 = await page.evaluate(() => sessionStorage.getItem('loads'));
  await page.click('.menu-btn[data-id="102"]');
  await page.click('.enrolled-course-card--container--WJYo9:has(a[href*="course_id=102"]) [data-purpose="toggle-archived"]');
  await sleep(1200);
  const loads1 = await page.evaluate(() => sessionStorage.getItem('loads'));
  const post = mock.log.archivePosts.find((x) => x.body.course_id === 102);
  check('카드 메뉴 보관 → 새로고침 없음', loads0 === loads1, `loads ${loads0}→${loads1}`);
  check('카드 메뉴 보관 → 확장이 API 호출 (Udemy 원래 핸들러 차단)', post && !post.body.native, JSON.stringify(post && post.body));
  check('보관 요청 헤더 X-Requested-With 포함', post && post.headers['x-requested-with'] === 'XMLHttpRequest');
  const hidden = await page.$eval('.enrolled-course-card--container--WJYo9:has(a[href*="course_id=102"])', (n) => !!n.closest('.uxk-card-hidden'));
  check('보관한 카드 흐리게 처리', hidden);
  const menuClosed = await page.$eval('.enrolled-course-card--container--WJYo9:has(a[href*="course_id=102"]) .menu', (n) => n.hidden);
  check('보관 후 메뉴 닫힘 (Escape 전달)', menuClosed);
  await page.click('.uxk-toast-btn:text("Undo")');
  await sleep(800);
  check('되돌리기 → DELETE 요청', mock.log.archiveDeletes.includes(102));

  // 패널
  await page.click('#uxk-fab');
  await page.waitForSelector('.uxk-lib.uxk-open tbody tr', { timeout: 10000 });
  const nRows = await page.$$eval('.uxk-lib tbody tr', (n) => n.length);
  check('패널: 첫 화면 200행', nRows === 200, String(nRows));
  const seg = await page.$$eval('[data-scope]', (n) => n.map((x) => x.textContent));
  check('보관/미보관 구분 개수', seg[0].includes('250') && seg[1].includes('30'), seg.join(' / '));
  const stats = await page.$eval('.uxk-lib-stats', (n) => n.textContent);
  check('요약 통계 표시', /250/.test(stats) && /not started/.test(stats), stats.slice(0, 120));

  // ---- 접근성 ----
  const a11y = await page.evaluate(() => {
    const p = document.getElementById('uxk-lib');
    const title = document.getElementById(p.getAttribute('aria-labelledby'));
    return {
      role: p.getAttribute('role'), modal: p.getAttribute('aria-modal'), name: title && title.textContent,
      focusInside: p.contains(document.activeElement),
      scope: [...p.querySelectorAll('[data-scope]')].map((b) => b.getAttribute('aria-pressed')),
      status: p.querySelector('.uxk-lib-status').getAttribute('role'),
      rowLabel: p.querySelector('tbody .uxk-sel').getAttribute('aria-label'),
      allLabel: p.querySelector('.uxk-all').getAttribute('aria-label'),
      queue: p.querySelector('tbody [data-row="queue"]').getAttribute('aria-pressed'),
      queueLabel: p.querySelector('tbody [data-row="queue"]').getAttribute('aria-label'),
      editLabel: p.querySelector('tbody [data-row="edit"]').getAttribute('aria-label'),
      table: p.querySelector('table').getAttribute('aria-label'),
      unnamed: [...p.querySelectorAll('button, input, select, textarea')].filter((n) => !(n.getAttribute('aria-label') || (n.labels && n.labels.length) || n.textContent.trim() || n.closest('label'))).map((n) => n.outerHTML.slice(0, 70)),
    };
  });
  check('패널은 이름 있는 대화상자(role=dialog, aria-modal)이고 열면 초점이 안으로 들어옴', a11y.role === 'dialog' && a11y.modal === 'true' && a11y.name === 'My Course Tools' && a11y.focusInside, JSON.stringify([a11y.role, a11y.modal, a11y.name, a11y.focusInside]));
  check('탭 단추에 선택 상태(aria-pressed), 상태 줄은 role=status', a11y.scope.join() === 'true,false,false' && a11y.status === 'status', a11y.scope.join());
  check('체크박스·큐·편집 단추에 강의 제목이 들어간 이름', /^Select /.test(a11y.rowLabel) && a11y.allLabel === 'Select all shown courses' && /^Study queue: /.test(a11y.queueLabel) && /^Edit tags and notes: /.test(a11y.editLabel) && a11y.queue === 'false' && a11y.table === 'Your courses', JSON.stringify([a11y.rowLabel, a11y.queueLabel, a11y.editLabel]));
  check('이름 없는 단추·입력칸이 패널에 없음', a11y.unnamed.length === 0, a11y.unnamed.join(' | '));
  // UI/UX 점검(ui-ux-pro-max 기준): 12px 미만 글자 없음, 줄의 단추 28px·체크박스 18px 이상(간격 포함 24px), 아이콘은 글자 기호가 아닌 SVG
  const ux = await page.evaluate(() => {
    const p = document.getElementById('uxk-lib');
    const tiny = [...p.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) && e.getClientRects().length && !e.closest('[aria-hidden="true"]') && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.className + ' ' + getComputedStyle(e).fontSize);
    const rows = [...p.querySelectorAll('tbody tr')].slice(0, 5);
    const size = (sel) => rows.map((r) => r.querySelector(sel).getBoundingClientRect()).map((b) => Math.min(b.width, b.height));
    return { tiny: [...new Set(tiny)], icon: Math.min(...size('[data-row="queue"]'), ...size('[data-row="edit"]')), box: Math.min(...size('.uxk-sel')), glyph: rows.some((r) => /[☆★✎]/.test(r.textContent)), svg: rows.every((r) => r.querySelector('[data-row="queue"] svg[aria-hidden="true"]')) };
  });
  check('패널: 12px 미만 글자 없음, 아이콘 단추 28px·체크박스 18px 이상, 아이콘은 SVG', ux.tiny.length === 0 && ux.icon >= 28 && ux.box >= 18 && !ux.glyph && ux.svg, JSON.stringify(ux));
  await page.setViewportSize({ width: 800, height: 900 });
  const narrow = await page.evaluate(() => { const l = document.querySelector('.uxk-lib-list'); const t = document.querySelector('.uxk-lib-list td.uxk-title'); return { listScroll: l.scrollWidth > l.clientWidth, titleW: Math.round(t.getBoundingClientRect().width) }; });
  check('좁은 창(800px): 표는 패널 안에서 가로 스크롤, 제목 칸은 220px 이상', narrow.listScroll && narrow.titleW >= 220, JSON.stringify(narrow));
  await page.setViewportSize({ width: 1400, height: 900 });
  // 정렬 머리글: 키보드(Enter)로 정렬하고 aria-sort가 바뀜
  await page.focus('th[data-k="reviews"]');
  await page.keyboard.press('Enter');
  const sortA11y = await page.evaluate(() => ({ sort: document.querySelector('th[data-k="reviews"]').getAttribute('aria-sort'), others: [...document.querySelectorAll('th[data-k]')].filter((t) => t.getAttribute('data-k') !== 'reviews').every((t) => t.getAttribute('aria-sort') === 'none'), focusable: [...document.querySelectorAll('th[data-k]')].every((t) => t.tabIndex === 0) }));
  check('정렬 머리글을 Enter로 누르면 정렬되고 aria-sort(descending)가 표시됨', sortA11y.sort === 'descending' && sortA11y.others && sortA11y.focusable, JSON.stringify(sortA11y));
  check('정렬 뒤에도 키보드 초점이 같은 머리글에 남음', await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-k') === 'reviews'));
  await page.keyboard.press('Space');
  check('Space로도 정렬(오름차순으로 바뀜)', (await page.$eval('th[data-k="reviews"]', (n) => n.getAttribute('aria-sort'))) === 'ascending');
  await page.click('[data-act="reset"]');
  // Tab으로 돌아도 패널 밖으로 나가지 않음
  let outside = 0;
  for (let i = 0; i < 70; i++) { await page.keyboard.press('Tab'); if (!(await page.evaluate(() => document.getElementById('uxk-lib').contains(document.activeElement)))) outside++; }
  check('Tab을 70번 눌러도 초점이 패널 밖으로 나가지 않음', outside === 0, String(outside));
  // 글자 색 대비 (WCAG AA 4.5:1, 큰 글자는 3:1)
  const lowContrast = await lowContrastOf(page, '#uxk-lib');
  check('패널 글자 색 대비가 모두 WCAG AA 기준 이상', lowContrast.length === 0, lowContrast.join(' | '));

  // Shift+클릭 범위 선택: 체크한 줄부터 Shift를 누르고 누른 줄까지 한꺼번에 같은 상태로
  const rowBox = (i) => `.uxk-lib tbody tr:nth-child(${i + 1}) .uxk-sel`;
  const checkedIdx = () => page.$$eval('.uxk-lib tbody tr', (rows) => rows.map((r, i) => (r.querySelector('.uxk-sel').checked ? i : -1)).filter((i) => i >= 0));
  const bulkText = () => page.$eval('.uxk-bulk-count', (n) => n.textContent);
  await page.click(rowBox(1));
  await page.click(rowBox(5), { modifiers: ['Shift'] });
  const r1 = await checkedIdx(), b1 = await bulkText();
  check('Shift+클릭: 체크한 줄부터 Shift+클릭한 줄까지 한꺼번에 선택', JSON.stringify(r1) === '[1,2,3,4,5]' && /^5 selected/.test(b1), JSON.stringify(r1) + ' ' + b1);
  await page.click(rowBox(3), { modifiers: ['Shift'] });
  const r2 = await checkedIdx();
  check('Shift+클릭: 누른 줄이 해제되면 그 범위도 한꺼번에 해제', JSON.stringify(r2) === '[1,2]', JSON.stringify(r2));
  await page.click(rowBox(10));
  await page.click(rowBox(7), { modifiers: ['Shift'] });
  const r3 = await checkedIdx(), b3 = await bulkText();
  check('Shift+클릭: 위쪽으로도 범위 선택, Shift 없이 누르면 한 줄만', JSON.stringify(r3) === '[1,2,7,8,9,10]' && /^6 selected/.test(b3), JSON.stringify(r3) + ' ' + b3);
  check('Shift+클릭 뒤 일괄 보관 버튼 개수 갱신', /Archive \(6\)/.test(await page.$eval('[data-act="archive"]', (n) => n.textContent)));
  await page.click('[data-act="sel-clear"]');
  check('선택 해제 후 0개', (await checkedIdx()).length === 0 && /^0 selected/.test(await bulkText()));

  // 안전한 전체 선택: 맨 위 체크박스는 보이는 줄만, 조건에 맞는 전체는 안내 단추로
  await page.click('.uxk-all');
  const bnr = await page.$eval('.uxk-selbanner', (n) => ({ hidden: n.hidden, text: n.textContent }));
  const b4 = await bulkText();
  check('맨 위 체크박스는 보이는 200줄만 선택하고 전체 선택 안내가 나옴', /^200 selected/.test(b4) && !bnr.hidden && /Select all 250 matching/.test(bnr.text), JSON.stringify(bnr) + ' ' + b4);
  await page.click('[data-act="sel-all-matches"]');
  check('안내 단추로 조건에 맞는 250개 전체 선택', /^250 selected/.test(await bulkText()) && /All 250 matching courses are selected/.test(await page.$eval('.uxk-selbanner', (n) => n.textContent)));
  await page.click('[data-act="sel-clear"]');
  check('선택을 해제하면 안내 줄도 사라짐', (await page.$eval('.uxk-selbanner', (n) => n.hidden)) && /^0 selected/.test(await bulkText()));

  const ratingsOf = () => page.$$eval('.uxk-lib tbody tr', (rows) => rows.map((r) => parseFloat(r.children[2].textContent)));
  await page.fill('input[data-f="minr"]', '4.5');
  const before = await ratingsOf();
  check('적용 전에는 목록 그대로', before.some((r) => r < 4.5) && before.length === 200);
  await page.click('[data-act="apply"]');
  const after = await ratingsOf();
  check('적용 후 최소 별점 4.5 필터', after.length > 0 && after.every((r) => r >= 4.5), `${after.length}행`);
  await page.fill('input[data-f="minv"]', '10000');
  await page.press('input[data-f="minv"]', 'Enter');
  const reviewsOk = await page.$$eval('.uxk-lib tbody tr', (rows) => rows.every((r) => parseInt(r.children[4].textContent.replace(/,/g, ''), 10) >= 10000));
  check('Enter로 적용 (최소 리뷰 1만)', reviewsOk);
  await page.selectOption('select[data-f="cat"]', 'Language');
  await page.click('[data-act="apply"]');
  const catOk = await page.$$eval('.uxk-lib tbody tr .uxk-sub', (n) => n.length > 0 && n.every((x) => x.textContent.includes('Language')));
  check('카테고리 필터 (확장 필드)', catOk);
  await page.click('[data-act="reset"]');
  await page.click('th[data-k="reviews"]');
  const revs = await page.$$eval('.uxk-lib tbody tr', (rows) => rows.slice(0, 50).map((r) => parseInt(r.children[4].textContent.replace(/,/g, ''), 10)));
  check('헤더 클릭 정렬 (리뷰 내림차순)', revs.every((v, i) => i === 0 || revs[i - 1] >= v));

  // 프리셋
  // 대화상자 접근성: 프리셋 저장 입력창이 이름을 갖고, Tab이 안에서만 돌고, Esc로 닫으면 초점이 단추로 돌아옴
  await page.focus('[data-act="preset-save"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.uxk-modal');
  await page.waitForFunction(() => document.querySelector('.uxk-modal').contains(document.activeElement), null, { timeout: 3000 }).catch(() => {});
  const where = [];
  const modalA11y = await page.evaluate(() => { const m = document.querySelector('.uxk-modal'); const t = document.getElementById(m.getAttribute('aria-labelledby')); return { role: m.getAttribute('role'), name: t && t.textContent, inside: m.contains(document.activeElement) }; });
  let escaped = 0;
  for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); const st = await page.evaluate(() => ({ in: document.querySelector('.uxk-modal').contains(document.activeElement), el: document.activeElement.tagName + '.' + String(document.activeElement.className).slice(0, 20) })); where.push(st.el); if (!st.in) escaped++; }
  const modalContrast = await lowContrastOf(page, '.uxk-modal');
  check('대화상자 글자 색 대비가 WCAG AA 기준 이상', modalContrast.length === 0, modalContrast.join(' | '));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.uxk-modal'), null, { timeout: 3000 });
  const back = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-act'));
  check('대화상자: 이름(aria-labelledby)·초점 안에서 시작·Tab이 밖으로 안 나감·Esc 뒤 초점 복원', modalA11y.role === 'dialog' && modalA11y.name === 'Filter preset name' && modalA11y.inside && escaped === 0 && back === 'preset-save', JSON.stringify([modalA11y, escaped, back, where.join('>')]));
  await page.click('[data-act="preset-del"]');
  await page.waitForSelector('.uxk-toast');
  const toastA11y = await page.evaluate(() => { const t = document.querySelector('.uxk-toast'); return { role: t.getAttribute('role'), close: t.querySelector('.uxk-toast-x').getAttribute('aria-label') }; });
  check('알림은 role=status(오류는 alert), 닫기 단추에 이름', toastA11y.role === 'status' && toastA11y.close === 'Close', JSON.stringify(toastA11y));

  await page.fill('input[data-f="minr"]', '4.7');
  await page.click('[data-act="apply"]');
  await page.click('[data-act="preset-save"]');
  await page.fill('.uxk-modal input', '고평점');
  await page.click('.uxk-modal .uxk-btn-primary');
  await page.click('[data-act="reset"]');
  await page.selectOption('select[data-preset]', '고평점');
  await sleep(200);
  const presetOk = (await ratingsOf()).every((r) => r >= 4.7);
  check('필터 프리셋 저장/불러오기', presetOk);
  await page.click('[data-act="reset"]');

  // 태그
  await page.locator('.uxk-lib tbody tr .uxk-sel').nth(0).check();
  await page.click('[data-act="tag-add"]');
  await page.fill('.uxk-modal input', '데이터, 실무');
  await page.click('.uxk-modal .uxk-btn-primary');
  await sleep(300);
  const chips = await page.$$eval('.uxk-lib tbody tr .uxk-chip', (n) => n.map((x) => x.textContent));
  check('태그 일괄 추가', chips.includes('데이터') && chips.includes('실무'), chips.slice(0, 4).join(','));
  await page.selectOption('select[data-f="tag"]', '데이터');
  await page.click('[data-act="apply"]');
  const tagRows = await page.$$eval('.uxk-lib tbody tr', (n) => n.length);
  check('태그 필터', tagRows === 1, String(tagRows));
  await page.click('[data-act="reset"]');
  await page.click('[data-act="sel-clear"]');

  // 학습 큐 토글
  await page.locator('.uxk-lib tbody tr [data-row="queue"]').nth(1).click();
  await page.check('input[data-f="queue"]');
  await page.click('[data-act="apply"]');
  check('학습 큐 토글 + 필터', (await page.$$eval('.uxk-lib tbody tr', (n) => n.length)) === 1);
  await page.click('[data-act="reset"]');

  // 일괄 보관
  const ids = await page.$$eval('.uxk-lib tbody tr', (rows) => rows.slice(2, 4).map((r) => +r.dataset.id));
  for (let i = 2; i < 4; i++) await page.locator('.uxk-lib tbody tr .uxk-sel').nth(i).check();
  const postsBefore = mock.log.archivePosts.length;
  await page.click('[data-act="archive"]');
  await page.waitForSelector('.uxk-modal');
  await page.click('.uxk-modal .uxk-btn-danger');
  await waitToast(page, /Archive done: 2/, 10000);
  check('일괄 보관 2개', mock.log.archivePosts.length - postsBefore === 2, ids.join(','));
  const seg2 = await page.$$eval('[data-scope]', (n) => n.map((x) => x.textContent));
  check('일괄 보관 후 개수 갱신', seg2[0].includes('248') && seg2[1].includes('32'), seg2.join(' / '));
  // 일괄 보관 되돌리기(Undo): 같은 2개를 다시 보관 해제
  const delBefore = mock.log.archiveDeletes.length;
  await page.click('.uxk-toast-btn:text("Undo (2)")');
  await waitToast(page, /Undo: Unarchive done: 2/, 15000);
  const seg3 = await page.$$eval('[data-scope]', (n) => n.map((x) => x.textContent));
  check('일괄 보관 → Undo로 2개 되돌림 (DELETE 2건, 개수 원래대로)', mock.log.archiveDeletes.length - delBefore === 2 && seg3[0].includes('250') && seg3[1].includes('30'), seg3.join(' / '));
  // 보관됨 탭 → 보관 해제
  await page.click('[data-scope="archived"]');
  await page.locator('.uxk-lib tbody tr .uxk-sel').nth(0).check();
  await page.click('[data-act="unarchive"]');
  await page.click('.uxk-modal .uxk-btn-primary');
  await waitToast(page, /Unarchive done: 1/, 10000);
  check('보관 해제 (DELETE)', mock.log.archiveDeletes.length >= 2);
  await page.click('[data-scope="active"]');

  // 내보내기
  const csv = await readDownload(page, () => page.click('[data-act="csv"]'));
  check('CSV 내보내기 (BOM + 헤더 + 행)', csv.text.charCodeAt(0) === 0xfeff && csv.text.includes('"Title"') && csv.text.split('\r\n').length > 200, csv.name);
  const md = await readDownload(page, () => page.click('[data-act="md"]'));
  check('Markdown 체크리스트', md.text.includes('- [ ] [') && md.text.includes('course_id='), md.name);
  const js = await readDownload(page, () => page.click('[data-act="json"]'));
  check('JSON 내보내기', JSON.parse(js.text).length > 200);

  // 선택한 것만 내보내기
  for (let i = 0; i < 2; i++) await page.locator('.uxk-lib tbody tr .uxk-sel').nth(i).check();
  const csvLabel = await page.$eval('[data-act="csv"]', (n) => n.textContent);
  const csv2 = await readDownload(page, () => page.click('[data-act="csv"]'));
  const csvLines = csv2.text.split('\r\n').filter(Boolean).length;
  check('고른 강의가 있으면 그것만 내보냄 (단추 글자에도 표시)', /CSV · 2 selected/.test(csvLabel) && csvLines === 3, csvLabel + ' / ' + csvLines + '줄');
  await page.click('[data-act="sel-clear"]');
  check('선택을 풀면 내보내기 단추가 원래 글자로', (await page.$eval('[data-act="csv"]', (n) => n.textContent)) === 'CSV (Notion)');

  // 선택 상자는 Apply 없이 바로 적용, 새로고침해도 마지막 필터를 기억
  const only100 = () => page.$$eval('.uxk-lib tbody tr', (rows) => rows.length > 0 && rows.every((r) => /100%/.test(r.children[8].textContent)));
  await page.selectOption('select[data-f="prog"]', 'done');
  check('선택 상자는 Apply 없이 바로 적용', await only100());
  await page.waitForTimeout(900);
  await page.goto('https://www.udemy.com/home/my-courses/learning/');
  await page.waitForSelector('#uxk-fab', { timeout: 15000 });
  await page.click('#uxk-fab');
  await page.waitForSelector('.uxk-lib.uxk-open tbody tr', { timeout: 10000 });
  const keptValue = await page.$eval('select[data-f="prog"]', (n) => n.value);
  check('새로고침해도 마지막 필터(완료만)를 기억', keptValue === 'done' && (await only100()), keptValue);
  await page.click('[data-act="reset"]');
  await page.waitForTimeout(900);
  await page.click('[data-act="close"]');
}

async function playerTests(page, mock, sw) {
  await page.goto('https://www.udemy.com/course/test-course/learn/lecture/1001');
  await page.waitForSelector('.uxk-toolbar', { timeout: 15000, state: 'attached' });
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2, null, { timeout: 15000 });
  await sleep(500);
  const rate = () => page.evaluate(() => document.querySelector('video').playbackRate);
  const label = () => page.$eval('.uxk-tb-speed', (n) => n.textContent);
  check('플레이어: 겹침 층(자막·알림)이 비디오 컨테이너 안에 삽입', await page.$eval('.uxk-layer', (n) => n.parentElement.matches('[data-purpose="video-player"]')));
  const diag = await sw.evaluate(async () => {
    const [t] = await chrome.tabs.query({ url: 'https://www.udemy.com/course/*/learn/*' });
    return chrome.tabs.sendMessage(t.id, { type: 'diagnose' });
  });
  const found = Object.fromEntries(diag.checks.map((c) => [c.name, c.count]));
  check('화면 구조 점검: 모의 플레이어에서 영상·영상 틀·속도 메뉴를 찾음', diag.ok && diag.route === 'player' && found['Video'] === 1 && found['Video frame'] >= 1 && found['Udemy speed menu'] >= 1, JSON.stringify(found));
  await page.mouse.click(1200, 800);
  await page.keyboard.press('d');
  check('D → 1.25배', (await rate()) === 1.25, String(await rate()));
  await page.keyboard.press('s');
  await page.keyboard.press('s');
  check('S ×2 → 0.75배', (await rate()) === 0.75);
  await page.keyboard.press('r');
  check('R → 1배', (await rate()) === 1);
  await page.keyboard.press('r');
  check('R 다시 → 이전 속도 0.75', (await rate()) === 0.75);
  for (let i = 0; i < 7; i++) await page.keyboard.press('d');
  check('2배 초과 (2.5배) 설정', (await rate()) === 2.5 && (await label()) === '2.50x', await label());
  await page.evaluate(() => { document.querySelector('video').playbackRate = 1; });
  await sleep(300);
  check('Udemy가 1배로 되돌리면 재적용', (await rate()) === 2.5, String(await rate()));
  await page.dispatchEvent('[data-purpose="playback-rate-button"]', 'pointerdown');
  await page.evaluate(() => { document.querySelector('video').playbackRate = 1.5; });
  await sleep(300);
  check('Udemy 자체 속도 메뉴 값은 채택 (1.5)', (await rate()) === 1.5 && (await label()) === '1.50x', await label());
  // 줄다리기: 페이지가 속도를 바꿀 때마다 1로 되돌리는 상황 → 5초 쉬고 사용자 속도 재적용 (지정 속도는 유지)
  await page.evaluate(() => {
    const v = document.querySelector('video');
    window.__fight = true;
    v.addEventListener('ratechange', () => { if (window.__fight && v.playbackRate !== 1) v.playbackRate = 1; });
    v.playbackRate = 1;
  });
  await sleep(1200);
  await page.evaluate(() => { window.__fight = false; });
  const duringFight = await label();
  await sleep(5500);
  check('속도 줄다리기 감지 → 5초 뒤 사용자 속도 재적용 (지정값 유지)', (await rate()) === 1.5 && duringFight === '1.50x', `${duringFight} → ${await rate()}`);
  await page.focus('#page-input');
  await page.keyboard.press('d');
  check('입력칸에서는 단축키 무시', (await rate()) === 1.5);
  await page.mouse.click(1200, 800);

  // 이중 자막
  await page.keyboard.press('v');
  await page.evaluate(() => { const v = document.querySelector('video'); v.pause(); v.currentTime = 1; });
  await page.waitForFunction(() => (document.querySelector('.uxk-sub1') || {}).textContent === 'Hello world', null, { timeout: 10000 });
  const sub2 = await page.$eval('.uxk-sub2', (n) => n.textContent);
  check('이중 자막 표시 (원문 + 한국어)', sub2 === '안녕 세상', sub2);
  const nativeHidden = await page.$eval('[class*="captions-display--captions-container"]', (n) => getComputedStyle(n).display === 'none');
  check('Udemy 기본 자막 숨김', nativeHidden);
  await page.evaluate(() => { document.querySelector('video').currentTime = 5; });
  await page.waitForFunction(() => document.querySelector('.uxk-sub1').textContent === 'Third sentence & more', null, { timeout: 5000 });
  check('VTT 태그/엔티티 정리 + 시간 이동 시 자막 갱신', true);
  await page.keyboard.press('q');
  await sleep(150);
  const t = await page.evaluate(() => document.querySelector('video').currentTime);
  check('Q → 현재 문장 처음으로', t >= 4.5 && t < 5.2, t.toFixed(2));
  await page.evaluate(() => document.querySelector('video').pause());
  await page.keyboard.press('k');
  await page.waitForFunction(() => /Sentence saved/.test(document.querySelector('.uxk-indicator').textContent), null, { timeout: 5000 });
  check('K → 문장 수집함 저장', true);
  await page.keyboard.press('y');
  await page.waitForFunction(() => /Sentence copied|Copy failed/.test(document.querySelector('.uxk-indicator').textContent), null, { timeout: 5000 });
  check('Y → 문장 복사 시도', true, await page.$eval('.uxk-indicator', (n) => n.textContent));
  await page.click('.uxk-toolbar button:text("Copy Transcript")', { force: true });
  await page.waitForFunction(() => /Transcript copied|Copy failed/.test(document.querySelector('.uxk-indicator').textContent), null, { timeout: 5000 });
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check('대본 버튼 → 강의 전체 자막이 클립보드에 복사', /^Transcript copied \(English \[Auto\] · 4 sentences\)$/.test(await page.$eval('.uxk-indicator', (n) => n.textContent)) && clip === 'Hello world Second sentence here Third sentence & more Long cue', JSON.stringify(clip));

  // 만족한 순간 평가 요청: 대본 복사 3번째에 한 번 묻고, "다시 묻지 않기" 뒤로는 묻지 않음
  await sw.evaluate(async () => chrome.storage.local.set({ uxk_feedback: { transcriptCount: 2 } }));
  await page.click('.uxk-toolbar button:text("Copy Transcript")', { force: true });
  const askedOk = await waitToast(page, /Glad that helped/, 5000).then(() => true).catch(() => false);
  const reviewToast = await page.evaluate(() => { const t = [...document.querySelectorAll('.uxk-toast')].find((n) => /Glad that helped/.test(n.textContent)); return t ? { role: t.getAttribute('role'), btns: [...t.querySelectorAll('.uxk-toast-btn')].map((b) => b.textContent) } : null; });
  check('만족한 순간: 대본 복사 3번째에 평가 요청 알림 (평가·나중에·다시 묻지 않기, 후원은 섞지 않음, 읽어 주는 status)', askedOk && reviewToast && reviewToast.role === 'status' && reviewToast.btns.join('|') === 'Leave a review|Maybe later|Don\'t ask again', JSON.stringify(reviewToast));
  await page.click('.uxk-toast-btn:text("Don\'t ask again")');
  await sleep(300);
  await page.click('.uxk-toolbar button:text("Copy Transcript")', { force: true });
  await sleep(1200);
  const fbAfter = await sw.evaluate(async () => (await chrome.storage.local.get('uxk_feedback')).uxk_feedback);
  check('만족한 순간: "다시 묻지 않기" 뒤로는 묻지 않음', fbAfter && fbAfter.done === true && !!fbAfter.askedAt && !(await toastText(page)).includes('Glad that helped'), JSON.stringify(fbAfter));
  await sw.evaluate(async () => chrome.storage.local.remove('uxk_feedback'));

  // 새 소식 알림: 오래·충분히 쓴 사람에게 강의를 끝까지 본 순간 버전마다 한 번, 누르면 새 소식 페이지
  const fireEnded = () => page.evaluate(() => document.querySelector('video').dispatchEvent(new Event('ended')));
  await fireEnded();
  await sleep(800);
  check('새 소식: 기록이 적은 사람에게는 강의가 끝나도 알리지 않음', !/has been updated/.test(await toastText(page)));
  await sw.evaluate(async () => {
    const st = (await chrome.storage.local.get('uxk_stats')).uxk_stats || { days: {} };
    st.days = st.days || {};
    st.days[new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10)] = { sec: 4 * 3600, courses: {} };
    await chrome.storage.local.set({ uxk_stats: st });
  });
  await fireEnded();
  const newsAsked = await waitToast(page, /has been updated/, 5000).then(() => true).catch(() => false);
  const newsBtns = await page.evaluate(() => { const t = [...document.querySelectorAll('.uxk-toast')].find((n) => /has been updated/.test(n.textContent)); return t ? [...t.querySelectorAll('.uxk-toast-btn')].map((b) => b.textContent) : null; });
  const fbNews = await sw.evaluate(async () => (await chrome.storage.local.get('uxk_feedback')).uxk_feedback);
  check('새 소식: 강의를 끝까지 보면 알림 (새 소식 보기·알림 끄기), 이 버전은 본 것으로 기록', newsAsked && newsBtns && newsBtns.join('|') === "See what's new|Don't show update notes" && fbNews && typeof fbNews.newsSeen === 'string' && fbNews.newsSeen.length > 0, JSON.stringify({ newsBtns, fbNews }));
  const newsPagePromise = page.context().waitForEvent('page', { timeout: 5000 });
  await page.click('.uxk-toast-btn:text("See what\'s new")');
  const newsPage = await newsPagePromise.catch(() => null);
  if (newsPage) await newsPage.waitForSelector('#support-btns a', { timeout: 5000 }).catch(() => {});
  const newsInfo = newsPage ? await newsPage.evaluate(() => ({ url: location.pathname, h: [...document.querySelectorAll('h2')].map((n) => n.textContent), links: [...document.querySelectorAll('#support-btns a')].map((a) => a.href), qrHidden: document.getElementById('toss-qr').hidden, idea: document.getElementById('ask-idea').hidden ? '' : document.getElementById('idea-link').href })) : null;
  check('새 소식: 누르면 새 소식 페이지 (바뀐 점·개발자 편지·후원 링크·바라는 기능 묻기, 영어 화면엔 토스 QR 없음)', newsInfo && newsInfo.url.endsWith('/pages/news.html') && newsInfo.h.join('|') === "What's new|A note from the developer" && newsInfo.links.join() === 'https://buymeacoffee.com/ys_doing1' && newsInfo.qrHidden && (!FORM || newsInfo.idea.startsWith(FORM)), JSON.stringify(newsInfo));
  if (newsPage) {
    for (const scheme of ['light', 'dark']) {
      await newsPage.emulateMedia({ colorScheme: scheme });
      const nc = await lowContrastOf(newsPage, 'body');
      check(`새 소식 페이지 글자 색 대비 (${scheme === 'light' ? '밝은' : '어두운'} 화면)`, nc.length === 0, nc.join(' | '));
    }
    await newsPage.click('#news-never');
    await sleep(300);
    const offTxt = await newsPage.$eval('#news-never-done', (n) => n.textContent);
    check('새 소식 페이지: "알림 끄기"를 누르면 꺼짐 표시', /Update notes are off/.test(offTxt) && (await sw.evaluate(async () => (await chrome.storage.local.get('uxk_feedback')).uxk_feedback)).newsNever === true, offTxt);
    await newsPage.close();
  }
  await sw.evaluate(async () => chrome.storage.local.set({ uxk_feedback: { newsSeen: '0.0' } }));
  await fireEnded();
  await sleep(800);
  check('새 소식: 이전 버전만 본 사람에게는 다시 알림', /has been updated/.test(await toastText(page)));
  await page.evaluate(() => document.querySelectorAll('.uxk-toast').forEach((n) => n.remove()));
  await fireEnded();
  await sleep(800);
  check('새 소식: 같은 버전은 두 번 알리지 않음', !/has been updated/.test(await toastText(page)));
  await sw.evaluate(async () => {
    const st = (await chrome.storage.local.get('uxk_stats')).uxk_stats || { days: {} };
    delete st.days[new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10)];
    await chrome.storage.local.set({ uxk_stats: st });
  });
  await sw.evaluate(async () => chrome.storage.local.remove('uxk_feedback'));

  // 메모
  await page.keyboard.press('Alt+n');
  await page.waitForSelector('.uxk-modal textarea');
  await page.fill('.uxk-modal textarea', '중요: 리스트 컴프리헨션 d s r 키 입력 테스트');
  const rateBeforeNote = await rate();
  await page.keyboard.press('Control+Enter');
  await waitToast(page, /Note saved/);
  check('Alt+N 메모 저장 (Ctrl+Enter)', true);
  check('메모 입력 중 키가 단축키로 새지 않음', (await rate()) === rateBeforeNote);

  // 섹션 완료 버튼 / 남은 시간
  await page.waitForSelector('.uxk-sec-tools', { timeout: 5000 });
  check('섹션 완료 버튼 2개 섹션에 삽입', (await page.$$('.uxk-sec-tools')).length === 2);
  await page.waitForSelector('.uxk-pill', { timeout: 8000 });
  const pill = await page.$eval('.uxk-pill', (n) => n.textContent);
  check('남은 시간 표시 (25분, 1.5x 환산, 1/3강)', /25m left/.test(pill) && /1\.5x → 17m/.test(pill) && /1\/3 done/.test(pill), pill);
  const secLabels = await page.$$eval('.uxk-sec-remain', (n) => n.map((x) => x.textContent));
  check('섹션 제목 옆 남은 시간', secLabels[0] === '10m left' && secLabels[1] === '15m left', secLabels.join(','));
  await page.click('[data-purpose="section-panel-0"] .uxk-sec-btn:text("Mark section complete")');
  await page.click('.uxk-modal .uxk-btn-primary');
  await waitToast(page, /as complete/, 8000);
  const calls = await page.evaluate(() => window.__completeCalls);
  check('섹션 전체 완료 → 미완료 강의만 체크박스 클릭', calls.length === 1 && calls[0][0] === '1001' && calls[0][1] === true, JSON.stringify(calls));
  await page.click('.uxk-pill');
  await page.waitForSelector('.uxk-modal table');
  check('섹션별 남은 시간 상세', (await page.$$('.uxk-modal tbody tr')).length === 2);
  await page.keyboard.press('Escape');

  // 캡처
  await page.keyboard.press('Alt+s');
  await waitToast(page, /Captur/, 8000);
  check('Alt+S 캡처 (캔버스)', /Capture copied to the clipboard|Captured/.test(await toastText(page)), await toastText(page));

  // 도움말
  await page.keyboard.press('h');
  await page.waitForSelector('.uxk-modal kbd');
  check('H 단축키 도움말', (await page.$$('.uxk-modal kbd')).length >= 15);
  await page.keyboard.press('Escape');

  // 이 강의 자막 내보내기 (자막 메뉴)
  await page.click('.uxk-tb-subs', { force: true });
  await page.waitForSelector('.uxk-modal select');
  await page.click('.uxk-modal button:text("Export this lecture")');
  await page.waitForSelector('.uxk-modal button:text("SRT (dual)")');
  const srt = await readDownload(page, () => page.click('.uxk-modal button:text("SRT (dual)")'));
  check('이 강의 SRT 이중 자막 (+한글 파일명)', srt.text.includes('00:00:00,000 --> 00:00:02,000') && srt.text.includes('안녕 세상') && srt.name === 'Python 부트캠프 테스트 - Lecture 1001.bilingual.srt', srt.name);
  await page.keyboard.press('Escape');
  await sleep(200);
  // 코스 전체 자막: 기본은 꺼짐(메뉴에 없음) → 설정에서 켜면 나타남
  check('Escape는 맨 위 모달만 닫음', (await page.$$('.uxk-modal')).length === 1);
  check('코스 전체 자막: 기본 꺼짐이면 자막 메뉴에 버튼 없음', !(await page.$('.uxk-modal button:text("Whole-course subtitles (Markdown)")')));
  while (await page.$('.uxk-modal')) { await page.keyboard.press('Escape'); await sleep(100); }
  await page.click('.uxk-toolbar button[aria-label="More"]', { force: true });
  await page.waitForSelector('.uxk-modal .uxk-menu-item');
  check('코스 전체 자막: 기본 꺼짐이면 ⋯ 메뉴에도 없음', !(await page.$('.uxk-modal button:text("Whole-course subtitles (Markdown)")')));
  while (await page.$('.uxk-modal')) { await page.keyboard.press('Escape'); await sleep(100); }
  await page.context().serviceWorkers()[0].evaluate(async () => {
    const cur = (await chrome.storage.sync.get('uxk_settings')).uxk_settings || {};
    cur.subs = { ...(cur.subs || {}), courseExport: true };
    cur._rev = Date.now() + 500;
    await chrome.storage.sync.set({ uxk_settings: cur });
  });
  await sleep(500);
  await page.click('.uxk-tb-subs', { force: true });
  await page.waitForSelector('.uxk-modal button:text("Whole-course subtitles (Markdown)")', { timeout: 5000 });
  await page.click('.uxk-modal button:text("Whole-course subtitles (Markdown)")');
  await page.locator('.uxk-modal-back').last().locator('.uxk-btn-primary').click();
  const courseMd = await new Promise((resolve, reject) => {
    page.waitForEvent('download', { timeout: 20000 }).then(async (dl) => resolve({ name: dl.suggestedFilename(), text: fs.readFileSync(await dl.path(), 'utf8') })).catch(reject);
  });
  check('코스 전체 자막 Markdown', courseMd.text.includes('# Python 부트캠프 테스트') && courseMd.text.includes('## Section 2') && courseMd.text.includes('Hello world') && courseMd.name.endsWith('_transcript.md'), courseMd.name);
  while (await page.$('.uxk-modal')) { await page.keyboard.press('Escape'); await sleep(100); }

  // 메모 드로어
  await page.click('.uxk-toolbar button[aria-label="More"]', { force: true });
  check('⋯ 메뉴에 "기능 제안·문제 제보"와 "개발자 응원하기"', await page.$$eval('.uxk-modal .uxk-menu-item', (n) => ['Suggest a feature or report a problem', 'Support the developer'].every((t) => n.some((b) => b.textContent === t))));
  await page.click('.uxk-modal button:text("View / export my notes")');
  await page.waitForSelector('.uxk-drawer.uxk-open .uxk-note');
  check('메모 드로어에 메모 표시', (await page.$eval('.uxk-drawer .uxk-note-x', (n) => n.textContent)).includes('리스트 컴프리헨션'));
  const notesMd = await readDownload(page, () => page.click('.uxk-drawer button:text("Save .md")'));
  check('메모 Markdown (타임스탬프 링크)', /\[\d\d:\d\d\]\(https:\/\/www\.udemy\.com\/course\/test-course\/learn\/lecture\/1001\?uxk_t=\d+\)/.test(notesMd.text), notesMd.text.split('\n').find((l) => l.startsWith('- ')));
  await page.click('.uxk-drawer button:text("Close")');

  // 다음 강의 (SPA) + Udemy 속도 초기화 → 재적용 + 자막 재로딩
  await page.mouse.click(1200, 800);
  const reqBefore = mock.log.requests.length;
  await page.keyboard.press('n');
  await page.waitForFunction(() => location.pathname.endsWith('/1002'), null, { timeout: 5000 });
  await sleep(2500);
  check('N → 다음 강의 이동', true);
  check('강의 전환 후 Udemy 초기화를 이기고 속도 유지', (await rate()) === 1.5, String(await rate()));
  const newReqs = mock.log.requests.slice(reqBefore);
  check('강의 전환 후 새 강의 자막 요청', newReqs.some((r) => r.includes('/lectures/1002/')), newReqs.filter((r) => r.includes('lectures')).join(' '));

  // 이중 자막을 끈 새 페이지: 영상 위 자막 상자는 숨기고 Udemy 기본 자막은 그대로 둔다
  await page.context().serviceWorkers()[0].evaluate(async () => {
    const cur = (await chrome.storage.sync.get('uxk_settings')).uxk_settings || {};
    cur.subs = { ...(cur.subs || {}), enabled: false };
    cur._rev = Date.now() + 1000;
    await chrome.storage.sync.set({ uxk_settings: cur });
  });
  await page.goto('https://www.udemy.com/course/test-course/learn/lecture/1003');
  await page.waitForFunction(() => document.querySelector('video') && document.querySelector('video').readyState >= 2, null, { timeout: 10000 });
  await sleep(1500);
  check('이중 자막 OFF면 자막 상자 숨김 + Udemy 기본 자막 유지', await page.evaluate(() => getComputedStyle(document.querySelector('.uxk-subs')).display === 'none' && getComputedStyle(document.querySelector('[class*="captions-display--captions-container"]')).display !== 'none'));
  await sleep(300);

  // 딥링크 ?uxk_t=
  await page.goto('https://www.udemy.com/course/test-course/learn/lecture/1001?uxk_t=12');
  await page.waitForFunction(() => document.querySelector('video').readyState >= 1, null, { timeout: 10000 });
  await sleep(800);
  const tdl = await page.evaluate(() => document.querySelector('video').currentTime);
  check('메모 링크(?uxk_t=12)로 열면 해당 시각으로 이동', tdl >= 11.9 && tdl < 14, tdl.toFixed(2));
  check('속도 코스별 기억 (새로고침 후 1.5)', (await rate()) === 1.5, String(await rate()));
  // 대본 버튼: 자막이 아직 로드되지 않은 새 페이지에서도 원문만 받아 복사한다 (보조 자막 요청이 없어야 함)
  const fetches0 = mock.log.captionFetches || 0;
  await page.click('.uxk-toolbar button:text("Copy Transcript")', { force: true });
  await page.waitForFunction(() => /Transcript copied|Copy failed/.test(document.querySelector('.uxk-indicator').textContent), null, { timeout: 8000 });
  const cold = await page.evaluate(() => navigator.clipboard.readText());
  const fetched = (mock.log.captionFetches || 0) - fetches0;
  check('대본 버튼 (자막 미로드) → 원문만 받아 복사, 보조 자막 요청 없음', cold === 'Hello world Second sentence here Third sentence & more Long cue' && fetched === 1, `자막 요청 ${fetched}회 ${JSON.stringify(cold)}`);
  check('딥링크 파라미터는 주소에서 제거', !(await page.evaluate(() => location.search)).includes('uxk_t'));
}

async function catalogTests(page, sw) {
  await page.goto('https://www.udemy.com/courses/search/?q=python');
  await page.waitForSelector('#card-owned .uxk-owned', { timeout: 8000 });
  check('검색: 보유 강의 배지', true, await page.$eval('#card-owned .uxk-owned', (n) => n.textContent));
  check('검색: 미보유 강의엔 배지 없음', !(await page.$('#card-new .uxk-owned')));
  check('검색: 보관된 보유 강의 표시', (await page.$eval('#card-archived .uxk-owned', (n) => n.textContent)).includes('archived'));
  await sw.evaluate(async () => {
    const cur = (await chrome.storage.sync.get('uxk_settings')).uxk_settings || {};
    cur.catalog = { ...(cur.catalog || {}), hideOwned: true };
    cur._rev = Date.now() + 5000; // 실제 저장 경로(UXK.saveSettings)처럼 개정 번호 증가
    await chrome.storage.sync.set({ uxk_settings: cur });
  });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('card-owned')).display === 'none', null, { timeout: 5000 });
  check('설정 변경 즉시 반영: 보유 강의 숨기기', true);
  check('카드가 아닌 설명문 속 링크는 숨기지 않음 (배지만)', await page.evaluate(() => getComputedStyle(document.getElementById('desc-li')).display !== 'none' && !!document.querySelector('#desc-li .uxk-owned')));
  check('헤더 링크는 숨기지 않음', await page.evaluate(() => getComputedStyle(document.querySelector('header .my-learning-dropdown')).display !== 'none'));
  await page.goto('https://www.udemy.com/course/slug-101/');
  await page.waitForFunction(() => /First published 2019-02-19/.test((document.querySelector('.uxk-info') || {}).textContent || ''), null, { timeout: 8000 });
  const info = await page.$eval('.uxk-info', (n) => n.textContent);
  check('강의 소개: 보유 여부 + 최초 출시일 + 자막 언어', info.includes('You own this course') && info.includes('Korean [Auto]'), info.slice(0, 140));
}

async function optionsTests(context, sw, extId) {
  const opt = await context.newPage();
  await opt.goto(`chrome-extension://${extId}/pages/options.html`);
  await opt.waitForSelector('#hk-body tr');
  check('설정: 단축키 표 17행 (따라 말하기·A-B 반복 단축키 삭제 후)', (await opt.$$('#hk-body tr')).length === 17);
  await opt.waitForFunction(() => /1 total/.test(document.getElementById('sent-count').textContent), null, { timeout: 5000 });
  check('설정: 문장 수집함 1개', true);
  const sentRow = await opt.$eval('#sent-body tr', (n) => n.textContent);
  check('문장에 원문+번역+출처', sentRow.includes('Third sentence & more') && sentRow.includes('세 번째 문장') && sentRow.includes('Python 부트캠프 테스트'), sentRow.replace(/\s+/g, ' ').slice(0, 120));
  const anki = await readDownload(opt, () => opt.click('#sent-anki'));
  check('Anki TSV', anki.text.startsWith('#separator:tab') && anki.text.split('\n')[3].split('\t').length === 3);
  const notesRow = await opt.$eval('#notes-body', (n) => n.textContent);
  check('설정: 코스별 메모 수', notesRow.includes('Python 부트캠프 테스트') && notesRow.includes('1'), notesRow.trim().slice(0, 80));
  await opt.fill('[data-k="speed.default"]', '1.75');
  await opt.dispatchEvent('[data-k="speed.default"]', 'change');
  await sleep(300);
  const s1 = await sw.evaluate(async () => (await chrome.storage.sync.get('uxk_settings')).uxk_settings);
  check('설정 저장 (기본 속도 1.75)', s1.speed.default === 1.75);
  const keys = await sw.evaluate(async () => Object.keys(await chrome.storage.local.get(null)));
  check('강의 목록 캐시가 호스트별 키로 저장', keys.includes('uxk_courses_v3:www.udemy.com') && !keys.includes('uxk_courses_v3'), keys.filter((k) => k.startsWith('uxk_courses')).join(','));
  await opt.click('[data-hk="pip"]');
  await opt.keyboard.press('o');
  await sleep(300);
  const s2 = await sw.evaluate(async () => (await chrome.storage.sync.get('uxk_settings')).uxk_settings);
  check('단축키 변경 (PiP → O)', s2.hotkeys.pip === 'O');
  await opt.click('[data-hk="theater"]');
  await opt.keyboard.press('f');
  await sleep(300);
  check('Udemy 기본 키와 겹치면 경고', (await opt.$eval('[data-warn="theater"]', (n) => n.textContent)).includes('Udemy'));
  await opt.click('#hk-reset');
  await sleep(200);
  const stats = await opt.$eval('#kpis', (n) => n.textContent);
  check('학습 기록 KPI 표시', stats.includes('Today') && stats.includes('Goal streak'), stats);
  const backup = await readDownload(opt, () => opt.click('#backup'));
  const bj = JSON.parse(backup.text);
  check('백업 JSON (메모·문장·메타 포함)', bj.app === 'udemy-toolkit-kr' && bj.data.sentences.length === 1 && Object.keys(bj.data.notes).length === 1 && bj.data.meta);
  const pop = await context.newPage();
  await pop.goto(`chrome-extension://${extId}/pages/popup.html`);
  await pop.waitForFunction(() => document.getElementById('today-txt').textContent.length > 0);
  check('팝업 로드', true, await pop.$eval('#today-txt', (n) => n.textContent));
  const supLinks = await pop.$$eval('#support:not([hidden]) a', (n) => n.map((a) => `${a.textContent}=${a.href}`));
  check('팝업 아래 작은 후원 링크 (영어 화면은 BMC만)', supLinks.join() === 'Buy me a coffee=https://buymeacoffee.com/ys_doing1', supLinks.join());
  check('팝업·설정 페이지의 언어 표시(lang)가 화면 글자(영어)와 맞음', (await pop.evaluate(() => document.documentElement.lang)) === 'en' && (await opt.evaluate(() => document.documentElement.lang)) === 'en');
  for (const scheme of ['light', 'dark']) {
    await pop.emulateMedia({ colorScheme: scheme });
    await opt.emulateMedia({ colorScheme: scheme });
    const pc = await lowContrastOf(pop, 'body'), oc = await lowContrastOf(opt, 'body');
    check(`팝업·설정 페이지 글자 색 대비 (${scheme === 'light' ? '밝은' : '어두운'} 화면)`, pc.length === 0 && oc.length === 0, [...pc.map((x) => '팝업 ' + x), ...oc.map((x) => '설정 ' + x)].join(' | '));
  }
  await pop.emulateMedia({ colorScheme: null });
  await opt.emulateMedia({ colorScheme: null });
  await pop.click('#diag');
  check('팝업: Udemy 탭이 아니면 점검 안내 (복사·보내기 단추는 숨김)', (await pop.$eval('#diag-out', (n) => n.textContent)).includes('Udemy tab') && await pop.$eval('#diag-send', (n) => n.hidden) && await pop.$eval('#diag-copy', (n) => n.hidden));
  const fbLink = await pop.$eval('#feedback-link', (n) => ({ href: n.href, text: n.textContent, target: n.target }));
  check('팝업 아래 "의견 보내기" 링크 (로그인 없이 쓰는 설문지, 새 탭)', fbLink.href.startsWith(FORM) && /Send feedback/.test(fbLink.text) && fbLink.target === '_blank', JSON.stringify(fbLink));

  // 평가 요청 카드: 많이 쓴 사람에게만, 닫기·미루기 존중, 링크는 웹 스토어 평가·GitHub Issues
  check('평가 요청: 처음에는 카드가 숨겨져 있음', await pop.$eval('#review', (n) => n.hidden));
  const fbOf = () => sw.evaluate(async () => (await chrome.storage.local.get('uxk_feedback')).uxk_feedback || null);
  const setFb = (v) => sw.evaluate(async (x) => { if (x) await chrome.storage.local.set({ uxk_feedback: x }); else await chrome.storage.local.remove('uxk_feedback'); }, v);
  await sw.evaluate(async () => { const st = (await chrome.storage.local.get('uxk_stats')).uxk_stats || { days: {} }; st.days = st.days || {}; for (let i = 1; i <= 4; i++) st.days['seed-' + i] = { sec: 3600, courses: {} }; await chrome.storage.local.set({ uxk_stats: st }); });
  // 실제 사이트를 열지 않도록 탭 열기를 가로채서 주소만 모은다
  const stubTabs = () => pop.evaluate(() => { window.__opened = []; chrome.tabs.create = (o) => { window.__opened.push(o.url); return Promise.resolve({}); }; });
  const opened = () => pop.evaluate(() => window.__opened);
  await pop.reload();
  await pop.waitForSelector('#review:not([hidden])', { timeout: 5000 });
  check('평가 요청: 3시간·3일 이상 쓰면 카드가 보임 (버튼 4개, 평가를 대가로 한 문구 없음)', (await pop.$$('#review button')).length === 4 && !/free|unlock|premium|5.?star|rate us/i.test(await pop.$eval('#review', (n) => n.textContent)), (await pop.$eval('#review', (n) => n.innerText)).replace(/\s+/g, ' ').slice(0, 120));
  for (const scheme of ['light', 'dark']) {
    await pop.emulateMedia({ colorScheme: scheme });
    const rc = await lowContrastOf(pop, '#review');
    check(`평가 요청 카드 글자 색 대비 (${scheme === 'light' ? '밝은' : '어두운'} 화면)`, rc.length === 0, rc.join(' | '));
  }
  await pop.emulateMedia({ colorScheme: null });
  await stubTabs();
  await pop.click('#review-issue');
  check('평가 요청: "문제 제보"는 로그인 없이 쓰는 의견 설문지를 열고 카드는 그대로', (await opened()).length === 1 && (await opened())[0].startsWith(FORM || 'https://github.com/sikomar00/udemy-toolkit-kr/issues') && !(await pop.$eval('#review', (n) => n.hidden)) && await fbOf().then((f) => !(f && (f.done || f.snoozeUntil))), (await opened()).join());
  await pop.click('#review-later');
  const later = await fbOf();
  await pop.reload();
  await pop.waitForFunction(() => document.getElementById('today-txt').textContent.length > 0);
  check('평가 요청: "나중에"는 30일 미루고 다시 열어도 숨겨짐', later && later.snoozeUntil > Date.now() + 29 * 864e5 && !later.done && (await pop.$eval('#review', (n) => n.hidden)), JSON.stringify(later));
  await setFb(null);
  await pop.reload();
  await pop.waitForSelector('#review:not([hidden])', { timeout: 5000 });
  await stubTabs();
  await pop.click('#review-go');
  const goneAfterGo = await pop.$eval('#review', (n) => n.hidden);
  const doneGo = await fbOf();
  check('평가 요청: "평가 남기기"는 웹 스토어 평가 페이지를 열고 다시 묻지 않음', (await opened()).join() === 'https://chromewebstore.google.com/detail/ckeooonobjmkdpdhijpphdhpploabmbl/reviews' && goneAfterGo && doneGo && doneGo.done === true, (await opened()).join());
  await setFb(null);
  await pop.reload();
  await pop.waitForSelector('#review:not([hidden])', { timeout: 5000 });
  await pop.click('#review-never');
  await pop.reload();
  await pop.waitForFunction(() => document.getElementById('today-txt').textContent.length > 0);
  check('평가 요청: "다시 묻지 않기"는 영구히 숨김', (await fbOf()).done === true && (await pop.$eval('#review', (n) => n.hidden)));
  await sw.evaluate(async () => { const st = (await chrome.storage.local.get('uxk_stats')).uxk_stats || { days: {} }; for (let i = 1; i <= 4; i++) delete st.days['seed-' + i]; await chrome.storage.local.set({ uxk_stats: st }); await chrome.storage.local.remove('uxk_feedback'); });
  const aboutLinks = await opt.$$eval('.about a', (n) => n.map((a) => a.href));
  check('설정 페이지 아래에 평가·의견 설문지·GitHub Issues·소스·후원 링크', aboutLinks.length === 5 && aboutLinks[0].endsWith('/ckeooonobjmkdpdhijpphdhpploabmbl/reviews') && aboutLinks[1].startsWith(FORM) && aboutLinks[2].endsWith('/issues') && aboutLinks[3] === 'https://github.com/sikomar00/udemy-toolkit-kr' && aboutLinks[4] === 'https://buymeacoffee.com/ys_doing1', aboutLinks.join(' '));
  const errs = [];
  opt.on('pageerror', (e) => errs.push(e.message));
  await opt.reload();
  await sleep(800);
  check('설정 페이지 스크립트 오류 없음', errs.length === 0, errs.join(';'));
  await opt.close();
  await pop.close();
}

// 영상 아래 도구 막대(항상 보임, 한 번 클릭으로 켜기/끄기)와 Udemy 기본 자막 숨기기(클래스 이름이 바뀐 화면 포함)
async function toolbarTests(page, mock, sw) {
  const lecture = 'https://www.udemy.com/course/test-course/learn/lecture/1001';
  const setSubs = (on) => sw.evaluate(async (flag) => {
    const cur = (await chrome.storage.sync.get('uxk_settings')).uxk_settings || {};
    cur.subs = { ...(cur.subs || {}), enabled: flag };
    cur._rev = Math.max(Date.now(), (cur._rev || 0) + 1); // 실제 저장(UXK.saveSettings)처럼 개정 번호를 최소한만 올린다 (너무 크면 뒤 테스트의 변경이 낡은 것으로 무시됨)
    await chrome.storage.sync.set({ uxk_settings: cur });
  }, on);
  const pressedOf = (label) => page.evaluate((l) => [...document.querySelectorAll('.uxk-toolbar button')].find((b) => b.textContent === l).getAttribute('aria-pressed'), label);
  const waitPressed = (label, value) => page.waitForFunction(([l, v]) => [...document.querySelectorAll('.uxk-toolbar button')].find((b) => b.textContent === l).getAttribute('aria-pressed') === v, [label, value], { timeout: 6000 });
  const open = async () => {
    await page.goto(lecture);
    await page.waitForSelector('.uxk-toolbar', { timeout: 15000, state: 'attached' });
    await page.evaluate(() => { const v = document.querySelector('video'); v.pause(); v.currentTime = 1; });
  };
  const barGeometry = () => page.evaluate(() => {
    const bar = document.querySelector('.uxk-toolbar'), host = document.querySelector('[data-purpose="video-player"]');
    const b = bar.getBoundingClientRect(), h = host.getBoundingClientRect(), cs = getComputedStyle(bar);
    return { mode: bar.dataset.mode, gap: Math.round(b.top - h.bottom), height: Math.round(b.height), inLayer: !!bar.closest('.uxk-layer'), display: cs.display, opacity: cs.opacity, inViewport: b.top >= 0 && b.bottom <= window.innerHeight + 1 };
  });

  await setSubs(false);
  await open();
  await page.mouse.move(5, 5); // 영상 밖: 마우스를 올리지 않은 상태
  const g = await barGeometry();
  check('도구 막대는 영상 위가 아니라 영상 바로 아래에 붙고 항상 보임', g.mode === 'below' && !g.inLayer && g.gap >= -2 && g.gap <= 4 && g.height >= 24 && g.display !== 'none' && g.opacity === '1' && g.inViewport, JSON.stringify(g));
  const labels = await page.$$eval('.uxk-toolbar button', (bs) => bs.map((b) => b.textContent));
  check('도구 막대: 이중 자막·문장 반복 등이 있고 따라 말하기·A-B 반복은 없음', ['Dual Subs', 'Loop', 'Copy Transcript', 'Note', 'Capture', 'PiP', 'Wide', 'Subtitles'].every((l) => labels.includes(l)) && !labels.some((l) => /따라 말하기|A-B/.test(l)), labels.join('|'));
  const glyphNames = await page.$$eval('.uxk-toolbar button', (n) => n.filter((b) => !/[\p{L}\p{N}]/u.test(b.textContent)).map((b) => b.getAttribute('aria-label') || ''));
  check('도구 막대: 기호만 있는 단추(− + ⋯)도 이름이 있음 (화면 낭독기가 기호를 읽지 않게)', glyphNames.length === 3 && glyphNames.every((s) => /^(Slower|Faster|More)/.test(s)), glyphNames.join(' | '));

  // 기본 자막의 클래스 이름이 알려진 것인 화면: 이중 자막을 켜면 기본 자막이 숨겨진다
  await page.click('.uxk-toolbar button:text("Dual Subs")');
  await waitPressed('Dual Subs', 'true');
  await page.waitForFunction(() => (document.querySelector('.uxk-sub1') || {}).textContent === 'Hello world', null, { timeout: 10000 });
  const known = await page.evaluate(() => ({ subs: getComputedStyle(document.querySelector('.uxk-subs')).display, nativeHidden: getComputedStyle(document.querySelector('[class*="captions-display--captions-container"]')).display === 'none' }));
  check('이중 자막 버튼 한 번 → 켜짐 표시, Udemy 기본 자막은 숨기고 우리 자막을 보임', (await pressedOf('Dual Subs')) === 'true' && known.subs !== 'none' && known.nativeHidden, JSON.stringify(known));
  await page.click('.uxk-toolbar button:text("Dual Subs")');
  await waitPressed('Dual Subs', 'false');

  await page.click('.uxk-toolbar button:text("Loop")');
  await waitPressed('Loop', 'true');
  await page.click('.uxk-toolbar button:text("Loop")');
  await waitPressed('Loop', 'false');
  check('문장 반복도 한 번 클릭으로 켜고 다시 한 번으로 끔 (켜짐 표시)', true);

  // 기본 자막의 클래스 이름이 바뀌어 알 수 없는 화면: 영상 안 아래쪽의 글자(다른 언어여도)를 모양으로 찾아 숨기고, 단추 등은 건드리지 않는다
  mock.setCc('unknown');
  await setSubs(false);
  await open();
  await page.click('.uxk-toolbar button:text("Dual Subs")');
  await page.waitForFunction(() => (document.querySelector('.uxk-sub1') || {}).textContent === 'Hello world', null, { timeout: 10000 });
  await page.waitForSelector('[data-uxk-native-cc]', { state: 'attached', timeout: 8000 });
  const found = await page.evaluate(() => {
    const n = document.querySelector('[data-uxk-native-cc]');
    return { cls: n.className, text: n.textContent, hidden: getComputedStyle(n).display === 'none', marked: document.querySelectorAll('[data-uxk-native-cc]').length, rateButton: getComputedStyle(document.querySelector('[data-purpose="playback-rate-button"]')).display !== 'none', video: getComputedStyle(document.querySelector('video')).display !== 'none', overlay: getComputedStyle(document.querySelector('.uxk-subs')).display !== 'none' };
  });
  check('기본 자막을 클래스 이름 없이 모양으로 찾아 숨김 (다른 언어, 영상·단추는 그대로)', found.cls === 'cc-wrap-x1' && /Bonjour/.test(found.text) && found.hidden && found.marked === 1 && found.rateButton && found.video && found.overlay, JSON.stringify(found));
  await page.click('.uxk-toolbar button:text("Dual Subs")');
  await page.waitForFunction(() => !document.querySelector('[data-uxk-native-cc]') && getComputedStyle(document.querySelector('.cc-wrap-x1')).display !== 'none', null, { timeout: 6000 });
  check('이중 자막을 끄면 숨겼던 기본 자막이 돌아옴', true);
  mock.setCc('');

  // 영상 바로 아래에 기본 자막 띠(다른 언어 글자, 클래스 이름 모름)가 있는 실제 Udemy 같은 화면: 띠 자리를 원문+번역 박스로 대체하고, 막대는 그 아래(영상 · 자막 · 막대 순서)
  mock.setCc('band');
  await setSubs(false);
  await open();
  await page.waitForFunction(() => { const b = document.querySelector('.uxk-toolbar'), s = document.getElementById('strip'); return b && s && b.dataset.mode === 'below' && b.getBoundingClientRect().top >= s.getBoundingClientRect().bottom - 2; }, null, { timeout: 8000 });
  check('기본 자막 띠가 영상 아래에 있으면 도구 막대는 그 띠 아래에 붙음 (영상 · 자막 · 막대)', true);
  await page.click('.uxk-toolbar button:text("Dual Subs")');
  await page.waitForSelector('.uxk-capbox', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('.uxk-cap2') && document.querySelector('.uxk-cap2').textContent === '안녕 세상', null, { timeout: 10000 });
  const boxed = await page.evaluate(() => {
    const box = document.querySelector('.uxk-capbox'), strip = document.getElementById('strip'), host = document.querySelector('[data-purpose="video-player"]'), bar = document.querySelector('.uxk-toolbar');
    const br = box.getBoundingClientRect(), hr = host.getBoundingClientRect(), tr = bar.getBoundingClientRect();
    return { cap1: document.querySelector('.uxk-cap1').textContent, nextIsStrip: box.nextElementSibling === strip, stripHidden: getComputedStyle(strip).display === 'none', overlay: getComputedStyle(document.querySelector('.uxk-subs')).display, listUntouched: !document.querySelector('#list [data-uxk-native-cc]'), boxUnderVideo: Math.abs(br.top - hr.bottom) <= 4, barUnderBox: tr.top >= br.bottom - 2 && tr.top - br.bottom <= 6, mode: bar.dataset.mode };
  });
  check('이중 자막: 영상 아래 기본 자막 띠(다른 언어)를 찾아 그 자리를 원문+번역 박스로 대체, 막대는 박스 아래 (대본 목록은 그대로)', boxed.cap1 === 'Hello world' && boxed.nextIsStrip && boxed.stripHidden && boxed.overlay === 'none' && boxed.listUntouched && boxed.boxUnderVideo && boxed.barUnderBox && boxed.mode === 'below', JSON.stringify(boxed));

  // 전체화면(영상 틀만): 띠가 전체화면 밖이므로 박스를 걷고 영상 위 자막을 씀. 나오면 박스가 돌아옴
  await page.evaluate(() => document.querySelector('.uxk-layer').parentElement.requestFullscreen());
  await page.waitForFunction(() => !!document.fullscreenElement && !document.querySelector('.uxk-capbox') && !document.querySelector('.uxk-toolbar'), null, { timeout: 8000 });
  const inFs = await page.evaluate(() => ({ overlay: getComputedStyle(document.querySelector('.uxk-subs')).display !== 'none' }));
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForSelector('.uxk-capbox', { timeout: 8000 });
  await page.waitForSelector('.uxk-toolbar', { timeout: 8000 });
  check('전체화면에서는 박스·막대를 걷고 영상 위 자막으로 보임, 나오면 박스와 막대가 돌아옴', inFs.overlay && (await barGeometry()).mode === 'below', JSON.stringify(inFs));
  await page.click('.uxk-toolbar button:text("Dual Subs")');
  await page.waitForFunction(() => !document.querySelector('.uxk-capbox') && getComputedStyle(document.getElementById('strip')).display !== 'none', null, { timeout: 6000 });
  check('이중 자막을 끄면 박스가 사라지고 Udemy 기본 자막 띠가 돌아옴', true);

  // 영상 아래에 자막 띠는 없고 대본 목록에 같은 문장만 있는 화면: 목록 줄을 자막 띠로 착각하지 않고 영상 위 자막으로 대체
  mock.setCc('list');
  await setSubs(false);
  await open();
  await page.click('.uxk-toolbar button:text("Dual Subs")');
  await page.waitForFunction(() => (document.querySelector('.uxk-sub1') || {}).textContent === 'Hello world', null, { timeout: 10000 });
  await page.waitForTimeout(3600); // 띠를 못 찾고 기다리는 시간(3초)이 지나 영상 위 자막으로 바뀔 때까지
  const guarded = await page.evaluate(() => ({ box: !!document.querySelector('.uxk-capbox'), marked: document.querySelectorAll('[data-uxk-native-cc]').length, listVisible: getComputedStyle(document.getElementById('list')).display !== 'none', overlay: getComputedStyle(document.querySelector('.uxk-subs')).display !== 'none' }));
  check('대본 목록의 같은 문장 줄은 건드리지 않고 영상 위 자막으로 대체 (기본 자막 띠가 없는 경우)', !guarded.box && guarded.marked === 0 && guarded.listVisible && guarded.overlay, JSON.stringify(guarded));
  await page.click('.uxk-toolbar button:text("Dual Subs")');
  await waitPressed('Dual Subs', 'false');
  mock.setCc('');

  // 실제 Udemy 구조를 본뜬 화면 (영상 틀 · 같은 래퍼 안의 자막 띠 · 오른쪽 고정 대본 사이드바): 막대는 영상 블록 아래, 이중 자막은 띠 자리, 대본 줄은 그대로
  mock.setCc('udemy');
  await setSubs(false);
  await open();
  const udemyGeo = () => page.evaluate(() => {
    const bar = document.querySelector('.uxk-toolbar'), well = document.querySelector('.caption-well'), box = document.querySelector('.uxk-capbox'), row = document.querySelector('.row-video');
    const b = bar.getBoundingClientRect(), base = (box || well).getBoundingClientRect();
    return { mode: bar.dataset.mode, afterRow: row.nextElementSibling === bar, gap: Math.round(b.top - base.bottom), layerIn: document.querySelector('.uxk-layer').parentElement.id, box: !!box, boxBeforeWell: !!box && box.nextElementSibling === well, wellHidden: getComputedStyle(well).display === 'none', rows: document.querySelectorAll('[data-purpose="sidebar-content"] [data-uxk-native-cc]').length, marked: document.querySelectorAll('[data-uxk-native-cc]').length };
  });
  const before = await udemyGeo();
  check('실제 구조: 도구 막대는 영상 블록(영상+자막 띠) 바로 아래에 붙고, 겹침 층은 영상 틀 안에 있음', before.mode === 'below' && before.afterRow && before.gap >= -2 && before.gap <= 6 && before.layerIn === 'shaka-video-container' && !before.box, JSON.stringify(before));
  await page.click('.uxk-toolbar button:text("Dual Subs")');
  await page.waitForSelector('.uxk-capbox', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('.uxk-cap2') && document.querySelector('.uxk-cap2').textContent === '안녕 세상', null, { timeout: 10000 });
  await page.waitForFunction(() => { const b = document.querySelector('.uxk-toolbar'), x = document.querySelector('.uxk-capbox'); return b.getBoundingClientRect().top >= x.getBoundingClientRect().bottom - 2; }, null, { timeout: 6000 });
  const after = await udemyGeo();
  check('실제 구조: 이중 자막이 자막 띠(프랑스어) 자리를 대체하고 막대는 박스 아래, 대본 줄은 그대로', after.box && after.boxBeforeWell && after.wellHidden && after.marked === 1 && after.rows === 0 && after.mode === 'below' && after.afterRow && after.gap >= -2 && after.gap <= 6, JSON.stringify(after));
  await page.click('.uxk-toolbar button:text("Dual Subs")');
  await waitPressed('Dual Subs', 'false');
  mock.setCc('');

  // 전체화면: 막대는 걷히고(영상 아래 자리가 없으므로), 나오면 다시 붙음
  await setSubs(false);
  await open();
  await page.evaluate(() => document.querySelector('.uxk-layer').parentElement.requestFullscreen());
  await page.waitForFunction(() => !!document.fullscreenElement && !document.querySelector('.uxk-toolbar'), null, { timeout: 8000 });
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForSelector('.uxk-toolbar', { timeout: 8000 });
  check('전체화면에서는 막대를 걷고, 나오면 영상 아래에 다시 붙음', (await barGeometry()).mode === 'below');

  // 영상 영역이 잘려 아래 자리가 가려지는 화면: 영상 아래 가장자리에 띄워 붙이고 아래 내용을 가리지 않게 빈 칸을 둠
  mock.setClip(true);
  await open();
  await page.waitForFunction(() => (document.querySelector('.uxk-toolbar') || {}).dataset && document.querySelector('.uxk-toolbar').dataset.mode === 'float', null, { timeout: 8000 });
  const fl = await page.evaluate(() => {
    const bar = document.querySelector('.uxk-toolbar'), host = document.querySelector('[data-purpose="video-player"]');
    const b = bar.getBoundingClientRect(), h = host.getBoundingClientRect(), sp = document.querySelector('.uxk-bar-spacer');
    return { position: getComputedStyle(bar).position, gap: Math.round(b.top - h.bottom), inViewport: b.bottom <= window.innerHeight + 1, spacerH: sp ? Math.round(sp.getBoundingClientRect().height) : -1, barH: Math.round(b.height), left: Math.round(b.left - h.left) };
  });
  check('잘리는 화면: 영상 아래 가장자리에 띄워 붙고 빈 칸을 둠 (float)', fl.position === 'fixed' && Math.abs(fl.gap) <= 4 && fl.inViewport && fl.spacerH === fl.barH && Math.abs(fl.left) <= 2, JSON.stringify(fl));
  mock.setClip(false);
  await setSubs(false);
}


async function fallbackTests() {
  process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1'; // 서비스 워커 요청도 모의 서버로 라우팅
  const { context, mock } = await launch({ rejectExtra: true, noProgress: true, noCors: true });
  // Playwright의 route.fulfill은 CORS 헤더를 자동으로 붙이므로, 페이지(콘텐츠 스크립트) 요청은 실패시키고 서비스 워커 요청만 응답
  const capSeen = [];
  await context.route('https://udemy-captions.s3.amazonaws.com/**', (r) => { const sw = !!r.request().serviceWorker(); capSeen.push(sw ? 'SW' : 'page'); return sw ? mock.handle(r) : r.abort('failed'); });
  const page = await context.newPage();
  try {
    await page.goto('https://www.udemy.com/home/my-courses/learning/');
    await page.waitForSelector('.uxk-card-badges', { timeout: 30000 });
    await page.click('#uxk-fab');
    await page.waitForSelector('.uxk-lib tbody tr');
    const status = await page.$eval('.uxk-lib-status', (n) => n.textContent);
    check('대체 경로: 확장 필드 거부 시에도 목록 로드', (await page.$$('.uxk-lib tbody tr')).length === 200, status.slice(0, 100));
    check('대체 경로: 미지원 필터 비활성화', await page.$eval('select[data-f="cat"]', (n) => n.disabled));
    await page.goto('https://www.udemy.com/course/test-course/learn/lecture/1001');
    await page.waitForSelector('.uxk-pill', { timeout: 10000 });
    const pill = await page.$eval('.uxk-pill', (n) => n.textContent);
    check('대체 경로: 진행 API 실패 → 진행률 기준 추정', pill.includes('estimated'), pill);
    await page.waitForFunction(() => document.querySelector('video') && document.querySelector('video').readyState >= 2, null, { timeout: 10000 });
    await page.mouse.click(1200, 800);
    await page.keyboard.press('v');
    await page.evaluate(() => { const v = document.querySelector('video'); v.pause(); v.currentTime = 1; });
    const ok = await page.waitForFunction(() => (document.querySelector('.uxk-sub1') || {}).textContent === 'Hello world', null, { timeout: 10000 }).then(() => true).catch(() => false);
    check('대체 경로: 콘텐츠 스크립트 요청이 막혀도 서비스 워커 경유로 자막 로드', ok && capSeen.includes('SW'), capSeen.join(','));
  } finally {
    await context.close();
  }
}

// 한국어 화면: 브라우저 표시 언어가 한국어(auto)일 때 모든 화면이 한국어로 나오고, 사용자 글(자막·메모·강의 제목)은 그대로이며, 번역이 빠진 영어 문장이 없는지 본다
async function koreanTests() {
  const { context, extId } = await launch({}, 'ko');
  const missing = new Set();
  context.on('console', (m) => { const t = m.text(); if (t.startsWith('[UXK i18n missing]')) missing.add(t.slice(19)); });
  await context.addInitScript(() => { try { localStorage.setItem('uxk_i18n_missing', '1'); } catch (e) { /* 저장소를 못 쓰는 화면은 기록하지 않는다 */ } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.udemy.com' });
  const page = await context.newPage();
  try {
    // 내 학습 + 패널
    await page.goto('https://www.udemy.com/home/my-courses/learning/');
    await page.waitForFunction(() => /내 강의 도구/.test((document.getElementById('uxk-fab') || {}).textContent || ''), null, { timeout: 30000 });
    check('한국어: 내 학습 단추 "내 강의 도구"', true);
    await page.click('#uxk-fab');
    await page.waitForSelector('.uxk-lib.uxk-open tbody tr', { timeout: 10000 });
    const panel = await page.$eval('#uxk-lib', (n) => n.innerText);
    check('한국어: 패널 머리글·정렬·상태 줄', ['제목', '정렬 기준', '데이터 새로고침', '조건 일치'].every((s) => panel.includes(s)), panel.replace(/\s+/g, ' ').slice(0, 160));
    const stats = await page.$eval('.uxk-lib-stats', (n) => n.textContent);
    check('한국어: 요약 통계', /250개/.test(stats) && /미시작/.test(stats), stats.slice(0, 100));
    const labels = await page.evaluate(() => { const p = document.getElementById('uxk-lib'); return [p.querySelector('tbody .uxk-sel').getAttribute('aria-label'), p.querySelector('.uxk-all').getAttribute('aria-label'), p.querySelector('table').getAttribute('aria-label')]; });
    check('한국어: 체크박스·표 이름(aria-label)', /선택$/.test(labels[0]) && labels[1] === '보이는 강의 모두 선택' && labels[2] === '내 강의', labels.join(' | '));
    await page.locator('.uxk-lib tbody tr .uxk-sel').nth(2).check();
    check('한국어: 선택 개수·일괄 보관 단추', /선택 1개/.test(await page.$eval('#uxk-lib', (n) => n.innerText)) && /보관 \(1\)/.test(await page.$eval('[data-act="archive"]', (n) => n.textContent)));
    await page.click('[data-act="archive"]');
    await page.waitForSelector('.uxk-modal');
    const modalText = await page.$eval('.uxk-modal', (n) => n.innerText);
    check('한국어: 일괄 보관 확인 창', modalText.includes('강의 1개 보관') && modalText.includes('되돌릴 수 있습니다') && modalText.includes('취소'), modalText.replace(/\s+/g, ' ').slice(0, 120));
    await page.click('.uxk-modal .uxk-btn-danger');
    await waitToast(page, /보관 완료 1개 · 새로고침 없이 처리됨/, 10000);
    check('한국어: 일괄 보관 결과 알림', true, await toastText(page));
    const titles = await page.$$eval('.uxk-lib tbody tr', (rows) => rows.slice(0, 3).map((r) => r.innerText.replace(/\s+/g, ' ')));
    check('한국어: 강의 제목은 원문 그대로', titles.every((t) => /Course|Python/.test(t)), titles[0]);

    // 강의 화면: 도구 막대·남은 시간·자막·알림
    await page.goto('https://www.udemy.com/course/test-course/learn/lecture/1001');
    await page.waitForSelector('.uxk-toolbar', { timeout: 15000 });
    const bar = await page.$$eval('.uxk-toolbar button', (n) => n.map((b) => b.textContent.trim()));
    check('한국어: 도구 막대 단추', ['이중 자막', '문장 반복', '대본 복사', '메모', '캡처', '넓게 보기', '자막 설정'].every((s) => bar.includes(s)), bar.join('|'));
    const tips = await page.$$eval('.uxk-toolbar button', (n) => n.map((b) => b.title));
    check('한국어: 단추 설명에 단축키가 붙음 (예: 속도 낮추기 (S))', tips.includes('속도 낮추기 (S)') && tips.some((t) => /^이중 자막 켜기\/끄기 \(V\)$/.test(t)), tips.slice(0, 4).join(' | '));
    await page.waitForSelector('.uxk-pill', { timeout: 8000 });
    const pill = await page.$eval('.uxk-pill', (n) => n.textContent);
    check('한국어: 남은 시간 (25분, 완료 1/3강)', /남은 25분/.test(pill) && /완료 1\/3강/.test(pill), pill);
    await page.waitForFunction(() => document.querySelector('video') && document.querySelector('video').readyState >= 2, null, { timeout: 10000 });
    await page.mouse.click(1200, 800);
    await page.keyboard.press('v');
    await page.waitForFunction(() => /이중 자막 켜짐/.test((document.querySelector('.uxk-indicator') || {}).textContent || ''), null, { timeout: 5000 });
    check('한국어: 이중 자막 켜짐 표시', true);
    await page.evaluate(() => { const v = document.querySelector('video'); v.pause(); v.currentTime = 1; });
    await page.waitForFunction(() => (document.querySelector('.uxk-sub1') || {}).textContent === 'Hello world', null, { timeout: 10000 });
    check('한국어: 자막 내용은 원문 그대로 (Hello world)', true);
    await page.keyboard.press('k');
    await page.waitForFunction(() => /문장 저장됨 \(총 1\)/.test(document.querySelector('.uxk-indicator').textContent), null, { timeout: 5000 });
    check('한국어: 문장 저장 알림', true);
    await page.keyboard.press('h');
    await page.waitForSelector('.uxk-modal', { timeout: 5000 });
    const help = await page.$eval('.uxk-modal', (n) => n.innerText);
    check('한국어: 단축키 도움말 창', help.includes('단축키') && help.includes('속도 +') && help.includes('Udemy 기본 단축키'), help.replace(/\s+/g, ' ').slice(0, 100));
    await page.keyboard.press('Escape');

    // 검색·강의 소개
    await page.goto('https://www.udemy.com/courses/search/?q=python');
    await page.waitForSelector('#card-owned .uxk-owned', { timeout: 8000 });
    const own = await page.$eval('#card-owned .uxk-owned', (n) => n.textContent);
    const arc = await page.$eval('#card-archived .uxk-owned', (n) => n.textContent);
    check('한국어: 검색 결과 "보유 중" 배지 (보관됨 포함)', /^보유 중 · 진행 \d+%/.test(own) && arc.includes('보관됨'), `${own} / ${arc}`);
    await page.goto('https://www.udemy.com/course/slug-101/');
    await page.waitForFunction(() => /최초 출시 2019-02-19/.test((document.querySelector('.uxk-info') || {}).textContent || ''), null, { timeout: 8000 });
    const info = await page.$eval('.uxk-info', (n) => n.textContent);
    check('한국어: 강의 소개 정보 상자', info.includes('이미 보유한 강의') && info.includes('Korean [Auto]'), info.slice(0, 120));

    // 설정 페이지
    const opt = await context.newPage();
    await opt.goto(`chrome-extension://${extId}/pages/options.html`);
    await opt.waitForSelector('#hk-body tr');
    const o = await opt.evaluate(() => ({ lang: document.documentElement.lang, title: document.title, nav: document.querySelector('nav').innerText, first: document.querySelector('#hk-body tr td').textContent, kpi: document.getElementById('kpis').innerText, sent: document.getElementById('sent-body').innerText, notes: document.getElementById('notes-body').innerText, stat: document.getElementById('stat-courses').innerText, hkLabel: document.querySelector('[data-hk]').getAttribute('aria-label') }));
    check('한국어: 설정 페이지 언어 표시와 제목', o.lang === 'ko' && o.title.includes('설정'), `${o.lang} ${o.title}`);
    check('한국어: 설정 메뉴·단축키 표·학습 기록', o.nav.includes('일반') && o.nav.includes('재생') && o.first === '속도 +' && o.kpi.includes('오늘') && o.kpi.includes('최근 7일') && o.hkLabel === '속도 + 단축키', `${o.first} | ${o.hkLabel}`);
    check('한국어: 저장한 문장 원문은 번역하지 않음', o.sent.includes('Hello world'), o.sent.replace(/\s+/g, ' ').slice(0, 80));
    check('한국어: 사용자 글 영역의 빈 상태 문구도 번역 (메모 없음·기록 없음)', o.notes.includes('메모 없음') && o.stat.includes('기록 없음'), `${o.notes.trim()} | ${o.stat.trim()}`);
    const sel = await opt.$eval('[data-k="ui.lang"]', (n) => [...n.options].map((x) => `${x.value}:${x.textContent}`).join(','));
    check('한국어: 언어 선택 상자 (자동·English·한국어)', sel === 'auto:자동 (브라우저 언어),en:English,ko:한국어', sel);

    // 팝업
    const pop = await context.newPage();
    await pop.goto(`chrome-extension://${extId}/pages/popup.html`);
    await pop.waitForSelector('#today-txt');
    const p = await pop.evaluate(() => ({ lang: document.documentElement.lang, text: document.body.innerText }));
    check('한국어: 팝업', p.lang === 'ko' && p.text.includes('오늘') && p.text.includes('내 학습 열기') && p.text.includes('화면 구조 점검') && /\d+분/.test(p.text), p.text.replace(/\s+/g, ' ').slice(0, 120));
    await pop.waitForSelector('#support:not([hidden]) a', { timeout: 5000 });
    const krSup = await pop.$$eval('#support a', (n) => n.map((a) => a.dataset.link));
    const supText = await pop.$eval('#support', (n) => n.innerText);
    const krWant = ['toss', 'kakaopay', 'support'].filter((k) => ({ toss: TOSS, kakaopay: KAKAOPAY, support: true })[k]);
    check('한국어: 팝업 후원 링크 (국내 송금 먼저, 해외 카드는 뒤)', /후원:/.test(supText) && krSup.join() === krWant.join() && supText.includes('해외 카드'), `${krSup.join()} | ${supText}`);
    await pop.close();

    // 새 소식 페이지
    const news = await context.newPage();
    await news.goto(`chrome-extension://${extId}/pages/news.html`);
    await news.waitForSelector('#support-btns a');
    const nk = await news.evaluate(() => ({ lang: document.documentElement.lang, title: document.title, h: [...document.querySelectorAll('h2')].map((n) => n.textContent), btn: document.querySelector('#support-btns a').textContent, never: document.querySelector('#news-never').textContent }));
    const qrK = TOSS_QR ? await news.waitForFunction(() => { const i = document.getElementById('toss-qr-img'); return !document.getElementById('toss-qr').hidden && i.complete && i.naturalWidth > 0; }, null, { timeout: 5000 }).then(() => true).catch(() => false) : true;
    check('한국어: 새 소식 페이지에 토스 QR (설정한 경우)', qrK);
    check('한국어: 새 소식 페이지 (제목·편지·후원 단추)', nk.lang === 'ko' && nk.title.includes('새 소식') && nk.h.join('|') === '새 소식|개발자의 편지' && nk.btn.includes('후원') && nk.never === '강의 화면에서 새 소식 알림 끄기', JSON.stringify(nk));
    await news.close();

    // 영어로 바꾸면 설정 페이지와 Udemy 화면이 영어로 돌아옴
    await opt.selectOption('[data-k="ui.lang"]', 'en');
    await opt.waitForFunction(() => document.documentElement.lang === 'en' && document.querySelector('#general h2').textContent === 'General', null, { timeout: 8000 });
    check('한국어→English 전환: 설정 페이지가 영어로 다시 그려짐', true);
    await page.goto('https://www.udemy.com/course/test-course/learn/lecture/1001');
    await page.waitForSelector('.uxk-toolbar', { timeout: 15000 });
    const barEn = await page.$$eval('.uxk-toolbar button', (n) => n.map((b) => b.textContent.trim()));
    check('언어를 English로 정하면 브라우저가 한국어여도 도구 막대가 영어', barEn.includes('Dual Subs') && barEn.includes('Copy Transcript'), barEn.join('|'));
  } finally {
    const list = [...missing];
    check('한국어: 번역이 빠진 영어 문장 없음 (콘솔 [UXK i18n missing] 기록)', list.length === 0, list.slice(0, 8).join(' || '));
    await context.close();
  }
}

(async () => {
  const t0 = Date.now();
  const { context, mock, sw, extId } = await launch();
  const page = await context.newPage();
  if (process.env.UXK_DEBUG_LOG) {
    await page.addInitScript(() => localStorage.setItem('uxk_debug', '1'));
    page.on('console', (m) => { if (/\[UXK\] (ratechange|speed)/.test(m.text())) console.log('    dbg', m.text().slice(0, 160)); });
  }
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('crash', () => console.log('!!! PAGE CRASH'));
  page.on('close', () => console.log('!!! PAGE CLOSE'));
  context.on('close', () => console.log('!!! CONTEXT CLOSE'));
  context.on('page', (p) => console.log('+ new page', p.url()));
  page.on('console', (m) => { if (m.type() === 'error' || /\[UXK\]/.test(m.text())) pageErrors.push('console: ' + m.text()); });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.udemy.com' });
  const sections = [['library', () => libraryTests(page, mock)], ['player', () => playerTests(page, mock, sw)], ['toolbar', () => toolbarTests(page, mock, sw)], ['catalog', () => catalogTests(page, sw)], ['options', () => optionsTests(context, sw, extId)]];
  for (const [name, fn] of sections) {
    try { await fn(); } catch (e) {
      check(`[${name}] 예외 없이 완료`, false, e.message.split('\n')[0]);
      await page.screenshot({ path: path.join(__dirname, `fail-${name}.png`) }).catch(() => {});
    }
  }
  const relevantErrors = pageErrors.filter((e) => !/mock 404|Failed to load resource/.test(e));
  check('페이지 콘솔 오류 없음', relevantErrors.length === 0, relevantErrors.slice(0, 5).join(' || '));
  await context.close();
  try { await fallbackTests(); } catch (e) { check('[fallback] 예외 없이 완료', false, e.message.split('\n')[0]); }
  try { await koreanTests(); } catch (e) { check('[한국어] 예외 없이 완료', false, e.message.split('\n')[0]); }
  const fail = results.filter((r) => !r.ok);
  console.log(`\n총 ${results.length}개 중 통과 ${results.length - fail.length}, 실패 ${fail.length} (${Math.round((Date.now() - t0) / 1000)}초)`);
  fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify(results, null, 2));
  process.exit(fail.length ? 1 : 0);
})();
