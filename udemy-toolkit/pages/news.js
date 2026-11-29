/* 새 소식 페이지: 큰 업데이트의 바뀐 점 + 개발자 편지 + 후원 링크. 후원과 관계없이 모든 기능은 무료다 */
(async () => {
  const UXK = globalThis.UXK;
  const $ = (s) => document.querySelector(s);
  $('#ver').textContent = 'v' + chrome.runtime.getManifest().version;
  UXK.i18n.initPage(await UXK.getSettings());

  // 후원 링크: 화면 언어에 맞춰 (한국어면 카카오페이 등 국내 송금을 먼저). 첫 번째만 강조
  const links = UXK.supportLinks();
  links.forEach((l, i) => $('#support-btns').append(UXK.el('a', { class: 'btn' + (i ? '' : ' primary'), href: l.url, target: '_blank', rel: 'noopener', 'data-link': l.key, text: l.label })));
  $('#support-btns').hidden = !links.length;
  // 토스 QR: 한국어 화면에서만. 토스 송금 링크는 휴대폰 앱에서만 열려서, PC에서는 QR을 띄워 휴대폰으로 찍게 한다
  const qr = UXK.i18n.lang() === 'ko' && UXK.LINKS.tossQr;
  if (qr) { $('#toss-qr-img').src = chrome.runtime.getURL(UXK.LINKS.tossQr); $('#toss-qr').hidden = false; }
  $('#kr-note').hidden = !(qr && links.some((l) => l.key === 'kakaopay')); // 카카오페이·토스가 다 있을 때만 안내

  // 편지 끝: 바라는 기능을 묻는다 (의견 설문지)
  if (UXK.LINKS.feedback) { $('#idea-link').href = UXK.feedbackUrl('idea'); $('#ask-idea').hidden = false; }

  // 강의 화면의 새 소식 알림 끄기 (이 페이지와 ⋯ 메뉴의 링크는 그대로)
  const never = $('#news-never'), done = $('#news-never-done');
  const showOff = () => { never.disabled = true; done.textContent = UXK.t('Update notes are off. You can still open this page from the ⋯ menu.'); };
  const fb = (await UXK.local.get(UXK.KEYS.feedback, {})) || {};
  if (fb.newsNever) showOff();
  never.onclick = async () => { await UXK.local.update(UXK.KEYS.feedback, (o) => ({ ...(o || {}), newsNever: true }), {}); showOff(); };

  if (location.hash) { const t = document.querySelector(location.hash); if (t) t.scrollIntoView(); }
})();
