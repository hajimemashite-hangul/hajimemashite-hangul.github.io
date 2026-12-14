// はじめまして韓国語 — 書籍『ハングル、はじめまして。』連動アプリ
// 本の各課のQR → #lesson-<n>-quiz（または ?lesson=<n>）で、その課の音声つき問題に直接入る。

const $app = document.getElementById('app');
const PROGRESS_KEY = 'hjm-progress-v1';
const SETTINGS_KEY = 'hjm-settings-v1';

// 保存はできない環境もあるので、失敗しても動き続ける
function load(key) { try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { return {}; } }
function store(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 保存なしで続行 */ } }
// 内部の「#/lesson/5/quiz」形式を、共有できる「#lesson-5-quiz」形式に変換
const link = (p) => '#' + String(p).replace(/^#?\/?/, '').replace(/\//g, '-');

const state = {
  curriculum: null,
  cache: new Map(),
  settings: { slow: false, kana: true, ...load(SETTINGS_KEY) },
  quiz: null,
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const saveSettings = () => store(SETTINGS_KEY, state.settings);
const progress = () => load(PROGRESS_KEY);
const saveProgress = (id, score, total) => {
  const p = progress();
  const prev = p[id];
  if (!prev || score / total >= prev.score / prev.total) p[id] = { score, total, at: Date.now() };
  store(PROGRESS_KEY, p);
};

/* ---------- 音声（収録音声。ないものは端末の読み上げ） ---------- */
const tts = {
  voice: null,
  clips: {},
  run: 0,
  player: new Audio(),
  supported: 'speechSynthesis' in window,
  init() {
    fetch('data/voice.json').then((r) => (r.ok ? r.json() : {})).then((m) => { this.clips = m; }).catch(() => {});
    if (!this.supported) return;
    const pick = () => {
      const voices = speechSynthesis.getVoices();
      this.voice = voices.find((v) => /^ko(-|_|$)/i.test(v.lang)) || null;
    };
    pick();
    speechSynthesis.addEventListener?.('voiceschanged', pick);
  },
  stop() {
    this.run++;
    this.player.pause();
    if (this.supported) speechSynthesis.cancel();
  },
  // 「？」は抑揚が変わるので、句点だけ無視して収録音声を探す
  clip(text) {
    const id = this.clips[text.trim().replace(/\.$/, '')];
    return id && `voice/${id}.m4a`;
  },
  // 「가 나 다」「가・카・까」は1つずつ、「한국어 → [한구거]」は左側の語を収録音声で読む
  parts(text) {
    const word = text.split('→')[0].replace(/\s*[\[（][^\]）]*[\]）]/g, '').trim();
    if (this.clip(word)) return [word];
    const chars = word.split(/[\s・]+/);
    const single = word.includes('・') || (chars.length > 2 && chars.every((c) => c.length === 1));
    return single && chars.every((c) => this.clip(c)) ? chars : [text];
  },
  say(text, done) {
    const read = () => {
      if (!this.supported) return done();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ko-KR';
      if (this.voice) u.voice = this.voice;
      u.rate = state.settings.slow ? 0.6 : 0.9;
      u.onend = u.onerror = done;
      this.current = u;
      speechSynthesis.speak(u);
    };
    const src = this.clip(text);
    if (!src) return read();
    const a = this.player;
    const run = this.run;
    let failed = false;
    const fallback = () => { if (!failed && run === this.run) { failed = true; read(); } };
    a.onended = done;
    a.onerror = fallback;
    a.src = src;
    a.defaultPlaybackRate = a.playbackRate = state.settings.slow ? 0.7 : 1;
    a.preservesPitch = a.webkitPreservesPitch = true;
    a.play().catch(fallback);
  },
  speak(texts, btn) {
    this.stop();
    const run = this.run;
    const list = (Array.isArray(texts) ? texts : [texts]).flatMap((t) => this.parts(t));
    document.querySelectorAll('[aria-busy="true"]').forEach((b) => b.removeAttribute('aria-busy'));
    if (btn) btn.setAttribute('aria-busy', 'true');
    let i = 0;
    const next = () => {
      if (run !== this.run) return;
      // 続けて読むときは、1つずつ聞き取れるように間をあける
      if (i < list.length) this.say(list[i++], () => setTimeout(next, i < list.length ? 400 : 0));
      else if (btn) btn.removeAttribute('aria-busy');
    };
    next();
  },
};

/* ---------- 部品 ---------- */
const icon = {
  play: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>',
  back: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
};
const underline = '<svg aria-hidden="true" viewBox="0 0 270 12" preserveAspectRatio="none" fill="none"><path d="M3 7 C 48 2, 96 10, 146 6 S 236 3, 266 8" stroke="#2F5A8A" stroke-width="3" stroke-linecap="round"/></svg>';

const playBtn = (text, label, sm = false) =>
  `<button class="play${sm ? ' sm' : ''}" data-act="say" data-text="${esc(text)}" aria-label="${esc(label || '音声を聞く')}">${icon.play}</button>`;

// 語ごとにルビ（読みの区切りが合わないときは文全体に1つ）
const ruby = (ko, kana) => {
  const k = ko.split(' ');
  const r = (kana || '').split(' ');
  if (k.length === r.length) return k.map((w, i) => `<ruby>${esc(w)}<rt>${esc(r[i])}</rt></ruby>`).join(' ');
  return `<ruby>${esc(ko)}<rt>${esc(kana)}</rt></ruby>`;
};

const header = (backHref, backLabel) => `
  <div class="top">
    ${backHref ? `<a class="back" href="${link(backHref)}">${icon.back}${esc(backLabel)}</a>` : '<span class="label" aria-label="韓国語 入門"><span>韓国語</span><span>入門</span></span>'}
    <span class="small sub">はじめまして韓国語</span>
  </div>`;

const voiceNotice = () =>
  !tts.supported
    ? '<p class="notice">この端末では音声読み上げが使えません。</p>'
    : !tts.voice
      ? '<p class="notice">韓国語の音声が見つからない場合は、端末の設定で韓国語の読み上げ音声を追加してください。</p>'
      : '';

/* ---------- データ ---------- */
async function loadCurriculum() {
  if (!state.curriculum) state.curriculum = await (await fetch('data/curriculum.json')).json();
  return state.curriculum;
}
async function loadUnit(kind, id) {
  const c = await loadCurriculum();
  const meta = kind === 'lesson' ? c.lessons.find((l) => String(l.id) === String(id)) : c.hangul.find((h) => h.id === id);
  if (!meta) return { meta: null, data: null };
  if (!meta.data) return { meta, data: null };
  if (!state.cache.has(meta.data)) state.cache.set(meta.data, await (await fetch('data/' + meta.data)).json());
  return { meta, data: state.cache.get(meta.data) };
}
const unitKey = (kind, id) => (kind === 'lesson' ? `L${id}` : id);

/* ---------- 画面：ホーム ---------- */
async function renderHome() {
  const c = await loadCurriculum();
  const p = progress();
  const open = [...c.hangul, ...c.lessons].filter((u) => u.data).length;
  const done = Object.keys(p).length;

  const unitRow = (kind, u, num, title, sub) => {
    const key = unitKey(kind, u.id);
    const rec = p[key];
    const href = kind === 'lesson' ? `#/lesson/${u.id}` : `#/hangul/${u.id}`;
    const meta = !u.data
      ? '準備中'
      : rec
        ? `<span class="done">${rec.score}/${rec.total}</span>`
        : `p.${u.pages[0]}`;
    return `<li><button class="unit card" ${u.data ? `data-act="go" data-href="${href}"` : 'disabled'}>
      <span class="num">${num}</span>
      <span class="ttl">${esc(title)}${sub ? `<span class="ko">${esc(sub)}</span>` : ''}</span>
      <span class="meta">${meta}</span></button></li>`;
  };

  $app.innerHTML = `
    ${header()}
    <h1><span class="title-under">はじめまして韓国語${underline}</span></h1>
    <p class="progress-line">書籍『${esc(c.title)}』の各課と連動しています。<br>全${open}単元・挑戦済み ${done}</p>

    <section class="section">
      <h2>ハングル編</h2>
      <ul class="unit-list">${c.hangul.map((h, i) => unitRow('hangul', h, `<b>${i + 1}</b>`, h.title, '')).join('')}</ul>
    </section>

    <section class="section">
      <h2>本編</h2>
      ${c.chapters.map((ch) => `
        <p class="chapter-name">第${ch.id}章　${esc(ch.title)}</p>
        <ul class="unit-list">${ch.lessons.map((n) => {
          const l = c.lessons[n - 1];
          return unitRow('lesson', l, `第<b>${l.id}</b>`, l.title, l.phrase);
        }).join('')}</ul>`).join('')}
    </section>
    <p class="book-ref" style="margin-top:32px;font-size:13px"><a class="foot" href="https://hajimemashite-hangul.github.io/support.html">サポート</a><a class="foot" href="https://hajimemashite-hangul.github.io/privacy.html">プライバシーポリシー</a></p>`;
}

/* ---------- 本の音声（本のイヤホンマークの番号と同じ） ---------- */
function tracks(kind, data) {
  const no = kind === 'lesson' ? String(data.id).padStart(2, '0') : data.id;
  const listen = data.exercises.filter((e) => e.type === 'listen').map((e) => e.audio);
  const words = data.vocab.map((v) => v.ko);
  const list = kind === 'lesson'
    ? [['フレーズ', [data.phrase.ko]], ['会話', data.dialogue.lines.map((l) => l.ko)], ['単語', words], ['聞き取り', listen]]
    : [['文字と音', data.id === 'H1' || data.id === 'H7' || data.id === 'H8' ? [data.phrase.ko] : data.phrase.ko.split(' ')], ['ことば', words], ['聞き取り', listen]];
  return list.map(([name, texts], i) => ({ no: `${no}-${i + 1}`, name, texts }));
}
const circled = (i) => '①②③④⑤⑥⑦⑧⑨'[i];
function trackList(kind, data) {
  state.tracks = tracks(kind, data);
  return `
    <section class="section" id="audio">
      <h2>本の音声</h2>
      <p class="small sub" style="margin:0 0 8px">本のイヤホンマークの番号を選ぶと、音声が流れます。</p>
      <ul class="tracks card">${state.tracks.map((t, i) => `
        <li><div class="track"><span class="no">${t.no}</span><span>${t.name}</span><button class="play" data-act="track" data-i="${i}" aria-label="${t.no} ${t.name}を聞く">${icon.play}</button></div>
        ${t.name === '聞き取り' && t.texts.length > 1 ? `<div class="items">${t.texts.map((_, k) => `<button class="toggle" data-act="track" data-i="${i}" data-k="${k}" aria-label="${t.no} の${k + 1}番を聞く">${circled(k)}</button>`).join('')}</div>` : ''}</li>`).join('')}
      </ul>
    </section>`;
}

/* ---------- 画面：レッスン ---------- */
async function renderUnit(kind, id) {
  const { meta, data } = await loadUnit(kind, id);
  if (!data) return renderMissing();
  const key = unitKey(kind, id);
  const label = kind === 'lesson' ? `第${meta.id}課` : `ハングル編 ${meta.id.slice(1)}`;
  const g = data.grammar || [];
  const d = data.dialogue;

  $app.innerHTML = `
    ${header('#/', '目次')}
    <div class="${state.settings.kana ? '' : 'hide-kana'}">
      <p class="small sub" style="margin:0 0 4px">${label}　${esc(data.goal)}</p>
      <h1>${esc(meta.title)}</h1>

      <div class="card phrase section" style="margin-top:20px">
        <div>
          <p class="big ko">${ruby(data.phrase.ko, data.phrase.kana)}</p>
          <p class="small sub" style="margin:0">${esc(data.phrase.ja)}</p>
        </div>
        ${playBtn(data.phrase.ko, '今日のフレーズを聞く')}
      </div>
      <div class="toggles">
        <button class="toggle" data-act="slow" aria-pressed="${state.settings.slow}">ゆっくり再生</button>
        <button class="toggle" data-act="kana" aria-pressed="${state.settings.kana}">カタカナ読みを表示</button>
      </div>
      ${voiceNotice()}
      ${trackList(kind, data)}

      ${g.map((gr) => `
        <section class="section">
          <h2>${esc(gr.title)}</h2>
          <div class="card grammar">
            <p>${esc(gr.explanation)}</p>
            ${gr.examples.map((e) => `
              <div class="ex"><div><div class="ko">${ruby(e.ko, e.kana)}</div><div class="ja">${esc(e.ja)}</div></div>${playBtn(e.ko, e.ja, true)}</div>`).join('')}
          </div>
        </section>`).join('')}

      ${data.pronunciation ? `
        <section class="section">
          <h2>発音　${esc(data.pronunciation.rule)}</h2>
          <div class="card grammar"><p class="ko" style="font-size:17px;font-weight:700">${esc(data.pronunciation.ko)}</p><p style="margin:0">${esc(data.pronunciation.explanation)}</p></div>
        </section>` : ''}

      ${d ? `
        <section class="section">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
            <h2 style="margin:0">会話　<span class="small sub" style="font-weight:500">${esc(d.scene)}</span></h2>
            <button class="toggle" data-act="sayall">通して聞く</button>
          </div>
          <div style="margin-top:8px;border-top:1px solid var(--ink)">
            ${d.lines.map((ln) => `
              <div class="line"><span class="who ko">${esc(ln.who)}</span>
                <div><div class="ko">${ruby(ln.ko, ln.kana)}</div><div class="ja">${esc(ln.ja)}</div></div>
                ${playBtn(ln.ko, ln.ja, true)}</div>`).join('')}
          </div>
        </section>` : ''}

      ${data.vocab ? `
        <section class="section">
          <h2>単語</h2>
          <div class="vocab">${data.vocab.map((v) => `
            <button class="card" data-act="say" data-text="${esc(v.ko)}" aria-label="${esc(v.ko)}　${esc(v.ja)}を聞く"><span class="ko">${esc(v.ko)}</span><span class="ja">${esc(v.ja)}</span></button>`).join('')}
          </div>
        </section>` : ''}

      <section class="section">
        <button class="primary" data-act="go" data-href="#/${kind}/${id}/quiz">この課の問題に挑戦する（${data.exercises.length}問）</button>
        ${progress()[key] ? `<p class="book-ref">前回の結果　${progress()[key].score}/${progress()[key].total}</p>` : ''}
        <p class="book-ref">本では p.${meta.pages[0]}〜${meta.pages[1]}</p>
      </section>
    </div>`;
  state.dialogue = d ? d.lines.map((l) => l.ko) : [];
}

/* ---------- 画面：問題 ---------- */
function shuffle(arr, avoid) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  if (avoid && a.join('|') === avoid.join('|')) a.reverse();
  return a;
}

async function startQuiz(kind, id) {
  const { meta, data } = await loadUnit(kind, id);
  if (!data) return renderMissing();
  state.quiz = { kind, id, meta, data, i: 0, score: 0, answered: false, picked: [], pool: null, perm: null };
  renderQuestion(true);
}

function renderQuestion(autoplay = false) {
  const q = state.quiz;
  const ex = q.data.exercises[q.i];
  const total = q.data.exercises.length;
  const label = q.kind === 'lesson' ? `第${q.meta.id}課` : `ハングル編 ${q.meta.id.slice(1)}`;
  if (ex.type === 'order' && !q.pool) q.pool = shuffle(ex.tokens, ex.answer);

  let body = '';
  let controls = '';
  if (ex.type === 'listen') {
    body = `${playBtn(ex.audio, 'もう一度聞く')}<span class="small sub">ボタンを押すと、何度でも聞けます</span>`;
    controls = choiceList(ex, ex.choicesAreKo);
  } else if (ex.type === 'fill') {
    const filled = q.answered ? `<span class="blank">${esc(ex.options[ex.answer])}</span>` : '<span class="blank">&nbsp;</span>';
    body = `<div class="ko-big ko">${esc(ex.ko).replace('___', filled)}</div><span class="small sub">${esc(ex.ja)}</span>`;
    controls = choiceList(ex, true, true);
  } else if (ex.type === 'choice') {
    body = `<span class="small sub">${esc(ex.prompt)}</span>`;
    controls = choiceList(ex, true);
  } else if (ex.type === 'order') {
    body = `<span class="small sub">${esc(ex.ja)}</span>
      <div class="answer-line">${q.picked.map((t, k) => `<button class="token placed" data-act="unpick" data-k="${k}" ${q.answered ? 'disabled' : ''}>${esc(t)}</button>`).join('')}</div>`;
    const left = q.pool.filter((t) => !q.picked.includes(t));
    controls = `<div class="tokens">${left.map((t) => `<button class="token" data-act="pick" data-t="${esc(t)}" ${q.answered ? 'disabled' : ''}>${esc(t)}</button>`).join('')}</div>
      ${q.answered ? '' : `<div class="actions"><button class="primary" data-act="check-order" ${q.picked.length === ex.answer.length ? '' : 'disabled'}>答え合わせ</button></div>`}`;
  } else if (ex.type === 'speak') {
    body = `<div class="ko-big ko">${ruby(ex.ko, ex.kana)}</div><span class="small sub">${esc(ex.ja)}</span>${playBtn(ex.ko, 'お手本を聞く')}`;
    controls = q.answered ? '' : `<div class="actions">
      <button class="primary" data-act="self" data-ok="1">お手本のように言えた</button>
      <button class="secondary" data-act="say" data-text="${esc(ex.ko)}">もう一度お手本を聞く</button></div>`;
  }

  $app.innerHTML = `
    ${header(`#/${q.kind}/${q.id}`, label)}
    ${q.i === 0 && !q.answered ? `<a class="to-audio" href="${link(`#/${q.kind}/${q.id}/audio`)}">${icon.play}<span>本の音声を聞く</span></a>` : ''}
    <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${q.i}" aria-label="進み具合"><i style="width:${(q.i / total) * 100}%"></i></div>
    <p class="small sub" style="margin:0 0 4px">${q.i + 1} / ${total}</p>
    <p class="q-prompt">${ex.type === 'choice' ? '正しいものを選ぼう' : esc(ex.prompt)}</p>
    <div class="card q-body ${state.settings.kana ? '' : 'hide-kana'}">${body}</div>
    ${controls}
    ${q.answered ? feedback(ex) : ''}
    ${voiceNotice()}`;

  if (autoplay && ex.type === 'listen') tts.speak(ex.audio, $app.querySelector('.play'));
  if (q.answered) $app.querySelector('[data-act="next"]')?.focus();
}

function choiceList(ex, ko, row = false) {
  const q = state.quiz;
  const list = ex.choices || ex.options;
  // 並び順だけ毎回シャッフル（data-k は元の番号のまま。答え合わせ後も同じ並びを保つ）
  if (!q.perm) q.perm = shuffle(list.map((_, k) => k));
  return `<div class="choices${row ? ' row' : ''}">${q.perm.map((k) => choiceBtn(list[k], k, ex.answer, ko)).join('')}</div>`;
  function choiceBtn(text, k, answer, isKo) {
    let cls = 'choice' + (isKo ? ' ko' : '');
    if (q.answered) {
      if (k === answer) cls += ' correct';
      else if (k === q.chosen) cls += ' wrong';
    }
    return `<button class="${cls}" data-act="answer" data-k="${k}" ${q.answered ? 'disabled' : ''}>${esc(text)}</button>`;
  }
}

function correctText(ex) {
  if (ex.type === 'order') return ex.answer.join(' ');
  if (ex.type === 'fill') return ex.ko.replace('___', ex.options[ex.answer]);
  if (ex.type === 'speak') return ex.ko;
  return (ex.choices || ex.options)[ex.answer];
}

function feedback(ex) {
  const q = state.quiz;
  const last = q.i === q.data.exercises.length - 1;
  const ok = q.lastOk;
  const say = ex.type === 'listen' ? ex.audio : ex.type === 'fill' || ex.type === 'order' || ex.type === 'speak' ? correctText(ex) : null;
  return `<div class="feedback ${ok ? 'ok' : 'ng'}" role="status">
      <b>${ok ? '正解' : '正解は'}</b>
      ${ok || (say && say === correctText(ex)) ? '' : `<span class="${ex.type === 'listen' && !ex.choicesAreKo ? '' : 'ko'}">${esc(correctText(ex))}</span>`}
      ${say ? `<div style="display:flex;align-items:center;gap:8px;margin-top:8px"><span class="ko">${esc(say)}</span>${playBtn(say, '聞く', true)}</div>` : ''}
    </div>
    <div class="actions"><button class="primary" data-act="next">${last ? '結果を見る' : '次へ'}</button></div>`;
}

function answer(ok, chosen) {
  const q = state.quiz;
  q.answered = true;
  q.lastOk = ok;
  q.chosen = chosen;
  if (ok) q.score++;
  const ex = q.data.exercises[q.i];
  renderQuestion();
  if (ex.type === 'fill' || ex.type === 'order') tts.speak(correctText(ex));
}

function next() {
  const q = state.quiz;
  if (q.i < q.data.exercises.length - 1) {
    Object.assign(q, { i: q.i + 1, answered: false, picked: [], pool: null, perm: null, chosen: null });
    renderQuestion(true);
  } else {
    renderResult();
  }
}

function renderResult() {
  const q = state.quiz;
  const total = q.data.exercises.length;
  saveProgress(unitKey(q.kind, q.id), q.score, total);
  const c = state.curriculum;
  const nextLesson = q.kind === 'lesson' ? c.lessons.find((l) => l.id === q.meta.id + 1 && l.data) : null;
  $app.innerHTML = `
    ${header(`#/${q.kind}/${q.id}`, q.kind === 'lesson' ? `第${q.meta.id}課` : 'ハングル編')}
    <div class="card result">
      <p class="small sub" style="margin:0">${esc(q.meta.title)}</p>
      <p class="score">${q.score}<span style="font-size:36px"> / ${total}</span></p>
      <p style="margin:0">${q.score === total ? '全問正解です。本の書きこみノートで仕上げましょう。' : 'まちがえた問題は、もう一度聞いてみましょう。'}</p>
    </div>
    <div class="actions">
      <button class="primary" data-act="go" data-href="${nextLesson ? `#/lesson/${nextLesson.id}` : '#/'}">${nextLesson ? `第${nextLesson.id}課へ進む` : '目次にもどる'}</button>
      <button class="secondary" data-act="retry">もう一度挑戦する</button>
    </div>`;
}

function renderMissing() {
  $app.innerHTML = `${header('#/', '目次')}<div class="card result"><p>この単元は準備中です。</p></div>`;
}

/* ---------- ルーティング ---------- */
async function route() {
  // 本のQR（?lesson=5 または ?unit=H2）からの入口
  const params = new URLSearchParams(location.search);
  if (params.get('lesson') || params.get('unit')) {
    const target = params.get('lesson') ? `#lesson-${params.get('lesson')}-quiz` : `#hangul-${params.get('unit')}-quiz`;
    history.replaceState(null, '', location.pathname + target);
  }
  tts.stop();
  const [kind, id, sub] = location.hash.replace(/^#\/?/, '').split(/[\/-]/);
  try {
    if ((kind === 'lesson' || kind === 'hangul') && id) {
      if (sub === 'quiz') await startQuiz(kind, id);
      else await renderUnit(kind, id);
    } else {
      await renderHome();
    }
  } catch (e) {
    console.error(e);
    $app.innerHTML = `${header('#/', '目次')}<div class="card result"><p>読み込みに失敗しました。通信状態を確かめてください。</p></div>`;
  }
  window.scrollTo(0, 0);
  if (sub === 'audio') document.getElementById('audio')?.scrollIntoView();
}

$app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const q = state.quiz;
  if (act === 'go') location.hash = link(el.dataset.href);
  else if (act === 'say') tts.speak(el.dataset.text, el.classList.contains('play') ? el : el.querySelector('.play'));
  else if (act === 'track') {
    const t = state.tracks[el.dataset.i].texts;
    tts.speak(el.dataset.k ? t[el.dataset.k] : t, el);
  } else if (act === 'sayall') tts.speak(state.dialogue, el);
  else if (act === 'slow' || act === 'kana') {
    state.settings[act] = !state.settings[act];
    saveSettings();
    el.setAttribute('aria-pressed', state.settings[act]);
    if (act === 'kana') el.closest('.toggles').parentElement.classList.toggle('hide-kana', !state.settings.kana);
  } else if (act === 'answer') {
    const ex = q.data.exercises[q.i];
    const k = Number(el.dataset.k);
    answer(k === ex.answer, k);
  } else if (act === 'pick') {
    q.picked.push(el.dataset.t);
    renderQuestion();
  } else if (act === 'unpick') {
    q.picked.splice(Number(el.dataset.k), 1);
    renderQuestion();
  } else if (act === 'check-order') {
    const ex = q.data.exercises[q.i];
    answer(q.picked.join('|') === ex.answer.join('|'));
  } else if (act === 'self') answer(true);
  else if (act === 'next') next();
  else if (act === 'retry') startQuiz(q.kind, q.id);
});

window.addEventListener('hashchange', route);
tts.init();
route();

// 独自ホスティング時のみオフライン対応（埋め込み表示では使えないので無視）
try {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
} catch { /* 使えない環境 */ }
