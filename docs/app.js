const STORAGE_KEY = 'wse_foundation_studio_v1';

const state = {
  foundation: null,
  manifest: null,
  advUnit: null,
  advMode: 'listen',
  advIdx: 0,
  advDialogueIdx: 0,
  advRevealed: false,
  mediaRecorder: null,
  recBlobUrl: null,

  // Active WSE Runner session
  runnerMode: null, // 'stage' | 'mistakes'
  activeStage: null,
  queue: [],
  retryQueue: [],
  inRetryRound: false,
  qIndex: 0,
  answeredCorrectly: false,
  missedInRound: new Set(),
  // Per-question interactive state
  orderPicked: [],
  orderShuffled: [],
  poolFilled: [],
  poolActiveSlot: 0,
  matchSelectedLeft: null,
  matchRightOrder: [],
  matchMatchedIds: new Set(),

  progress: loadProgress()
};

const audioEl = document.getElementById('globalAudio');

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function loadProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {
    mastered: {},      // qId -> true
    stagesPassed: {},  // stageId -> true
    mistakes: {},      // qId -> { streak: 0, misses: N }
    dailySeconds: {}
  };
}

function saveProgress() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress));
  } catch {}
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function playUrl(url, rate = 1, barFillEl = null) {
  audioEl.pause();
  audioEl.src = url;
  audioEl.playbackRate = rate;
  audioEl.ontimeupdate = () => {
    if (barFillEl && audioEl.duration) {
      barFillEl.style.width = `${Math.min(100, (audioEl.currentTime / audioEl.duration) * 100)}%`;
    }
  };
  audioEl.onended = () => {
    if (barFillEl) barFillEl.style.width = '100%';
  };
  audioEl.play().catch(() => {});
}

function foundationAudioUrl(id) {
  return `./audio/foundation/${id}.mp3`;
}

// Active daily timer
setInterval(() => {
  if (document.visibilityState === 'visible') {
    const k = todayKey();
    state.progress.dailySeconds[k] = (state.progress.dailySeconds[k] || 0) + 1;
    if (state.progress.dailySeconds[k] % 5 === 0) saveProgress();
    updateTimerUI();
  }
}, 1000);

function updateTimerUI() {
  const secs = state.progress.dailySeconds[todayKey()] || 0;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  document.getElementById('dailyTimeText').textContent =
    `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function findQuestionById(qId) {
  for (const st of state.foundation.stages) {
    for (const q of st.questions) {
      if (q.id === qId) return { stage: st, q };
    }
  }
  return null;
}

// ============ NAVIGATION ============
function showView(viewName) {
  audioEl.pause();
  const topbar = document.getElementById('mainTopbar');
  const isRunner = viewName === 'runner';
  topbar.classList.toggle('hidden', isRunner);

  ['foundation', 'runner', 'mistakes', 'commute', 'advanced'].forEach(v => {
    document.getElementById(`view-${v}`).classList.toggle('hidden', v !== viewName);
  });

  document.querySelectorAll('.wse-nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  if (viewName === 'foundation') renderFoundationMap();
  if (viewName === 'mistakes') renderMistakesView();
  if (viewName === 'advanced') renderAdvancedLab();
}

// ============ VIEW 1: FOUNDATION MAP ============
function renderFoundationMap() {
  const stages = state.foundation.stages;
  const totalQs = stages.reduce((s, st) => s + st.questions.length, 0);
  const masteredQs = Object.keys(state.progress.mastered).length;
  const passedStages = stages.filter(st => state.progress.stagesPassed[st.id]).length;
  const mistakeIds = Object.keys(state.progress.mistakes);

  document.getElementById('heroStagesDone').textContent = `${passedStages} / ${stages.length}`;
  document.getElementById('heroMastered').textContent = `${masteredQs} / ${totalQs}`;

  const navBadge = document.getElementById('navMistakeBadge');
  navBadge.textContent = mistakeIds.length;
  navBadge.classList.toggle('hidden', mistakeIds.length === 0);

  const banner = document.getElementById('homeMistakeBanner');
  banner.classList.toggle('hidden', mistakeIds.length === 0);
  document.getElementById('homeMistakeCount').textContent = mistakeIds.length;

  const grid = document.getElementById('stageGrid');
  grid.innerHTML = stages
    .map(st => {
      const doneCount = st.questions.filter(q => state.progress.mastered[q.id]).length;
      const pct = Math.round((doneCount / st.questions.length) * 100);
      const passed = Boolean(state.progress.stagesPassed[st.id]);
      return `
        <div class="stage-card ${passed ? 'passed' : ''}">
          <div>
            <div class="stage-card-top">
              <span class="stage-level-tag">${escapeHtml(st.levelTag)}</span>
              <span class="stage-status-pill ${passed ? 'done' : ''}">
                ${passed ? '✓ Passed' : `${doneCount} / ${st.questions.length}`}
              </span>
            </div>
            <h3 class="stage-title">${escapeHtml(st.title)}</h3>
            <p class="stage-zh">${escapeHtml(st.zhTitle)}</p>
            <p class="stage-desc">${escapeHtml(st.summary)}</p>
            <div class="stage-progress-track">
              <div class="stage-progress-fill" style="width:${pct}%"></div>
            </div>
          </div>
          <div>
            <button class="wse-btn-primary" style="width:100%;" data-start-stage="${st.id}">
              ${passed ? '🔄 Practice Again' : doneCount > 0 ? 'Continue Stage →' : 'Start Stage →'}
            </button>
          </div>
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('button[data-start-stage]').forEach(btn => {
    btn.addEventListener('click', () => startStage(btn.dataset.startStage));
  });
}

// ============ VIEW 2: WSE EXERCISE RUNNER ============
function startStage(stageId) {
  const st = state.foundation.stages.find(s => s.id === stageId);
  if (!st) return;
  state.runnerMode = 'stage';
  state.activeStage = st;
  state.queue = [...st.questions];
  state.retryQueue = [];
  state.inRetryRound = false;
  state.qIndex = 0;
  state.missedInRound = new Set();
  showView('runner');
  renderCurrentQuestion();
}

function startMistakeDrill() {
  const ids = Object.keys(state.progress.mistakes);
  if (!ids.length) return;
  const qs = ids.map(id => findQuestionById(id)?.q).filter(Boolean);
  state.runnerMode = 'mistakes';
  state.activeStage = { id: 'mistakes', title: 'Mistake Review Drill', number: 0 };
  state.queue = shuffle(qs);
  state.retryQueue = [];
  state.inRetryRound = false;
  state.qIndex = 0;
  state.missedInRound = new Set();
  showView('runner');
  renderCurrentQuestion();
}

function renderRunnerHeader() {
  const title =
    state.runnerMode === 'stage'
      ? `Stage ${state.activeStage.number} | ${state.activeStage.title.replace(/^Stage \d+ · /, '')}`
      : 'Mistake Review Drill · 错题反复刷';
  document.getElementById('runnerTitle').textContent = title;
  document.getElementById('runnerFraction').textContent = `${state.qIndex + 1} / ${state.queue.length}`;

  const dots = document.getElementById('runnerDots');
  dots.innerHTML = state.queue
    .map((q, idx) => {
      let cls = 'r-dot';
      if (idx === state.qIndex) cls += ' current';
      else if (idx < state.qIndex) cls += state.missedInRound.has(q.id) ? ' wrong' : ' done';
      return `<span class="${cls}"></span>`;
    })
    .join('');
}

function renderCurrentQuestion() {
  audioEl.pause();
  const q = state.queue[state.qIndex];
  state.answeredCorrectly = false;

  document.getElementById('runnerCard').classList.remove('hidden');
  document.getElementById('stageCompleteCard').classList.add('hidden');
  document.getElementById('retryRoundBanner').classList.toggle('hidden', !state.inRetryRound);

  renderRunnerHeader();

  document.getElementById('activityCode').textContent = `Activity ${q.activity}`;
  document.getElementById('activityInstruction').textContent = q.instruction;
  document.getElementById('boostBadge').classList.toggle('hidden', !q.boost);

  // Reset Chinese hint to HIDDEN by default (pure English first!)
  const hintBox = document.getElementById('zhHintBox');
  const hintBtn = document.getElementById('toggleZhHintBtn');
  hintBox.textContent = q.zhHint || '';
  hintBox.classList.add('hidden');
  hintBtn.classList.remove('active');

  // Hide feedback & post-audio & action buttons
  document.getElementById('feedbackCard').classList.add('hidden');
  document.getElementById('postAudioBar').classList.add('hidden');
  document.getElementById('checkBtn').classList.add('hidden');
  document.getElementById('continueBtn').classList.add('hidden');

  const content = document.getElementById('questionContent');
  content.innerHTML = '';

  if (q.type === 'choose') renderChooseQuestion(q, content);
  else if (q.type === 'listen_choose') renderListenChooseQuestion(q, content);
  else if (q.type === 'order') renderOrderQuestion(q, content);
  else if (q.type === 'pool') renderPoolQuestion(q, content);
  else if (q.type === 'match') renderMatchQuestion(q, content);
}

function markMistake(q) {
  state.missedInRound.add(q.id);
  if (!state.retryQueue.some(x => x.id === q.id)) {
    state.retryQueue.push(q);
  }
  const prev = state.progress.mistakes[q.id] || { streak: 0, misses: 0 };
  state.progress.mistakes[q.id] = { streak: 0, misses: prev.misses + 1 };
  saveProgress();
}

function markCorrect(q) {
  state.answeredCorrectly = true;
  state.progress.mastered[q.id] = true;

  if (state.progress.mistakes[q.id]) {
    if (state.runnerMode === 'mistakes') {
      state.progress.mistakes[q.id].streak = (state.progress.mistakes[q.id].streak || 0) + 1;
      if (state.progress.mistakes[q.id].streak >= 2) {
        delete state.progress.mistakes[q.id];
      }
    }
  }
  saveProgress();

  document.getElementById('checkBtn').classList.add('hidden');
  document.getElementById('continueBtn').classList.remove('hidden');
  document.getElementById('postAudioBar').classList.remove('hidden');

  // Auto-play British English audio so every solved question trains listening & shadowing!
  playUrl(foundationAudioUrl(q.id), 1);
}

function showFeedback(isOk, text) {
  const card = document.getElementById('feedbackCard');
  const body = document.getElementById('feedbackBody');
  body.innerHTML = `
    <span class="${isOk ? 'fb-icon-ok' : 'fb-icon-err'}">${isOk ? '✓' : '✕'}</span>
    <div>${escapeHtml(text)}</div>
  `;
  card.classList.remove('hidden');
}

// --- TYPE 1: CHOOSE ---
function renderChooseQuestion(q, container) {
  let topHtml = '';
  if (q.dialogue) {
    topHtml = `<div class="q-dialogue">${q.dialogue
      .map(
        (d, idx) => `
        <div class="q-dialogue-row">
          <span class="speaker-tag ${idx % 2 === 0 ? 'a' : 'b'}">${escapeHtml(d.speaker)}</span>
          <span class="dialogue-text">${escapeHtml(d.text)}</span>
        </div>
      `
      )
      .join('')}</div>`;
  } else {
    topHtml = `<p class="q-prompt">${escapeHtml(q.prompt)}</p>`;
  }

  const shortOptions = q.options.every(o => o.length <= 16);
  const shuffledOpts = shuffle(q.options);

  container.innerHTML = `
    ${topHtml}
    <div class="wse-options ${shortOptions ? 'inline-3' : ''}">
      ${shuffledOpts
        .map(
          opt => `
          <button class="wse-opt-card" data-opt="${escapeHtml(opt)}">
            <span>${escapeHtml(opt)}</span>
            <span class="opt-mark-slot"></span>
          </button>
        `
        )
        .join('')}
    </div>
  `;

  container.querySelectorAll('.wse-opt-card').forEach(btn => {
    btn.addEventListener('click', () => {
      if (state.answeredCorrectly) return;
      const picked = btn.dataset.opt;
      if (picked === q.answer) {
        btn.classList.add('correct');
        btn.querySelector('.opt-mark-slot').innerHTML = '<span class="wse-mark ok">✓</span>';
        container.querySelectorAll('.wse-opt-card').forEach(b => (b.disabled = true));
        showFeedback(true, q.feedback);
        markCorrect(q);
      } else {
        btn.classList.add('wrong');
        btn.disabled = true;
        btn.querySelector('.opt-mark-slot').innerHTML = '<span class="wse-mark err">✕</span>';
        showFeedback(false, q.feedback);
        markMistake(q);
      }
    });
  });
}

// --- TYPE 2: LISTEN & CHOOSE ---
function renderListenChooseQuestion(q, container) {
  const shuffledOpts = shuffle(q.options);
  container.innerHTML = `
    <div class="wse-audio-pill">
      <button class="wse-play-circle" id="lcPlayBtn" aria-label="Play audio">▶</button>
      <div class="wse-audio-bar"><div class="wse-audio-bar-fill" id="lcBarFill"></div></div>
      <button class="wse-speed-pill" id="lcSlowBtn">0.8x Slow</button>
    </div>
    <p class="q-prompt">${escapeHtml(q.prompt)}</p>
    <div class="wse-options">
      ${shuffledOpts
        .map(
          opt => `
          <button class="wse-opt-card" data-opt="${escapeHtml(opt)}">
            <span>${escapeHtml(opt)}</span>
            <span class="opt-mark-slot"></span>
          </button>
        `
        )
        .join('')}
    </div>
  `;

  let slowMode = false;
  const barFill = container.querySelector('#lcBarFill');
  const slowBtn = container.querySelector('#lcSlowBtn');
  const playBtn = container.querySelector('#lcPlayBtn');

  playBtn.addEventListener('click', () => {
    playUrl(foundationAudioUrl(q.id), slowMode ? 0.8 : 1, barFill);
  });
  slowBtn.addEventListener('click', () => {
    slowMode = !slowMode;
    slowBtn.classList.toggle('active', slowMode);
    playUrl(foundationAudioUrl(q.id), slowMode ? 0.8 : 1, barFill);
  });

  // Auto-play once when entering listening question
  setTimeout(() => playUrl(foundationAudioUrl(q.id), 1, barFill), 180);

  container.querySelectorAll('.wse-opt-card').forEach(btn => {
    btn.addEventListener('click', () => {
      if (state.answeredCorrectly) return;
      const picked = btn.dataset.opt;
      if (picked === q.answer) {
        btn.classList.add('correct');
        btn.querySelector('.opt-mark-slot').innerHTML = '<span class="wse-mark ok">✓</span>';
        container.querySelectorAll('.wse-opt-card').forEach(b => (b.disabled = true));
        showFeedback(true, `${q.audioText} — ${q.feedback}`);
        markCorrect(q);
      } else {
        btn.classList.add('wrong');
        btn.disabled = true;
        btn.querySelector('.opt-mark-slot').innerHTML = '<span class="wse-mark err">✕</span>';
        showFeedback(false, `Tip: Tap "0.8x Slow" and listen again! (${q.feedback})`);
        markMistake(q);
      }
    });
  });
}

// --- TYPE 3: ORDER WORDS (LANGUAGE BOOST) ---
function renderOrderQuestion(q, container) {
  state.orderPicked = [];
  state.orderShuffled = shuffle(q.words.map((w, i) => ({ w, id: i })));

  container.innerHTML = `
    <div class="wse-audio-pill">
      <button class="wse-play-circle" id="ordPlayBtn" aria-label="Listen hint">▶</button>
      <div class="wse-audio-bar"><div class="wse-audio-bar-fill" id="ordBarFill"></div></div>
      <button class="wse-speed-pill" id="ordSlowBtn">0.8x</button>
    </div>
    <div class="order-tray" id="orderTray"></div>
    <div class="order-bank" id="orderBank"></div>
  `;

  let slow = false;
  const barFill = container.querySelector('#ordBarFill');
  container.querySelector('#ordPlayBtn').addEventListener('click', () => {
    playUrl(foundationAudioUrl(q.id), slow ? 0.8 : 1, barFill);
  });
  container.querySelector('#ordSlowBtn').addEventListener('click', e => {
    slow = !slow;
    e.currentTarget.classList.toggle('active', slow);
    playUrl(foundationAudioUrl(q.id), slow ? 0.8 : 1, barFill);
  });

  const checkBtn = document.getElementById('checkBtn');
  checkBtn.classList.remove('hidden');

  function redrawOrder(checkedResult = null) {
    const tray = container.querySelector('#orderTray');
    const bank = container.querySelector('#orderBank');

    if (state.orderPicked.length === 0) {
      tray.innerHTML = '<span class="order-placeholder">Tap the words below in the right order (you can listen to the audio above first!)</span>';
    } else {
      tray.innerHTML = state.orderPicked
        .map((item, pos) => {
          let cls = 'word-tile';
          let mark = '';
          if (checkedResult) {
            const ok = item.w === q.words[pos];
            cls += ok ? ' correct' : ' wrong';
            mark = `<span class="wse-mark ${ok ? 'ok' : 'err'}">${ok ? '✓' : '✕'}</span>`;
          }
          return `<button class="${cls}" data-remove-pos="${pos}">${escapeHtml(item.w)}${mark}</button>`;
        })
        .join('');
    }

    const usedIds = new Set(state.orderPicked.map(x => x.id));
    bank.innerHTML = state.orderShuffled
      .map(
        item => `
        <button class="word-tile ${usedIds.has(item.id) ? 'used' : ''}" data-pick-id="${item.id}">
          ${escapeHtml(item.w)}
        </button>
      `
      )
      .join('');

    if (!state.answeredCorrectly) {
      tray.querySelectorAll('[data-remove-pos]').forEach(btn => {
        btn.addEventListener('click', () => {
          state.orderPicked.splice(Number(btn.dataset.removePos), 1);
          redrawOrder();
        });
      });
      bank.querySelectorAll('[data-pick-id]').forEach(btn => {
        btn.addEventListener('click', () => {
          const obj = state.orderShuffled.find(x => x.id === Number(btn.dataset.pickId));
          if (obj) state.orderPicked.push(obj);
          redrawOrder();
        });
      });
    }
  }

  redrawOrder();

  checkBtn.onclick = () => {
    if (state.orderPicked.length !== q.words.length) {
      showFeedback(false, 'Please place all the words into the sentence first.');
      return;
    }
    const exactMatch = state.orderPicked.every((x, idx) => x.w === q.words[idx]);
    redrawOrder(true);
    if (exactMatch) {
      showFeedback(true, q.feedback);
      markCorrect(q);
    } else {
      showFeedback(false, `Try tapping the red words to move them! ${q.feedback}`);
      markMistake(q);
    }
  };
}

// --- TYPE 4: POOL INTO GAPS ---
function renderPoolQuestion(q, container) {
  state.poolFilled = q.sentences.map(() => null);
  state.poolActiveSlot = 0;
  const shuffledPool = shuffle(q.pool);

  container.innerHTML = `
    <div class="pool-sentences" id="poolSentences"></div>
    <div class="pool-bank" id="poolBank"></div>
  `;

  const checkBtn = document.getElementById('checkBtn');
  checkBtn.classList.remove('hidden');

  function redrawPool(checked = false) {
    const sBox = container.querySelector('#poolSentences');
    const bBox = container.querySelector('#poolBank');

    sBox.innerHTML = q.sentences
      .map((s, idx) => {
        const val = state.poolFilled[idx];
        let cls = 'pool-slot';
        let mark = '';
        if (!checked && idx === state.poolActiveSlot) cls += ' active-slot';
        if (checked) {
          const ok = val === s.answer;
          cls += ok ? ' correct' : ' wrong';
          mark = `<span class="wse-mark ${ok ? 'ok' : 'err'}">${ok ? '✓' : '✕'}</span>`;
        }
        return `
          <div class="pool-row">
            ${escapeHtml(s.before)}
            <button class="${cls}" data-slot="${idx}">${val ? escapeHtml(val) : '_____'}${mark}</button>
            ${escapeHtml(s.after)}
          </div>
        `;
      })
      .join('');

    const usedWords = new Set(state.poolFilled.filter(Boolean));
    bBox.innerHTML = shuffledPool
      .map(
        w => `
        <button class="word-tile ${usedWords.has(w) ? 'used' : ''}" data-pool-word="${escapeHtml(w)}">
          ${escapeHtml(w)}
        </button>
      `
      )
      .join('');

    if (!state.answeredCorrectly) {
      sBox.querySelectorAll('[data-slot]').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.slot);
          if (state.poolFilled[idx]) {
            state.poolFilled[idx] = null;
          }
          state.poolActiveSlot = idx;
          redrawPool();
        });
      });
      bBox.querySelectorAll('[data-pool-word]').forEach(btn => {
        btn.addEventListener('click', () => {
          const word = btn.dataset.poolWord;
          if (state.poolActiveSlot === null || state.poolActiveSlot >= q.sentences.length) {
            state.poolActiveSlot = state.poolFilled.findIndex(v => v === null);
          }
          if (state.poolActiveSlot >= 0) {
            state.poolFilled[state.poolActiveSlot] = word;
            const nextEmpty = state.poolFilled.findIndex(v => v === null);
            state.poolActiveSlot = nextEmpty >= 0 ? nextEmpty : state.poolActiveSlot;
          }
          redrawPool();
        });
      });
    }
  }

  redrawPool();

  checkBtn.onclick = () => {
    if (state.poolFilled.some(v => !v)) {
      showFeedback(false, 'Please fill in every blank before checking.');
      return;
    }
    const allOk = q.sentences.every((s, idx) => state.poolFilled[idx] === s.answer);
    redrawPool(true);
    if (allOk) {
      showFeedback(true, q.feedback);
      markCorrect(q);
    } else {
      showFeedback(false, `Tap any red box to clear it and swap words. ${q.feedback}`);
      markMistake(q);
    }
  };
}

// --- TYPE 5: MATCH PAIRS ---
function renderMatchQuestion(q, container) {
  state.matchSelectedLeft = null;
  state.matchMatchedIds = new Set();
  state.matchRightOrder = shuffle(q.pairs.map(p => ({ id: p.id, right: p.right })));

  container.innerHTML = `<div class="match-grid"><div class="match-col" id="matchLeftCol"></div><div class="match-col" id="matchRightCol"></div></div>`;

  function redrawMatch(flashWrongRightId = null) {
    const lCol = container.querySelector('#matchLeftCol');
    const rCol = container.querySelector('#matchRightCol');

    lCol.innerHTML = q.pairs
      .map(p => {
        const matched = state.matchMatchedIds.has(p.id);
        const sel = state.matchSelectedLeft === p.id;
        return `
          <div class="match-card ${matched ? 'matched' : ''} ${sel ? 'selected' : ''}" data-left-id="${p.id}">
            <span>${escapeHtml(p.left)}</span>
            <div style="display:flex;align-items:center;gap:6px;">
              <button class="match-audio-btn" data-play-pair="${p.id}" title="Listen">🔊</button>
              ${matched ? '<span class="wse-mark ok">✓</span>' : ''}
            </div>
          </div>
        `;
      })
      .join('');

    rCol.innerHTML = state.matchRightOrder
      .map(item => {
        const matched = state.matchMatchedIds.has(item.id);
        const wrong = flashWrongRightId === item.id;
        return `
          <button class="match-card ${matched ? 'matched' : ''} ${wrong ? 'flash-wrong' : ''}" data-right-id="${item.id}">
            <span>${escapeHtml(item.right)}</span>
            ${matched ? '<span class="wse-mark ok">✓</span>' : ''}
          </button>
        `;
      })
      .join('');

    lCol.querySelectorAll('[data-play-pair]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        playUrl(foundationAudioUrl(btn.dataset.playPair), 1);
      });
    });

    lCol.querySelectorAll('[data-left-id]').forEach(card => {
      card.addEventListener('click', () => {
        if (state.matchMatchedIds.has(card.dataset.leftId)) return;
        state.matchSelectedLeft = card.dataset.leftId;
        playUrl(foundationAudioUrl(card.dataset.leftId), 1);
        redrawMatch();
      });
    });

    rCol.querySelectorAll('[data-right-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!state.matchSelectedLeft) {
          showFeedback(false, 'Tap a sentence on the left first, then tap its match on the right.');
          return;
        }
        const rightId = btn.dataset.rightId;
        if (rightId === state.matchSelectedLeft) {
          state.matchMatchedIds.add(rightId);
          state.matchSelectedLeft = null;
          redrawMatch();
          if (state.matchMatchedIds.size === q.pairs.length) {
            showFeedback(true, q.feedback);
            markCorrect(q);
          }
        } else {
          markMistake(q);
          showFeedback(false, `Not quite that pair — try again! ${q.feedback}`);
          redrawMatch(rightId);
          setTimeout(() => redrawMatch(null), 500);
        }
      });
    });
  }

  redrawMatch();
}

function advanceRunner() {
  if (state.qIndex + 1 < state.queue.length) {
    state.qIndex++;
    renderCurrentQuestion();
    return;
  }

  // End of queue: check if there are missed questions to retry!
  if (state.retryQueue.length > 0) {
    state.queue = [...state.retryQueue];
    state.retryQueue = [];
    state.inRetryRound = true;
    state.qIndex = 0;
    state.missedInRound = new Set();
    renderCurrentQuestion();
    return;
  }

  // Stage or Mistake Drill Complete!
  audioEl.pause();
  if (state.runnerMode === 'stage') {
    state.progress.stagesPassed[state.activeStage.id] = true;
    saveProgress();
  }

  document.getElementById('runnerCard').classList.add('hidden');
  document.getElementById('retryRoundBanner').classList.add('hidden');
  const cc = document.getElementById('stageCompleteCard');
  cc.classList.remove('hidden');

  if (state.runnerMode === 'stage') {
    document.getElementById('completeTitle').textContent = `Stage ${state.activeStage.number} Passed!`;
    document.getElementById('completeStats').textContent =
      `You completed "${state.activeStage.title}" and cleared all missed items. Keep up this steady daily pace!`;
    const nextStage = state.foundation.stages.find(s => s.number === state.activeStage.number + 1);
    const nextBtn = document.getElementById('nextStageBtn');
    if (nextStage) {
      nextBtn.classList.remove('hidden');
      nextBtn.textContent = `Next: Stage ${nextStage.number} →`;
      nextBtn.onclick = () => startStage(nextStage.id);
    } else {
      nextBtn.classList.remove('hidden');
      nextBtn.textContent = 'Explore Unit 38–39 →';
      nextBtn.onclick = () => showView('advanced');
    }
    document.getElementById('replayStageBtn').onclick = () => startStage(state.activeStage.id);
  } else {
    document.getElementById('completeTitle').textContent = 'Mistake Drill Complete!';
    const left = Object.keys(state.progress.mistakes).length;
    document.getElementById('completeStats').textContent =
      left === 0
        ? 'Amazing! You cleared every single mistake in your Mistake Bank!'
        : `Great review! ${left} item(s) still need 1 more correct round to clear.`;
    document.getElementById('nextStageBtn').classList.add('hidden');
    document.getElementById('replayStageBtn').onclick = () =>
      left > 0 ? startMistakeDrill() : showView('foundation');
  }
}

// ============ VIEW 3: MISTAKES ============
function renderMistakesView() {
  const ids = Object.keys(state.progress.mistakes);
  const list = document.getElementById('mistakeList');
  const startBtn = document.getElementById('startAllMistakesBtn');

  startBtn.disabled = ids.length === 0;
  startBtn.style.opacity = ids.length === 0 ? '0.5' : '1';

  if (!ids.length) {
    list.innerHTML =
      '<div class="runner-card"><p class="muted" style="margin:0;">🎉 No mistakes saved yet! Any question you miss in Foundation Stages 1–8 will appear here automatically for targeted review.</p></div>';
    return;
  }

  list.innerHTML = ids
    .map(id => {
      const found = findQuestionById(id);
      if (!found) return '';
      const { stage, q } = found;
      const meta = state.progress.mistakes[id];
      return `
        <div class="mistake-row">
          <div>
            <div style="font-size:12px;color:#1a56b0;font-weight:700;">
              Stage ${stage.number} · Activity ${q.activity} · Streak ${meta.streak || 0}/2
            </div>
            <div style="font-size:16px;font-weight:700;color:#0f2544;margin:3px 0;">${escapeHtml(q.audioText)}</div>
            <div class="muted-sm">${escapeHtml(q.feedback)}</div>
          </div>
          <div style="display:flex;gap:8px;">
            <button class="wse-audio-play-sm" data-m-play="${q.id}">🔊 UK</button>
            <button class="wse-btn-ghost" data-m-clear="${q.id}">✓ Clear</button>
          </div>
        </div>
      `;
    })
    .join('');

  list.querySelectorAll('[data-m-play]').forEach(b => {
    b.addEventListener('click', () => playUrl(foundationAudioUrl(b.dataset.mPlay), 1));
  });
  list.querySelectorAll('[data-m-clear]').forEach(b => {
    b.addEventListener('click', () => {
      delete state.progress.mistakes[b.dataset.mClear];
      saveProgress();
      renderMistakesView();
      renderFoundationMap();
    });
  });
}

// ============ VIEW 4: COMMUTE MP3 ============
function renderCommuteView() {
  const fTracks = [
    {
      title: 'Foundation 01 · 基础第 1–4 关英音磨耳朵（慢速 → 常速 → 中文 → 留白跟读）',
      file: './commute_mp3/Foundation_01_基础第1-4关_磨耳朵.mp3'
    },
    {
      title: 'Foundation 02 · 基础第 5–8 关英音磨耳朵（慢速 → 常速 → 中文 → 留白跟读）',
      file: './commute_mp3/Foundation_02_基础第5-8关_磨耳朵.mp3'
    }
  ];

  const makeCards = tracks =>
    tracks
      .map(
        t => `
      <div class="mp3-card">
        <div class="mp3-top">
          <strong>${escapeHtml(t.title)}</strong>
          <a class="wse-btn-outline" style="padding:6px 14px;font-size:13px;" href="${t.file}" download>⬇️ Download MP3</a>
        </div>
        <audio controls preload="none" src="${t.file}"></audio>
      </div>
    `
      )
      .join('');

  document.getElementById('foundationMp3Grid').innerHTML = makeCards(fTracks);

  const uTracks = [];
  for (const u of state.manifest.units) {
    for (const t of u.commuteTracks || []) {
      uTracks.push({ title: `Unit ${u.unitNumber} · ${t.title}`, file: `./${t.file}` });
    }
  }
  document.getElementById('unitMp3Grid').innerHTML = makeCards(uTracks);
}

// ============ VIEW 5: ADVANCED UNIT 38–39 LAB ============
async function loadAdvUnit(unitId) {
  const meta = state.manifest.units.find(u => u.id === unitId);
  if (!meta) return;
  const res = await fetch(`./${meta.file}`);
  state.advUnit = await res.json();
  state.advIdx = 0;
  state.advDialogueIdx = 0;
  state.advRevealed = false;
  renderAdvancedLab();
}

function renderAdvancedLab() {
  if (!state.advUnit) return;
  const box = document.getElementById('advContainer');
  const unit = state.advUnit;
  const item = unit.items[state.advIdx % unit.items.length];
  const itemAudio = `./audio/${unit.id}/${item.id}.mp3`;

  if (state.advMode === 'dialogue') {
    const dlg = unit.dialogues[state.advDialogueIdx % unit.dialogues.length];
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
        <strong>${escapeHtml(dlg.title)}</strong>
        <div style="display:flex;gap:8px;">
          ${unit.dialogues
            .map(
              (d, i) =>
                `<button class="wse-audio-play-sm ${i === state.advDialogueIdx ? 'active' : ''}" data-dlg-idx="${i}">Dialogue ${i + 1}</button>`
            )
            .join('')}
        </div>
      </div>
      <p class="muted-sm" style="margin-bottom:16px;">${escapeHtml(dlg.scene)}</p>
      <div class="q-dialogue">
        ${dlg.lines
          .map(
            (l, i) => `
          <div class="q-dialogue-row" style="justify-content:space-between;align-items:center;border:1px solid #e5ecf4;border-radius:10px;padding:12px;">
            <div style="display:flex;gap:12px;align-items:flex-start;">
              <span class="speaker-tag ${i % 2 === 0 ? 'a' : 'b'}">${escapeHtml(l.speaker)}</span>
              <div>
                <div style="font-weight:700;color:#0f2544;">${escapeHtml(l.en)}</div>
                <div class="muted-sm">${escapeHtml(l.zh)}</div>
              </div>
            </div>
            <button class="wse-audio-play-sm" data-play-line="./audio/${unit.id}/${l.id}.mp3">🔊</button>
          </div>
        `
          )
          .join('')}
      </div>
    `;
    box.querySelectorAll('[data-dlg-idx]').forEach(b => {
      b.addEventListener('click', () => {
        state.advDialogueIdx = Number(b.dataset.dlgIdx);
        renderAdvancedLab();
      });
    });
    box.querySelectorAll('[data-play-line]').forEach(b => {
      b.addEventListener('click', () => playUrl(b.dataset.playLine, 1));
    });
    return;
  }

  let bodyHtml = '';
  if (state.advMode === 'listen') {
    bodyHtml = `
      <div class="wse-audio-pill">
        <button class="wse-play-circle" id="advPlayBtn">▶</button>
        <div class="wse-audio-bar"><div class="wse-audio-bar-fill" id="advBar"></div></div>
        <button class="wse-speed-pill" id="advSlowBtn">0.8x</button>
      </div>
      <p class="muted-sm">Listen without text first, then tap Reveal to check what you heard.</p>
      <div style="margin:16px 0;">
        <button class="wse-btn-outline" id="advRevealBtn">${state.advRevealed ? 'Hide Text' : '👁️ Reveal Text &amp; Chinese'}</button>
      </div>
      <div class="${state.advRevealed ? '' : 'hidden'}" style="background:#f8fbff;border:1px solid #d8e0eb;border-radius:12px;padding:16px;">
        <div style="font-size:19px;font-weight:700;color:#0f2544;">${escapeHtml(item.en)}</div>
        <div class="muted-sm" style="font-size:14px;">${escapeHtml(item.zh)}</div>
      </div>
    `;
  } else if (state.advMode === 'shadow') {
    bodyHtml = `
      <div style="font-size:20px;font-weight:700;color:#0f2544;margin-bottom:6px;">${escapeHtml(item.en)}</div>
      <div class="muted-sm" style="font-size:14px;margin-bottom:16px;">${escapeHtml(item.zh)}</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <button class="wse-btn-primary" id="advPlayBtn">🔊 Play UK (1.0x)</button>
        <button class="wse-btn-outline" id="advSlowBtn">🐢 Play 0.8x</button>
        <button class="wse-btn-danger" id="advRecBtn">🎙️ Record Shadowing</button>
        <button class="wse-btn-success hidden" id="advPlayRecBtn">▶ Play My Voice</button>
      </div>
      <div id="advRecStatus" class="muted-sm"></div>
    `;
  } else {
    bodyHtml = `
      <div style="background:#0f2544;color:#fff;border-radius:12px;padding:18px;margin-bottom:16px;">
        <div style="font-size:12px;opacity:.75;margin-bottom:6px;">SPEAK ALOUD IN ENGLISH</div>
        <div style="font-size:19px;font-weight:700;">${escapeHtml(item.cue || item.zh)}</div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
        <button class="wse-btn-primary" id="advRevealPlayBtn">🔊 Reveal &amp; Play UK Answer</button>
      </div>
      <div class="${state.advRevealed ? '' : 'hidden'}" style="background:#edf8f2;border:1px solid #1b6e42;border-radius:12px;padding:16px;">
        <div style="font-size:19px;font-weight:700;color:#14532d;">${escapeHtml(item.en)}</div>
      </div>
    `;
  }

  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
      <span class="stage-level-tag">${escapeHtml(item.categoryLabel)}</span>
      <span class="runner-fraction">${state.advIdx + 1} / ${unit.items.length}</span>
    </div>
    ${bodyHtml}
    <div class="runner-footer-bar">
      <button class="wse-btn-outline" id="advPrevBtn">← Prev</button>
      <button class="wse-btn-primary" id="advNextBtn">Next →</button>
    </div>
  `;

  box.querySelector('#advPlayBtn')?.addEventListener('click', () =>
    playUrl(itemAudio, 1, box.querySelector('#advBar'))
  );
  box.querySelector('#advSlowBtn')?.addEventListener('click', () =>
    playUrl(itemAudio, 0.8, box.querySelector('#advBar'))
  );
  box.querySelector('#advRevealBtn')?.addEventListener('click', () => {
    state.advRevealed = !state.advRevealed;
    renderAdvancedLab();
  });
  box.querySelector('#advRevealPlayBtn')?.addEventListener('click', () => {
    state.advRevealed = true;
    renderAdvancedLab();
    playUrl(itemAudio, 1);
  });
  box.querySelector('#advPrevBtn').addEventListener('click', () => {
    state.advIdx = (state.advIdx - 1 + unit.items.length) % unit.items.length;
    state.advRevealed = false;
    renderAdvancedLab();
  });
  box.querySelector('#advNextBtn').addEventListener('click', () => {
    state.advIdx = (state.advIdx + 1) % unit.items.length;
    state.advRevealed = false;
    renderAdvancedLab();
  });

  const recBtn = box.querySelector('#advRecBtn');
  if (recBtn) {
    recBtn.addEventListener('click', async () => {
      const status = box.querySelector('#advRecStatus');
      const playRecBtn = box.querySelector('#advPlayRecBtn');
      if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
        state.mediaRecorder.stop();
        recBtn.textContent = '🎙️ Record Again';
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        status.textContent = 'Microphone recording requires HTTPS (works automatically on GitHub Pages or localhost!).';
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const chunks = [];
        const mr = new MediaRecorder(stream);
        state.mediaRecorder = mr;
        mr.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };
        mr.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          if (state.recBlobUrl) URL.revokeObjectURL(state.recBlobUrl);
          state.recBlobUrl = URL.createObjectURL(new Blob(chunks, { type: mr.mimeType || 'audio/webm' }));
          playRecBtn.classList.remove('hidden');
          playRecBtn.onclick = () => playUrl(state.recBlobUrl, 1);
          status.textContent = 'Recording saved! Tap "Play My Voice" to compare with UK audio.';
        };
        mr.start();
        recBtn.textContent = '⏹️ Stop Recording';
        status.textContent = 'Recording... speak aloud clearly.';
      } catch {
        status.textContent = 'Microphone permission was not granted.';
      }
    });
  }
}

// ============ BINDINGS & INIT ============
function bindGlobalEvents() {
  document.getElementById('homeLogoBtn').addEventListener('click', () => showView('foundation'));
  document.querySelectorAll('.wse-nav-btn').forEach(btn => {
    btn.addEventListener('click', () => showView(btn.dataset.view));
  });

  document.getElementById('startMistakeBannerBtn').addEventListener('click', startMistakeDrill);
  document.getElementById('startAllMistakesBtn').addEventListener('click', startMistakeDrill);

  document.getElementById('runnerBackBtn').addEventListener('click', () => showView('foundation'));
  document.getElementById('backToMapBtn').addEventListener('click', () => showView('foundation'));
  document.getElementById('continueBtn').addEventListener('click', advanceRunner);

  document.getElementById('toggleZhHintBtn').addEventListener('click', e => {
    const box = document.getElementById('zhHintBox');
    const nowHidden = box.classList.toggle('hidden');
    e.currentTarget.classList.toggle('active', !nowHidden);
  });

  document.getElementById('closeFeedbackBtn').addEventListener('click', () => {
    document.getElementById('feedbackCard').classList.add('hidden');
  });

  document.getElementById('postReplayBtn').addEventListener('click', () => {
    const q = state.queue[state.qIndex];
    if (q) playUrl(foundationAudioUrl(q.id), 1);
  });
  document.getElementById('postSlowBtn').addEventListener('click', () => {
    const q = state.queue[state.qIndex];
    if (q) playUrl(foundationAudioUrl(q.id), 0.8);
  });

  // Advanced tabs
  document.querySelectorAll('.adv-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      state.advMode = btn.dataset.adv;
      state.advRevealed = false;
      document.querySelectorAll('.adv-tab').forEach(b => b.classList.toggle('active', b === btn));
      renderAdvancedLab();
    });
  });

  // Backup modal
  document.getElementById('backupBtn').addEventListener('click', () => {
    document.getElementById('backupModal').classList.remove('hidden');
  });
  document.getElementById('closeBackupModal').addEventListener('click', () => {
    document.getElementById('backupModal').classList.add('hidden');
  });
  document.getElementById('backupModal').addEventListener('click', e => {
    if (e.target.id === 'backupModal') e.currentTarget.classList.add('hidden');
  });
  document.getElementById('exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state.progress, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `wse-practice-progress-${todayKey()}.json`;
    a.click();
  });
  document.getElementById('importInput').addEventListener('change', async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data && typeof data.mastered === 'object') {
        state.progress = data;
        saveProgress();
        updateTimerUI();
        renderFoundationMap();
        alert('Progress restored!');
      }
    } catch {
      alert('Invalid JSON file.');
    }
  });
  document.getElementById('resetProgressBtn').addEventListener('click', () => {
    if (confirm('Reset all practice progress and mistake bank?')) {
      state.progress = { mastered: {}, stagesPassed: {}, mistakes: {}, dailySeconds: {} };
      saveProgress();
      updateTimerUI();
      renderFoundationMap();
      document.getElementById('backupModal').classList.add('hidden');
    }
  });
}

async function init() {
  updateTimerUI();
  bindGlobalEvents();

  const [fRes, mRes] = await Promise.all([
    fetch('./data/foundation.json'),
    fetch('./data/manifest.json')
  ]);
  state.foundation = await fRes.json();
  state.manifest = await mRes.json();

  const advSel = document.getElementById('advUnitSelect');
  advSel.innerHTML = state.manifest.units
    .map(u => `<option value="${u.id}">${escapeHtml(u.title)}</option>`)
    .join('');
  advSel.addEventListener('change', () => loadAdvUnit(advSel.value));
  await loadAdvUnit(state.manifest.units[0].id);

  renderFoundationMap();
  renderCommuteView();
}

init();
