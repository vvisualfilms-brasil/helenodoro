// Controlador da interface do Helenodoro.
import * as T from './timer.js';
import * as D from './day.js';
import { dateKey, addDays, buildWeek, formatDuration, parseKey } from './stats.js';
import { load, save } from './storage.js';
import * as sound from './sound.js';
import * as focus from './focus.js';
import { icon } from './icons.js';

const $app = document.getElementById('app');
const { Phase } = T;

let store = load();
let view = 'timer'; // timer | hoje | semana | ajustes
let reportDate = null; // dia aberto a partir da semana
let weekOffset = 0;
let editingPlan = false;
let alarm = null;
let controlsTimer = null;
let formErrors = [];
let ask = null; // confirmação aberta: { title, text, ok, run }
let toast = null;
let toastTimer = null;
let exportOpen = false; // mostra o JSON para copiar à mão
let scrollTarget = null;
let lastView = null;

const TAG_ICON = { video: 'video', questoes: 'questoes' };

const todayKey = () => dateKey(new Date());
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const persist = () => save(store);
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (d) => `${d.getHours()}h${pad(d.getMinutes())}`;
// Dentro do claude.ai o app roda numa moldura que não deixa baixar arquivos.
const embedded = (() => { try { return window.self !== window.top; } catch { return true; } })();

function currentDay() {
  const a = store.active;
  if (a.timer.phase !== Phase.IDLE && a.date && store.days[a.date]) return store.days[a.date];
  return store.days[todayKey()] ?? null;
}

// 12000 -> "3h20"; 3000 -> "50min"
function shortDuration(seconds) {
  const m = Math.round(seconds / 60);
  const h = Math.floor(m / 60);
  if (!h) return `${m % 60}min`;
  return m % 60 ? `${h}h${pad(m % 60)}` : `${h}h`;
}

// ---------- Alarme ----------

function armAlarm() {
  alarm?.cancel();
  alarm = null;
  const t = store.active.timer;
  if (!t.running) return;
  const day = store.days[store.active.date];
  let kind = t.phase === Phase.BREAK ? 'break' : 'focus';
  if (t.phase === Phase.FOCUS && day && D.isLastBlock(day)) kind = 'final';
  const secs = T.remainingMs(t, Date.now()) / 1000;
  alarm = sound.scheduleAlarm(secs, { kind, volume: store.settings.volume });
}

// ---------- Confirmação e aviso (o claude.ai bloqueia o confirm() do navegador) ----------

function askConfirm(opts) {
  ask = opts;
  render();
  document.getElementById('ask-cancel')?.focus();
}

function closeAsk() {
  ask = null;
  render();
}

function showToast(text) {
  toast = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast = null; render(); }, 3200);
  render();
}

// ---------- Ações ----------

function readPlan(form) {
  const data = new FormData(form);
  return { blocks: data.get('blocks'), focusMin: data.get('focusMin'), breakMin: data.get('breakMin') };
}

function savePlan(form) {
  const { ok, errors, plan } = D.validatePlan(readPlan(form));
  formErrors = errors;
  if (!ok) return render();
  const key = todayKey();
  const existing = store.days[key];
  store.days[key] = existing ? D.withPlan(existing, plan, Date.now()) : D.createDay(key, plan);
  store.settings.defaultPlan = plan;
  editingPlan = false;
  persist();
  render();
}

function startFocus() {
  sound.unlock();
  const day = currentDay();
  if (!day || D.isDayFinished(day, todayKey())) return;
  store.active = {
    ...store.active,
    date: day.date,
    timer: T.start(Phase.FOCUS, day.plan.focusMin * 60_000, Date.now()),
  };
  armAlarm();
  persist();
  render();
  focus.enterFocusMode({ fullscreen: store.settings.fullscreen });
}

function togglePause() {
  const now = Date.now();
  const t = store.active.timer;
  if (t.running) {
    store.active.timer = T.pause(t, now);
  } else {
    sound.unlock();
    store.active.timer = T.resume(t, now);
  }
  armAlarm();
  persist();
  render();
  if (t.phase === Phase.FOCUS) showControls();
}

function stopPhase() {
  alarm?.cancel();
  store.active.timer = T.idle();
  focus.exitFocusMode();
  persist();
  render();
}

function resetPhase() {
  if (store.active.timer.phase !== Phase.FOCUS) return stopPhase(); // pular intervalo
  askConfirm({
    title: 'Zerar este bloco?',
    text: 'O tempo dele não entra na conta do dia.',
    ok: 'Zerar bloco',
    run: () => { if (store.active.timer.phase === Phase.FOCUS) stopPhase(); else render(); },
  });
}

// Fim de um bloco ou intervalo. silent = recuperando o que aconteceu com o app fechado.
function completePhase(silent = false) {
  const t = store.active.timer;
  const day = store.days[store.active.date];
  const endedAt = t.endAt ?? Date.now();
  ask = null;
  if (!silent) {
    navigator.vibrate?.([300, 120, 300, 120, 300]);
    // Garantia do bip: se o som agendado não tocou (celular suspendeu o áudio, página
    // recarregada etc.), toca agora.
    if (!(alarm?.played?.() ?? false)) {
      let kind = t.phase === Phase.BREAK ? 'break' : 'focus';
      if (t.phase === Phase.FOCUS && day && D.isLastBlock(day)) kind = 'final';
      alarm?.cancel();
      sound.beepNow(kind, store.settings.volume);
    }
  }
  alarm = null;

  if (t.phase === Phase.FOCUS && day) {
    const updated = D.recordFocus(day, {
      tag: store.active.tag,
      seconds: t.durationMs / 1000,
      completed: true,
      endedAt,
    });
    store.days[day.date] = updated;
    focus.exitFocusMode();
    if (D.isPlanComplete(updated)) {
      // Último bloco: aqui (e só aqui) o relatório do dia é liberado.
      store.active.timer = T.idle();
      view = 'hoje';
      reportDate = null;
    } else if (updated.plan.breakMin > 0) {
      store.active.timer = T.start(Phase.BREAK, updated.plan.breakMin * 60_000, endedAt);
      if (!silent) armAlarm();
    } else {
      store.active.timer = T.idle();
    }
  } else {
    store.active.timer = T.idle();
  }
  persist();
  render();
}

function closeDay() {
  const day = currentDay();
  if (!day) return;
  askConfirm({
    title: 'Encerrar o dia agora?',
    text: 'Os blocos que faltam ficam como não feitos e o relatório abre.',
    ok: 'Encerrar o dia',
    run: () => {
      alarm?.cancel();
      store.active.timer = T.idle();
      store.days[day.date] = D.closeDayEarly(day, Date.now());
      focus.exitFocusMode();
      view = 'hoje';
      persist();
      render();
    },
  });
}

const exportJson = () => JSON.stringify(store, null, 2);

function copyData() {
  const fallback = () => {
    exportOpen = true;
    render();
    const ta = document.getElementById('export-text');
    ta?.focus();
    ta?.select();
  };
  if (!navigator.clipboard?.writeText) return fallback();
  navigator.clipboard.writeText(exportJson())
    .then(() => showToast('Dados copiados. Cole num e-mail ou numa nota para guardar.'))
    .catch(fallback);
}

function downloadData() {
  const blob = new Blob([exportJson()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `helenodoro-${todayKey()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function showControls() {
  document.body.classList.add('show-controls');
  clearTimeout(controlsTimer);
  controlsTimer = setTimeout(() => {
    if (store.active.timer.running) document.body.classList.remove('show-controls');
  }, 3500);
}

// ---------- Pedaços de tela ----------

// Um traço por bloco do dia: feito (cor da tag), o da vez e os que faltam.
function blockTrack(day, { current = true } = {}) {
  const done = day.sessions.filter((s) => s.completed);
  const total = Math.max(day.plan.blocks, done.length);
  const cells = Array.from({ length: total }, (_, i) => {
    if (done[i]) return `<i class="${done[i].tag}"></i>`;
    return i === done.length && current ? '<i class="now"></i>' : '<i></i>';
  }).join('');
  return `<div class="track" role="img" aria-label="${done.length} de ${day.plan.blocks} blocos feitos">${cells}</div>`;
}

// Relógio dentro de um anel. O anel mostra o tempo que falta.
function dial({ ms, durationMs = 0, sub = '', kind = '' }) {
  const text = T.formatClock(ms);
  const ring = durationMs
    ? `<circle class="ring-fill" id="ring" cx="50" cy="50" r="46" pathLength="100" stroke-dasharray="100" stroke-dashoffset="${(100 * (1 - ms / durationMs)).toFixed(2)}"/>`
    : '';
  return `
    <div class="dial ${kind}">
      <svg viewBox="0 0 100 100" aria-hidden="true"><circle class="ring-track" cx="50" cy="50" r="46"/>${ring}</svg>
      <div class="dial-inner">
        <div class="clock ${text.length > 5 ? 'long' : ''}" id="clock">${text}</div>
        ${sub ? `<p class="dial-sub">${sub}</p>` : ''}
      </div>
    </div>`;
}

function tagPicker(title) {
  return `
    <fieldset class="tags">
      <legend>${title}</legend>
      ${Object.entries(D.TAGS).map(([key, t]) => `
        <button type="button" class="tag ${store.active.tag === key ? 'is-on' : ''}" data-tag="${key}" data-kind="${key}" aria-pressed="${store.active.tag === key}">
          <span class="tag-ico">${icon(TAG_ICON[key])}</span>
          <span class="tag-txt"><strong>${t.label}</strong><small>${t.hint}</small></span>
        </button>`).join('')}
    </fieldset>`;
}

const pauseBtn = (t) => `
  <button class="btn" data-action="pause">${t.running ? `${icon('pause')}<span>Pausar</span>` : `${icon('play')}<span>Continuar</span>`}</button>`;

function endInfo(t) {
  return t.running ? `Termina às ${hhmm(new Date(t.endAt))}` : 'Pausado';
}

// ---------- Timer ----------

function planSummary(plan, done = 0) {
  const b = Math.round(Number(plan.blocks));
  const f = Math.round(Number(plan.focusMin));
  const br = Math.round(Number(plan.breakMin));
  if (!(b >= 1 && f >= 1 && br >= 0)) return 'Preencha os três campos para ver o total.';
  const left = Math.max(0, b - done);
  if (!left) return 'Com esse número de blocos, o dia de hoje fecha ao salvar.';
  const focusSec = left * f * 60;
  const totalSec = focusSec + (left - 1) * br * 60;
  const end = hhmm(new Date(Date.now() + totalSec * 1000));
  const what = done ? `Faltam ${left} ${left === 1 ? 'bloco' : 'blocos'}: ` : '';
  const withBreaks = br && left > 1 ? ` (${formatDuration(totalSec)} com os intervalos)` : '';
  return `${what}<strong>${formatDuration(focusSec)} de foco</strong>${withBreaks}. Começando agora, termina por volta das <strong>${end}</strong>.`;
}

function stepField({ name, label, value, min, max, step, chips }) {
  return `
    <div class="plan-field">
      <div class="plan-field-top">
        <label for="f-${name}">${label}</label>
        <div class="stepper">
          <button type="button" class="step" data-step="${name}" data-delta="${-step}" aria-label="Diminuir">${icon('minus')}</button>
          <input id="f-${name}" name="${name}" type="number" inputmode="numeric" min="${min}" max="${max}" value="${value}">
          <button type="button" class="step" data-step="${name}" data-delta="${step}" aria-label="Aumentar">${icon('plus')}</button>
        </div>
      </div>
      <div class="chips">${chips.map((v) => `
        <button type="button" class="chip ${Number(value) === v ? 'is-on' : ''}" data-set="${name}" data-val="${v}">${v === 0 ? 'Sem' : v}</button>`).join('')}
      </div>
    </div>`;
}

function planForm(day) {
  const p = day?.plan ?? store.settings.defaultPlan;
  const done = day ? D.completedBlocks(day) : 0;
  const lead = day
    ? `Você já fez ${done} ${done === 1 ? 'bloco' : 'blocos'} hoje. O relatório abre quando o último terminar.`
    : 'Quantos blocos você vai estudar hoje? O relatório do dia abre quando o último terminar.';
  return `
    <section class="panel">
      <div class="page-head">
        <h1>${day ? 'Editar o plano de hoje' : 'Plano de hoje'}</h1>
        <p class="lead">${lead}</p>
      </div>
      <form id="plan-form" class="plan-form" novalidate data-done="${done}">
        ${stepField({ name: 'blocks', label: 'Blocos de foco', value: p.blocks, min: Math.max(1, done), max: 24, step: 1, chips: [2, 3, 4, 6, 8] })}
        ${stepField({ name: 'focusMin', label: 'Minutos de cada bloco', value: p.focusMin, min: 1, max: 240, step: 5, chips: [25, 30, 40, 50, 60] })}
        ${stepField({ name: 'breakMin', label: 'Minutos de intervalo', value: p.breakMin, min: 0, max: 120, step: 5, chips: [0, 5, 10, 15, 20] })}
        <p class="plan-sum" id="plan-sum" aria-live="polite">${planSummary(p, done)}</p>
        ${formErrors.length ? `<p class="error" role="alert">${formErrors.map(esc).join('<br>')}</p>` : ''}
        <div class="actions">
          ${day ? '<button type="button" class="btn ghost" data-action="cancel-plan">Cancelar</button>' : ''}
          <button class="btn primary" type="submit">${day ? 'Salvar plano' : 'Começar o dia'}</button>
        </div>
      </form>
    </section>`;
}

function readyStage(day) {
  const n = D.completedBlocks(day) + 1;
  const last = n === day.plan.blocks;
  const brk = day.plan.breakMin;
  const sub = last ? 'último bloco do dia' : brk ? `depois, ${brk} min de intervalo` : 'sem intervalo depois';
  return `
    <section class="stage">
      <div class="dayline">
        <div class="dayline-top">
          <p><strong>Bloco ${n}</strong> de ${day.plan.blocks}</p>
          <button class="text-btn" data-action="edit-plan">Editar plano</button>
        </div>
        ${blockTrack(day)}
      </div>
      ${dial({ ms: day.plan.focusMin * 60_000, sub })}
      ${tagPicker('O que você vai estudar agora?')}
      <button class="btn primary big" data-action="start">${icon('play')}<span>Iniciar bloco</span></button>
      ${focus.dnd.mode() === 'guided' ? `
        <p class="hint">${icon('bellOff')}<span>Ligue o Não Perturbe do celular antes de começar. <button class="text-btn" data-action="how-dnd">Como ligar</button></span></p>` : ''}
    </section>`;
}

function focusStage(day, t) {
  const tag = D.TAGS[store.active.tag];
  const rem = T.remainingMs(t, Date.now());
  const n = day ? D.completedBlocks(day) + 1 : 1;
  return `
    <section class="stage immersive-stage" data-action="reveal">
      <p class="focus-label">${icon(TAG_ICON[store.active.tag])}<span>${tag.label} · bloco ${n}${day ? ` de ${day.plan.blocks}` : ''}</span></p>
      ${dial({ ms: rem, durationMs: t.durationMs, kind: 'dial-focus' })}
      <div class="controls">
        <p class="controls-info">${endInfo(t)}</p>
        <div class="row">
          ${pauseBtn(t)}
          <button class="btn ghost" data-action="reset">${icon('reset')}<span>Zerar</span></button>
        </div>
      </div>
    </section>`;
}

function breakStage(day, t) {
  // De propósito sem resumo do dia aqui: o relatório só aparece no fim.
  const rem = T.remainingMs(t, Date.now());
  return `
    <section class="stage break">
      <div class="dayline">
        <div class="dayline-top">
          <p class="with-ico">${icon('coffee')}<strong>Intervalo</strong></p>
          <p>Próximo: bloco ${D.completedBlocks(day) + 1} de ${day.plan.blocks}</p>
        </div>
        ${blockTrack(day)}
      </div>
      ${dial({ ms: rem, durationMs: t.durationMs, kind: 'dial-break', sub: endInfo(t) })}
      <p class="break-tip">Levante, beba água e olhe para longe da tela.</p>
      ${tagPicker('Próximo bloco')}
      <div class="row">
        ${pauseBtn(t)}
        <button class="btn ghost" data-action="reset">${icon('skip')}<span>Pular intervalo</span></button>
      </div>
    </section>`;
}

function doneStage(day) {
  const done = D.completedBlocks(day);
  return `
    <section class="stage done">
      <img class="hero-tomato" src="tomato.svg" alt="">
      <h1>Dia encerrado</h1>
      <p class="muted">${done} de ${day.plan.blocks} blocos feitos. O relatório de hoje está pronto.</p>
      ${blockTrack(day, { current: false })}
      <button class="btn primary big" data-action="go" data-view="hoje">Ver relatório do dia</button>
    </section>`;
}

function timerView() {
  const day = currentDay();
  const t = store.active.timer;
  if (!day || editingPlan) return planForm(day);
  if (t.phase === Phase.FOCUS) return focusStage(day, t);
  if (t.phase === Phase.BREAK) return breakStage(day, t);
  if (D.isDayFinished(day, todayKey())) return doneStage(day);
  return readyStage(day);
}

// ---------- Relatório do dia ----------

function splitBar(video, questoes, pct) {
  if (!video && !questoes) return '<div class="split"></div><p class="note">Nenhum bloco feito neste período.</p>';
  return `
    <div class="split" role="img" aria-label="Videoaula ${pct.video}%, Questões ${pct.questoes}%">
      <span class="seg video" style="flex:${video}"></span><span class="seg questoes" style="flex:${questoes}"></span>
    </div>
    <div class="legend">
      <div class="leg"><i class="dot video"></i><span>Videoaula</span><strong>${pct.video}%</strong><span class="muted">${formatDuration(video)}</span></div>
      <div class="leg"><i class="dot questoes"></i><span>Questões</span><strong>${pct.questoes}%</strong><span class="muted">${formatDuration(questoes)}</span></div>
    </div>`;
}

function longDate(key) {
  return parseKey(key).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
}

function reportView() {
  const tk = todayKey();
  const key = reportDate ?? currentDay()?.date ?? tk;
  const day = store.days[key];
  const back = reportDate ? `<button class="text-btn" data-action="back-week">${icon('chevL')}Semana</button>` : '';

  if (!day) {
    return `
      <section class="locked">
        <div class="lock-badge">${icon('today')}</div>
        <h1>Relatório do dia</h1>
        <p class="muted">${key === tk ? 'Você ainda não fez o plano de hoje.' : 'Nenhum estudo registrado neste dia.'}</p>
        ${key === tk ? '<button class="btn primary" data-action="go" data-view="timer">Planejar o dia</button>' : ''}
      </section>`;
  }

  if (!D.canShowDailyReport(day, store.active.timer.phase, tk)) {
    return `
      <section class="locked">
        <div class="lock-badge">${icon('lock')}</div>
        <h1>Relatório trancado</h1>
        <p class="muted">O resumo de hoje abre quando o último bloco planejado terminar. Feitos até agora: ${D.completedBlocks(day)} de ${day.plan.blocks}.</p>
        ${blockTrack(day, { current: false })}
        <button class="btn primary" data-action="go" data-view="timer">Voltar ao timer</button>
        <button class="text-btn danger" data-action="close-day">Encerrar o dia agora</button>
      </section>`;
  }

  const r = D.buildDailyReport(day);
  const done = day.sessions.filter((s) => s.completed);
  return `
    <section class="page">
      <header class="page-head">
        ${back}
        <p class="eyebrow">${esc(longDate(key))}</p>
        <h1>${r.endedEarly ? 'Dia encerrado' : 'Dia concluído'}</h1>
      </header>
      <div class="summary">
        <div class="summary-main">
          <span class="big">${formatDuration(r.netSeconds)}</span>
          <span class="lbl">horas líquidas de estudo</span>
        </div>
        <dl class="facts">
          <div><dt>Blocos</dt><dd>${r.doneBlocks} de ${r.plannedBlocks}</dd></div>
          <div><dt>Do planejado</dt><dd>${r.adherence}%</dd></div>
        </dl>
      </div>
      <div class="section">
        <h2>Videoaula × Questões</h2>
        ${splitBar(r.byTag.video, r.byTag.questoes, r.percent)}
      </div>
      <div class="section">
        <h2>Bloco a bloco</h2>
        <ol class="timeline">
          ${r.checklist.map((c, i) => c.done ? `
            <li class="ok">
              <span class="check">${icon('check')}</span>
              <span class="tl-main"><strong>Bloco ${c.index}</strong><small>${formatDuration(c.seconds)} · terminou às ${hhmm(new Date(done[i].endedAt))}</small></span>
              <span class="tag-pill ${c.tag}">${icon(TAG_ICON[c.tag])}${D.TAGS[c.tag].label}</span>
            </li>` : `
            <li class="miss">
              <span class="check">${icon('minus')}</span>
              <span class="tl-main"><strong>Bloco ${c.index}</strong><small>não feito</small></span>
              <span></span>
            </li>`).join('')}
        </ol>
        ${r.partialSeconds ? `<p class="note">Inclui ${formatDuration(r.partialSeconds)} de bloco interrompido.</p>` : ''}
      </div>
    </section>`;
}

// ---------- Semana ----------

function weekChart(w) {
  const tk = todayKey();
  const top = Math.max(3600, ...w.days.map((d) => d.total));
  const scale = Math.ceil(top / 3600) * 3600; // arredonda para a hora cheia
  const cols = w.days.map((d) => {
    const label = d.locked ? icon('lock') : d.total ? shortDuration(d.total) : '';
    const attrs = d.hasReport ? `data-action="open-day" data-key="${d.key}"` : 'disabled';
    const what = d.locked ? 'trancado até encerrar o dia' : d.future ? 'ainda não chegou' : d.total ? formatDuration(d.total) : 'sem estudo';
    return `
      <button class="wcol ${d.key === tk ? 'today' : ''} ${d.future ? 'future' : ''}" ${attrs} aria-label="${d.label}: ${what}">
        <span class="wbar">
          <span class="wval">${label}</span>
          <span class="wstack" style="height:${(d.total / scale) * 100}%">
            <span class="questoes" style="flex:${d.questoes}"></span><span class="video" style="flex:${d.video}"></span>
          </span>
        </span>
        <span class="wday">${d.label}</span>
      </button>`;
  }).join('');
  return `<div class="wchart" role="group" aria-label="Horas líquidas por dia">${cols}</div>`;
}

function weekView() {
  const tk = todayKey();
  const ref = addDays(tk, weekOffset * 7);
  const w = buildWeek(store.days, ref, tk);
  const fmt = (k) => parseKey(k).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', '');
  const name = weekOffset === 0 ? 'Esta semana' : weekOffset === -1 ? 'Semana passada' : 'Semana';
  const notes = [];
  if (w.bestDay) notes.push(`Melhor dia: ${esc(longDate(w.bestDay.key))}, com ${formatDuration(w.bestDay.total)}. Toque numa coluna para abrir o relatório do dia.`);
  if (w.todayLocked) notes.push('Hoje entra na conta quando o dia for encerrado.');
  return `
    <section class="page">
      <div class="week-nav">
        <button class="icon-btn" data-action="week" data-dir="-1" aria-label="Semana anterior">${icon('chevL')}</button>
        <div><p class="eyebrow">${name}</p><strong>${fmt(w.keys[0])} a ${fmt(w.keys[6])}</strong></div>
        <button class="icon-btn" data-action="week" data-dir="1" ${weekOffset >= 0 ? 'disabled' : ''} aria-label="Próxima semana">${icon('chevR')}</button>
      </div>
      <div class="summary">
        <div class="summary-main">
          <span class="big">${formatDuration(w.totals.total)}</span>
          <span class="lbl">horas líquidas na semana</span>
        </div>
        <dl class="facts">
          <div><dt>Dias estudados</dt><dd>${w.studiedDays}</dd></div>
          <div><dt>Média por dia estudado</dt><dd>${formatDuration(w.avgPerStudiedDay)}</dd></div>
        </dl>
      </div>
      ${weekChart(w)}
      <div class="section">
        <h2>Videoaula × Questões</h2>
        ${splitBar(w.totals.video, w.totals.questoes, w.percent)}
      </div>
      ${notes.map((n) => `<p class="note">${n}</p>`).join('')}
    </section>`;
}

// ---------- Ajustes ----------

function settingsView() {
  const s = store.settings;
  const p = s.defaultPlan;
  const native = focus.dnd.mode() === 'native';
  return `
    <section class="page">
      <h1>Ajustes</h1>

      <div class="group">
        <h2>Plano padrão</h2>
        <p>${p.blocks} blocos de ${p.focusMin} min, ${p.breakMin ? `${p.breakMin} min de intervalo` : 'sem intervalo'}.</p>
        <p class="note">Ele muda quando você salva o plano do dia.</p>
      </div>

      <div class="group">
        <h2>Som</h2>
        <label class="row-item" for="s-volume">${icon('volume')}<span>Volume do bip</span><output id="vol-out" for="s-volume">${Math.round(s.volume * 100)}%</output></label>
        <input id="s-volume" type="range" min="0" max="1" step="0.05" value="${s.volume}" data-setting="volume">
        <div class="test-row">
          <span class="note">Ouvir:</span>
          <button class="chip" data-action="test-beep" data-kind="focus">Fim do bloco</button>
          <button class="chip" data-action="test-beep" data-kind="break">Fim do intervalo</button>
          <button class="chip" data-action="test-beep" data-kind="final">Último bloco</button>
        </div>
      </div>

      <div class="group">
        <h2>Modo foco</h2>
        <label class="row-item" for="s-fullscreen">${icon('expand')}<span>Tela cheia ao iniciar o bloco</span>
          <input id="s-fullscreen" class="switch" type="checkbox" role="switch" data-setting="fullscreen" ${s.fullscreen ? 'checked' : ''}>
        </label>
        <p class="note">Durante o bloco a tela fica acesa e só o cronômetro aparece. Com o celular de lado, sobra só o relógio.</p>
      </div>

      <div class="group" id="dnd">
        <h2>Silenciar notificações</h2>
        ${native
          ? '<p>O Não Perturbe liga sozinho no início de cada bloco e desliga no intervalo.</p>'
          : `<p class="note">Navegadores não deixam um site silenciar o celular. O Helenodoro não manda notificação nenhuma; para calar os outros apps, ligue o modo do sistema antes do bloco.</p>
        <details><summary>iPhone</summary>
          <ol><li>Ajustes → Foco → <strong>+</strong>. Crie o foco “Estudo” e libere só as chamadas dos favoritos.</li>
          <li>Antes do bloco, abra a Central de Controle e ligue “Estudo”.</li>
          <li>Adicione o Helenodoro à Tela de Início (Compartilhar → Adicionar à Tela de Início) para abrir sem barras.</li></ol>
        </details>
        <details><summary>Android</summary>
          <ol><li>Puxe a barra rápida e ligue <strong>Não perturbe</strong>.</li>
          <li>Para pausar apps que distraem: Configurações → Bem-estar digital → <strong>Modo foco</strong>.</li>
          <li>Instale o app pelo menu do Chrome → “Instalar app”.</li></ol>
        </details>
        <details><summary>Computador</summary>
          <ol><li>Mac: Central de Controle → Foco.</li><li>Windows: Configurações → Sistema → Foco.</li></ol>
        </details>`}
      </div>

      <div class="group">
        <h2>Seus dados</h2>
        <p class="note">Ficam só neste aparelho, neste navegador. Copie de vez em quando para ter um backup.</p>
        <div class="row">
          <button class="btn small" data-action="copy-data">${icon('copy')}<span>Copiar dados</span></button>
          ${embedded ? '' : `<button class="btn ghost small" data-action="export">${icon('download')}<span>Baixar arquivo</span></button>`}
        </div>
        ${exportOpen ? `
          <label class="note" for="export-text">Não deu para copiar sozinho. Selecione o texto abaixo e copie.</label>
          <textarea id="export-text" rows="6" readonly>${esc(exportJson())}</textarea>` : ''}
      </div>
    </section>`;
}

// ---------- Montagem ----------

const TABS = [
  ['timer', 'tomato', 'Timer'],
  ['hoje', 'today', 'Hoje'],
  ['semana', 'week', 'Semana'],
  ['ajustes', 'settings', 'Ajustes'],
];

function sheet() {
  return `
    <div class="sheet-wrap" data-action="ask-cancel">
      <div class="sheet" role="alertdialog" aria-modal="true" aria-labelledby="ask-title" aria-describedby="ask-text" data-action="noop">
        <div><strong id="ask-title">${ask.title}</strong><p id="ask-text">${ask.text}</p></div>
        <div class="sheet-actions">
          <button class="btn" id="ask-cancel" data-action="ask-cancel">Cancelar</button>
          <button class="btn danger" data-action="ask-ok">${ask.ok}</button>
        </div>
      </div>
    </div>`;
}

function render() {
  const phase = store.active.timer.phase;
  const inFocus = phase === Phase.FOCUS;
  const timing = phase !== Phase.IDLE;
  if (timing) view = 'timer';

  document.body.classList.toggle('immersive', inFocus);
  document.body.classList.toggle('timing', timing);
  document.body.classList.toggle('paused', timing && !store.active.timer.running);
  if (!inFocus) document.body.classList.remove('show-controls');

  // A página rola dentro do <main> (a barra de abas fica presa embaixo); mantém a rolagem ao redesenhar a mesma aba.
  const oldMain = $app.querySelector('main.view');
  const keepScroll = oldMain && lastView === view ? oldMain.scrollTop : 0;

  const body =
    view === 'hoje' ? reportView()
    : view === 'semana' ? weekView()
    : view === 'ajustes' ? settingsView()
    : timerView();

  const date = parseKey(todayKey()).toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' }).replaceAll('.', '');

  $app.innerHTML = `
    <header class="chrome topbar">
      <img src="tomato.svg" alt="" width="28" height="28"><span class="brand">Helenodoro</span>
      <span class="topbar-date">${date}</span>
    </header>
    <main class="view view-${view}">${body}</main>
    <nav class="chrome tabbar" aria-label="Seções">
      <div class="tabbar-inner">
        ${TABS.map(([k, ic, label]) => `
          <button data-action="go" data-view="${k}" class="${view === k ? 'is-on' : ''}" ${view === k ? 'aria-current="page"' : ''} ${timing && k !== 'timer' ? 'disabled' : ''}>
            ${icon(ic)}<small>${label}</small>
          </button>`).join('')}
      </div>
    </nav>
    ${ask ? sheet() : ''}
    ${toast ? `<div class="toast" role="status">${esc(toast)}</div>` : ''}`;

  const newMain = $app.querySelector('main.view');
  if (newMain) newMain.scrollTop = lastView === view ? keepScroll : 0;
  lastView = view;
  if (scrollTarget) {
    document.getElementById(scrollTarget)?.scrollIntoView({ block: 'start' });
    scrollTarget = null;
  }
  paintClock();
}

function paintClock() {
  const t = store.active.timer;
  if (t.phase === Phase.IDLE) {
    document.title = 'Helenodoro';
    return;
  }
  const rem = T.remainingMs(t, Date.now());
  const text = T.formatClock(rem);
  const el = document.getElementById('clock');
  if (el && el.textContent !== text) {
    el.textContent = text;
    el.classList.toggle('long', text.length > 5);
  }
  const ring = document.getElementById('ring');
  if (ring && t.durationMs) ring.setAttribute('stroke-dashoffset', (100 * (1 - rem / t.durationMs)).toFixed(2));
  document.title = `${text} · ${t.phase === Phase.FOCUS ? 'Foco' : 'Intervalo'}`;
}

// ---------- Plano: passo a passo, atalhos e resumo ao vivo ----------

function refreshPlanForm(form) {
  const sum = document.getElementById('plan-sum');
  if (sum) sum.innerHTML = planSummary(readPlan(form), Number(form.dataset.done) || 0);
  form.querySelectorAll('.chip').forEach((c) => {
    c.classList.toggle('is-on', Number(form.elements[c.dataset.set].value) === Number(c.dataset.val));
  });
}

function stepInput(btn) {
  const input = btn.form?.elements[btn.dataset.step];
  if (!input) return;
  const delta = Number(btn.dataset.delta);
  const v = Number(input.value) || 0;
  // Minutos andam de 5 em 5 e encaixam no múltiplo de 5 mais próximo.
  let next = Math.abs(delta) === 5 ? (delta > 0 ? Math.floor(v / 5) * 5 + 5 : Math.ceil(v / 5) * 5 - 5) : v + delta;
  next = Math.min(Number(input.max), Math.max(Number(input.min), next));
  input.value = next;
  refreshPlanForm(btn.form);
}

// ---------- Eventos ----------

$app.addEventListener('click', (e) => {
  const step = e.target.closest('[data-step]');
  if (step) return stepInput(step);
  const tagBtn = e.target.closest('[data-tag]');
  if (tagBtn) {
    store.active.tag = tagBtn.dataset.tag;
    persist();
    return render();
  }
  const chip = e.target.closest('[data-set]');
  if (chip) {
    const input = chip.form?.elements[chip.dataset.set];
    if (input) input.value = chip.dataset.val;
    if (chip.form) refreshPlanForm(chip.form);
    return;
  }
  const el = e.target.closest('[data-action]');
  const a = el?.dataset.action;
  if (a === 'noop') return;
  if (a === 'ask-cancel') return closeAsk();
  if (a === 'ask-ok') {
    const run = ask?.run;
    ask = null;
    return run ? run() : render();
  }
  // Celular deitado: só o cronômetro aparece, então tocar na tela pausa/continua.
  if (document.body.classList.contains('timing') && focus.isLandscape() && e.target.closest('.stage')) {
    return togglePause();
  }
  if (!el) return;
  if (a === 'reveal') return showControls();
  if (a === 'go') { view = el.dataset.view; reportDate = null; editingPlan = false; return render(); }
  if (a === 'how-dnd') { view = 'ajustes'; scrollTarget = 'dnd'; return render(); }
  if (a === 'start') return startFocus();
  if (a === 'pause') return togglePause();
  if (a === 'reset') return resetPhase();
  if (a === 'edit-plan') { editingPlan = true; formErrors = []; return render(); }
  if (a === 'cancel-plan') { editingPlan = false; formErrors = []; return render(); }
  if (a === 'close-day') return closeDay();
  if (a === 'week') { weekOffset = Math.min(0, weekOffset + Number(el.dataset.dir)); return render(); }
  if (a === 'open-day') { reportDate = el.dataset.key; view = 'hoje'; return render(); }
  if (a === 'back-week') { reportDate = null; view = 'semana'; return render(); }
  if (a === 'test-beep') return sound.beepNow(el.dataset.kind, store.settings.volume);
  if (a === 'copy-data') return copyData();
  if (a === 'export') return downloadData();
});

$app.addEventListener('submit', (e) => {
  if (e.target.id === 'plan-form') {
    e.preventDefault();
    savePlan(e.target);
  }
});

$app.addEventListener('input', (e) => {
  const form = e.target.closest('#plan-form');
  if (form) return refreshPlanForm(form);
  const key = e.target.dataset.setting;
  if (!key) return;
  store.settings[key] = e.target.type === 'checkbox' ? e.target.checked : Number(e.target.value);
  if (key === 'volume') {
    const out = document.getElementById('vol-out');
    if (out) out.textContent = `${Math.round(store.settings.volume * 100)}%`;
  }
  persist();
});

// Navegadores só liberam áudio depois de um toque.
window.addEventListener('pointerdown', () => sound.unlock());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { sound.unlock(); tick(); }
});

document.addEventListener('keydown', (e) => {
  if (ask && e.key === 'Escape') return closeAsk();
  if (ask || e.target.matches('input, textarea, button')) return;
  if (e.code === 'Space' && store.active.timer.phase !== Phase.IDLE) {
    e.preventDefault();
    togglePause();
  }
});

focus.onOrientationChange(() => render());

// ---------- Início ----------

function tick() {
  const t = store.active.timer;
  if (t.phase === Phase.IDLE) return;
  if (T.isFinished(t, Date.now())) completePhase(false);
  else paintClock();
}

// Recupera o que terminou enquanto o app estava fechado (sem bipar atrasado).
let guard = 0;
while (store.active.timer.phase !== Phase.IDLE && T.isFinished(store.active.timer, Date.now()) && guard++ < 50) {
  completePhase(true);
}
armAlarm();
render();
setInterval(tick, 250);

if ('serviceWorker' in navigator && location.protocol === 'https:' && !embedded) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
