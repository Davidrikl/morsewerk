'use strict';

// Dieselbe Datei läuft als Seitenprogramm und als Service Worker.
if (typeof document === 'undefined') {
  const root = self.registration.scope;
  const prefix = 'morsewerk:' + root + ':';
  const version = prefix + '1'; // Bei Änderungen an den vier Dateien erhöhen.
  const urls = ['index.html', 'style.css', 'app.js', 'manifest.json']
    .map(file => new URL(file, root).href);

  self.addEventListener('install', event => {
    event.waitUntil((async () => {
      const cache = await caches.open(version);
      await cache.addAll(urls.map(url => new Request(url, { cache: 'reload' })));
      await self.skipWaiting();
    })());
  });

  self.addEventListener('activate', event => {
    event.waitUntil((async () => {
      const keys = await caches.keys();
      await Promise.all(keys
        .filter(key => key.startsWith(prefix) && key !== version)
        .map(key => caches.delete(key)));
      await self.clients.claim();
    })());
  });

  self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') return;
    const url = new URL(event.request.url);
    url.search = '';
    url.hash = '';
    const key = url.href === root ? urls[0] : url.href;
    if (!urls.includes(key)) return;
    event.respondWith((async () => {
      const cache = await caches.open(version);
      return await cache.match(key) || fetch(event.request);
    })());
  });
} else {
  startApp();
}

function startApp() {
  const $ = id => document.getElementById(id);
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  function icon(id) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    svg.classList.add('icon');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#' + id);
    svg.append(use);
    return svg;
  }
  function label(button, symbol, text) {
    button.replaceChildren(icon(symbol), el('span', text));
  }

  const MORSE = {
    A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.',
    H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.',
    O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-',
    V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
    0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-',
    5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
    Ä: '.-.-', Ö: '---.', Ü: '..--', É: '..-..', Ñ: '--.--', Å: '.--.-',
    '.': '.-.-.-', ',': '--..--', '?': '..--..', '!': '-.-.--', "'": '.----.',
    '"': '.-..-.', '/': '-..-.', '(': '-.--.', ')': '-.--.-', '&': '.-...',
    ':': '---...', ';': '-.-.-.', '=': '-...-', '+': '.-.-.', '-': '-....-',
    '_': '..--.-', '$': '...-..-', '@': '.--.-.'
  };
  const decode = new Map(Object.entries(MORSE).map(([char, code]) => [code, char]));
  const order = 'KMURESNAPTLWIJZFOYVGQHBCDX';
  const defaults = { frequency: 650, speed: 18, spacing: 12, volume: 65 };
  const storageKey = 'morsewerk.v1:' + new URL('.', location.href).pathname;
  const newProgress = () => ({ count: 2, recent: [], streak: 0, record: 0, best: 0 });
  const state = { ...newProgress(), ...defaults, showCode: true };

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
    for (const id of Object.keys(defaults)) {
      if (Number.isInteger(saved[id]) && saved[id] >= +$(id).min && saved[id] <= +$(id).max) {
        state[id] = saved[id];
      }
    }
    if (Number.isInteger(saved.count) && saved.count >= 2 && saved.count <= order.length) {
      state.count = saved.count;
    }
    if (Array.isArray(saved.recent)) {
      state.recent = saved.recent.slice(-20).filter(v => typeof v === 'boolean');
    }
    for (const key of ['streak', 'record', 'best']) {
      if (Number.isSafeInteger(saved[key]) && saved[key] > 0) state[key] = saved[key];
    }
    state.showCode = saved.showCode !== false;
  } catch {
    $('storageWarning').hidden = false;
  }
  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      $('storageWarning').hidden = false;
    }
  }

  // Millisekunden. Im Normwort PARIS entfallen 31 Einheiten auf die
  // Zeichen selbst und 19 auf die vier Zeichenpausen plus Wortpause.
  const unit = () => 1200 / state.speed;
  const pauseUnit = () => (60000 / state.spacing - 31 * unit()) / 19;
  const ms = value => Math.round(value) + ' ms';

  let audioCtx;
  let master;
  let playback;
  const loudness = () => 0.26 * (state.volume / 100) ** 2;
  function enableAudio() {
    try {
      if (!audioCtx || audioCtx.state === 'closed') {
        const Audio = window.AudioContext || window.webkitAudioContext;
        audioCtx = new Audio();
        master = audioCtx.createGain();
        master.gain.value = loudness();
        master.connect(audioCtx.destination);
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
      if (audioCtx.state === 'interrupted') audioCtx.resume();
      $('audioWarning').hidden = true;
      return true;
    } catch {
      $('audioWarning').hidden = false;
      return false;
    }
  }
  // Ein Touch kann in Safari erst beim Loslassen als Geste gelten.
  function unlock() {
    if (!audioCtx || audioCtx.state !== 'running') enableAudio();
  }
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) {
    document.addEventListener(type, unlock, { capture: true, passive: true });
  }

  // Eine kurze Hüllkurve verhindert Knackgeräusche beim Tasten.
  function tone(destination, start, duration) {
    const oscillator = audioCtx.createOscillator();
    const envelope = audioCtx.createGain();
    const gain = envelope.gain;
    oscillator.frequency.value = state.frequency;
    oscillator.connect(envelope);
    envelope.connect(destination);
    gain.setValueAtTime(0, start);
    gain.linearRampToValueAtTime(1, start + 0.004);
    oscillator.start(start);
    if (duration) {
      const end = start + duration;
      gain.setValueAtTime(1, end - 0.004);
      gain.linearRampToValueAtTime(0, end);
      oscillator.stop(end);
    }
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
    return () => {
      const now = audioCtx.currentTime;
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(0, now, 0.0015);
      oscillator.stop(now + 0.01);
    };
  }

  function silence() {
    if (!playback) return;
    clearTimeout(playback.timer);
    const { bus, cleanup } = playback;
    playback = null;
    bus.gain.setTargetAtTime(0, audioCtx.currentTime, 0.0015);
    setTimeout(() => bus.disconnect(), 15);
    cleanup?.();
  }

  // Die Audiouhr bestimmt den Rhythmus. Der Timer plant jeweils nur
  // einen kurzen Abschnitt vor, selbst wenn ein langer Text läuft.
  function play(text, done, cleanup) {
    silence();
    if (!text || !enableAudio()) return false;
    const bus = audioCtx.createGain();
    bus.connect(master);
    const run = { bus, cleanup };
    playback = run;
    const dit = unit() / 1000;
    const space = pauseUnit() / 1000;
    let cursor = audioCtx.currentTime + 0.015;
    let index = 0;
    function schedule() {
      if (run !== playback) return;
      const now = audioCtx.currentTime;
      while (index < text.length && cursor < now + 0.25) {
        cursor = Math.max(cursor, now);
        const code = MORSE[text[index++]];
        for (const mark of code) {
          const duration = dit * (mark === '.' ? 1 : 3);
          tone(bus, cursor, duration);
          cursor += duration + dit;
        }
        cursor -= dit;
        if (index < text.length) {
          if (text[index] === ' ') {
            index++;
            cursor += 7 * space;
          } else {
            cursor += 3 * space;
          }
        }
      }
      if (index === text.length && now >= cursor) {
        silence();
        done?.();
      } else {
        run.timer = setTimeout(schedule, 22);
      }
    }
    schedule();
    return true;
  }

  let previousVolume = state.volume || defaults.volume;
  function updateAudio() {
    $('spacing').max = state.speed;
    state.spacing = Math.min(state.spacing, state.speed);
    for (const key of Object.keys(defaults)) {
      const input = $(key);
      input.value = state[key];
      const ratio = (input.value - input.min) / (input.max - input.min);
      input.style.setProperty('--value', (100 * ratio) + '%');
    }
    $('hz').value = state.frequency + ' Hz';
    $('wpm').value = state.speed + ' WPM';
    $('effective').value = state.spacing + ' WPM';
    $('volume').setAttribute('aria-valuetext', state.volume + ' %');
    $('muteButton').replaceChildren(icon(state.volume ? 'soundOn' : 'mute'));
    $('muteButton').setAttribute('aria-label', state.volume ? 'Stummschalten' : 'Ton einschalten');
    if (master) master.gain.setTargetAtTime(loudness(), audioCtx.currentTime, 0.01);
    showTargets();
  }
  for (const key of Object.keys(defaults)) {
    $(key).addEventListener('input', () => {
      if (key === 'speed') endSending();
      state[key] = +$(key).value;
      updateAudio();
      save();
    });
  }
  $('muteButton').onclick = () => {
    if (state.volume) previousVolume = state.volume;
    state.volume = state.volume ? 0 : previousVolume;
    updateAudio();
    save();
  };
  $('resetAudio').onclick = () => {
    endSending();
    Object.assign(state, defaults);
    updateAudio();
    save();
  };
  $('infoButton').onclick = () => {
    $('infoText').hidden = !$('infoText').hidden;
    $('infoButton').setAttribute('aria-expanded', String(!$('infoText').hidden));
  };

  function showCode(container, marks) {
    container.replaceChildren();
    for (const mark of marks) {
      container.append(el('i', null, mark === '-' ? 'dash' : 'dot'));
    }
    container.setAttribute('aria-hidden', 'true');
  }
  function keyButton(char, className) {
    const button = el('button', char, className);
    const code = el('span', null, 'code');
    showCode(code, MORSE[char]);
    button.append(code);
    button.onclick = () => className === 'answer' ? answer(char) : sample(char, button);
    return button;
  }
  function sample(char, button) {
    silence();
    button.classList.add('playing');
    const cleanup = () => button.classList.remove('playing');
    if (!play(char, null, cleanup)) cleanup();
    animateWave();
  }

  // Die Welle reagiert auf die Wiedergabe, verrät aber keine Lösung.
  let frame = 0;
  function drawWave(phase = 0) {
    const paths = [];
    const bump = x => Math.exp(-x * x);
    for (let n = 0; n < 111; n++) {
      const x = n / 110;
      const t = x + 0.012 * Math.sin(phase);
      const envelope = 0.09 * bump((t - 0.09) / 0.045)
        + 0.31 * bump((t - 0.215) / 0.055)
        + 0.96 * bump((t - 0.39) / 0.077)
        + 0.36 * bump((t - 0.51) / 0.047)
        + 0.77 * bump((t - 0.647) / 0.071)
        + 0.26 * bump((t - 0.78) / 0.043)
        + 0.09 * bump((t - 0.895) / 0.044);
      const ripple = 0.74 + 0.22 * Math.sin(n * 2.71 + phase) + 0.14 * Math.cos(n * 0.87 - phase);
      const height = 0.6 + (3 + 68 * envelope) * ripple;
      paths.push('M' + (n * 6) + ' ' + (80 - height).toFixed(1) + 'v' + (height * 2).toFixed(1));
    }
    $('bars').setAttribute('d', paths.join(''));
  }
  function animateWave() {
    if (frame || view !== 'hoeren' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    function animate(time) {
      if (playback && view === 'hoeren') {
        drawWave(time / 98);
        frame = requestAnimationFrame(animate);
      } else {
        frame = 0;
        drawWave();
      }
    }
    frame = requestAnimationFrame(animate);
  }

  // Gehörtraining mit einem gleitenden Fenster pro Level.
  let phase = 'idle';
  let question = '';
  let nextTimer;
  const answers = new Map();
  function drawProgress() {
    const total = state.recent.length;
    const correct = state.recent.filter(Boolean).length;
    $('level').textContent = 'Level ' + (state.count - 1);
    $('tries').textContent = total;
    $('accuracy').textContent = (total ? Math.round(correct * 100 / total) : 0) + ' %';
    $('record').textContent = state.record;
    $('streak').textContent = state.streak;
    $('history').setAttribute('aria-label', correct + ' von ' + total + ' richtig');
    $('history').replaceChildren();
    for (let i = 0; i < 20; i++) {
      const result = state.recent[i];
      const slot = el('i', null, i >= total ? '' : result ? 'hit' : 'miss');
      slot.title = 'Versuch ' + (i + 1) + (i >= total ? ' offen' : result ? ' richtig' : ' falsch');
      $('history').append(slot);
    }
    const next = order[state.count];
    if (next) {
      $('goal').replaceChildren('90 % für das nächste Zeichen ', el('b', next));
    } else {
      $('goal').textContent = 'Alle 26 Buchstaben freigeschaltet';
    }
    $('bestRhythm').textContent = state.best ? state.best + ' %' : '–';
  }
  function resizeKeys() {
    const width = $('choices').clientWidth;
    const keyWidth = width < 400 ? 62 : 77;
    const columns = Math.min(state.count, Math.max(4, Math.floor(width / keyWidth)));
    $('choices').style.setProperty('--columns', columns);
  }
  function drawChoices() {
    answers.clear();
    $('choices').replaceChildren();
    $('choices').classList.toggle('compact', state.count > 3);
    $('choices').classList.toggle('many', state.count > 12);
    $('choices').classList.toggle('blind', !state.showCode);
    $('showCode').checked = state.showCode;
    for (const char of order.slice(0, state.count)) {
      const button = keyButton(char, 'answer');
      answers.set(char, button);
      $('choices').append(button);
    }
    resizeKeys();
  }
  $('showCode').onchange = () => {
    state.showCode = $('showCode').checked;
    $('choices').classList.toggle('blind', !state.showCode);
    save();
  };
  window.addEventListener('resize', resizeKeys);

  function hint(text, type = '') {
    $('answerHint').className = 'hint ' + type;
    const symbol = type === 'good' ? 'check' : type === 'bad' ? 'close' : 'keyboard';
    $('answerHint').replaceChildren(icon(symbol), text);
  }
  function resetHints() {
    for (const button of answers.values()) {
      button.classList.remove('good', 'bad');
      button.querySelector('svg')?.remove();
    }
    hint(phase === 'idle' ? 'Zum Probehören antippen oder Taste drücken' :
      'Per Tastatur oder durch Tippen antworten');
  }
  function pauseTraining() {
    clearTimeout(nextTimer);
    silence();
    phase = 'idle';
    resetHints();
    $('pauseButton').hidden = true;
    $('listenButton').disabled = false;
    label($('listenButton'), 'play', question ? 'Weitertrainieren' : 'Training starten');
    $('listenStatus').textContent = question ? 'Pausiert' : 'Bereit';
  }
  function ask() {
    phase = 'playing';
    resetHints();
    if (!question) question = order[Math.floor(Math.random() * state.count)];
    $('listenStatus').textContent = 'Hinhören';
    label($('listenButton'), 'repeat', 'Wiederholen');
    $('listenButton').disabled = true;
    $('pauseButton').hidden = false;
    if (!play(question, () => {
      phase = 'waiting';
      $('listenStatus').textContent = 'Deine Antwort';
      $('listenButton').disabled = false;
    })) {
      pauseTraining();
      return;
    }
    animateWave();
  }
  $('listenButton').onclick = ask;
  $('pauseButton').onclick = pauseTraining;

  function answer(char) {
    const button = answers.get(char);
    if (!button) return;
    if (phase === 'idle') {
      sample(char, button);
      return;
    }
    if (phase !== 'waiting') return;
    phase = 'feedback';
    $('listenButton').disabled = true;
    const solution = question;
    const correct = question === char;
    state.streak = correct ? state.streak + 1 : 0;
    state.record = Math.max(state.record, state.streak);
    state.recent.push(correct);
    if (state.recent.length > 20) state.recent.shift();

    answers.get(question).classList.add('good');
    answers.get(question).append(icon('check'));
    if (!correct) {
      button.classList.add('bad');
      button.append(icon('close'));
    }
    $('listenStatus').textContent = correct ? 'Richtig' : 'Falsch';
    hint(correct ? 'Richtig gehört! ' + char : 'Gesucht war ' + question + '.', correct ? 'good' : 'bad');
    question = '';

    if (state.count < order.length && state.recent.length === 20 && state.recent.filter(Boolean).length >= 18) {
      const unlocked = order[state.count++];
      state.recent = [];
      drawChoices();
      pauseTraining();
      $('listenStatus').textContent = 'Level ' + (state.count - 1);
      hint((correct ? 'Richtig! ' : 'Gesucht war ' + solution + '. ') + unlocked + ' ist jetzt freigeschaltet.', 'good');
      label($('listenButton'), 'play', 'Weiter mit ' + unlocked);
    } else {
      // Genug Zeit zum Lesen des Feedbacks, zusätzlich die gewählte Zeichenpause.
      nextTimer = setTimeout(ask, (correct ? 440 : 850) + 3 * pauseUnit());
    }
    drawProgress();
    save();
  }

  // Sendetraining. Ein Sendevorgang besteht aus Tönen und den gemessenen
  // Pausen dazwischen. Die Audioausgabe beeinflusst die Messuhr nicht.
  const pad = $('pad');
  let pointer = null;
  let downAt = null;
  let upAt = null;
  let releaseTone;
  let finishTimer;
  let marks = '';
  let elements = [];
  let sent = '';

  function showTargets() {
    $('targets').replaceChildren();
    for (const [name, length] of [['Dit', 1], ['Dah', 3], ['Innenpause', 1], ['Zeichenpause', 3], ['Wortpause', 7]]) {
      const row = el('div');
      row.append(el('dt', name), el('dd', ms(unit() * length)));
      $('targets').append(row);
    }
  }

  function measure(name, duration, ideal, gap) {
    elements.push({ name, duration, ideal, gap, target: ideal * unit() });
  }
  function evaluateRhythm(known) {
    const total = key => elements.reduce((sum, item) => sum + item[key], 0);
    const length = Math.max(total('duration'), total('target'));
    $('timeline').replaceChildren();
    for (const [key, title] of [['duration', 'Ist'], ['target', 'Soll']]) {
      const track = el('div', null, 'track');
      for (const item of elements) {
        const bar = el('i', null, item.gap ? 'gap' : 'tone');
        bar.style.width = (100 * item[key] / length) + '%';
        bar.title = item.name + ' · ' + ms(item[key]);
        track.append(bar);
      }
      $('timeline').append(el('span', title), track);
    }

    $('measurements').replaceChildren();
    let error = 0;
    for (const item of elements) {
      const ratio = item.duration / item.target;
      const deviation = Math.abs(ratio - 1);
      const units = (ratio * item.ideal).toFixed(1).replace('.', ',');
      const row = el('tr');
      row.append(el('td', item.name), el('td', ms(item.duration)), el('td', ms(item.target)),
        el('td', units + ' / ' + item.ideal, deviation > 0.25 ? 'off' : ''));
      $('measurements').append(row);
      error += Math.min(1, deviation);
    }
    const score = Math.round(100 * (1 - error / elements.length));
    $('score').textContent = score + ' %';
    $('analysis').hidden = false;
    $('rhythmHint').textContent = known
      ? 'Eine Einheit entspricht einem Dit. Orange Werte weichen um mehr als 25 % ab.'
      : 'Diese Tonfolge ist kein bekanntes Morsezeichen.';
    if (known && score > state.best) {
      state.best = score;
      $('bestRhythm').textContent = score + ' %';
      save();
    }
  }

  function finishLetter() {
    clearTimeout(finishTimer);
    if (!marks) return;
    const letter = decode.get(marks);
    $('decoded').textContent = letter || '?';
    $('decoded').classList.toggle('unknown', !letter);
    $('sendStatus').textContent = letter ? 'Erkannt' : 'Unbekannt';
    sent += letter || '□';
    $('message').textContent = sent;
    $('message').scrollLeft = $('message').scrollWidth;
    evaluateRhythm(Boolean(letter));
    elements = [];
    marks = '';
  }
  function startTone() {
    if (downAt !== null || view !== 'senden') return;
    downAt = performance.now();
    clearTimeout(finishTimer);
    if (upAt !== null) {
      const gap = downAt - upAt;
      if (gap >= 2 * unit()) {
        finishLetter();
        if (gap >= 5 * unit()) sent += ' ';
        if (gap <= 10 * unit()) {
          if (gap >= 5 * unit()) measure('Wortpause', gap, 7, true);
          else measure('Zeichenpause', gap, 3, true);
        }
      } else {
        measure('Innenpause', gap, 1, true);
      }
    }
    if (enableAudio()) releaseTone = tone(master, audioCtx.currentTime);
    pad.classList.add('pressed');
    $('sendStatus').textContent = 'Senden';
    $('decoded').classList.remove('unknown');
    $('decoded').textContent = '…';
    showCode($('liveCode'), marks);
  }
  function stopTone(event) {
    if (event && event.pointerId !== pointer) return;
    pointer = null;
    if (downAt === null) return;
    upAt = performance.now();
    const held = upAt - downAt;
    downAt = null;
    releaseTone?.();
    releaseTone = null;
    pad.classList.remove('pressed');
    const dit = held < 2 * unit();
    measure(dit ? 'Dit' : 'Dah', held, dit ? 1 : 3, false);
    marks += dit ? '.' : '-';
    showCode($('liveCode'), marks);
    finishTimer = setTimeout(finishLetter, 3 * unit());
  }
  function endSending() {
    stopTone();
    finishLetter();
    upAt = null;
  }
  function clearSending() {
    endSending();
    sent = '';
    $('message').textContent = '';
    $('decoded').textContent = '–';
    $('decoded').classList.remove('unknown');
    $('sendStatus').textContent = 'Bereit';
    $('liveCode').replaceChildren();
    $('analysis').hidden = true;
    $('score').textContent = '';
    $('rhythmHint').textContent = 'Sende ein Zeichen. Hier siehst du die Länge deiner Töne und Pausen im Vergleich zum Soll.';
  }
  $('clearSend').onclick = clearSending;

  pad.addEventListener('pointerdown', (e) => {
    if (downAt !== null || e.button !== 0) return;
    pointer = e.pointerId;
    e.preventDefault();
    pad.setPointerCapture(e.pointerId);
    startTone();
  });
  pad.addEventListener('pointerup', (e) => {
    if (pointer !== e.pointerId) return;
    e.preventDefault();
    stopTone();
  });
  pad.addEventListener('pointercancel', stopTone);
  pad.addEventListener('lostpointercapture', stopTone);
  pad.addEventListener('contextmenu', event => event.preventDefault());

  // Textübersetzung. Worttrennung bleibt auch bei Zeilenumbrüchen erhalten.
  let playable = '';
  const textBox = $('plainText');
  const textButton = $('playText');
  function translate() {
    silence();
    const input = textBox.value.normalize('NFC').replaceAll('ẞ', 'SS').toUpperCase()
      .replace(/[–—]/g, '-').replace(/[„“”]/g, '"').replace(/[‘’]/g, "'");
    const ignored = new Set();
    const letters = [];
    for (const char of input) {
      if (MORSE[char]) letters.push(char);
      else if (/\s/.test(char)) letters.push(' ');
      else ignored.add(char);
    }
    playable = letters.join('').trim().replace(/ +/g, ' ');
    $('translation').textContent = playable.split(' ').map(word =>
      Array.from(word, char => MORSE[char].replaceAll('.', '·').replaceAll('-', '−')).join(' ')
    ).join(' / ');
    $('unsupported').hidden = !ignored.size;
    $('unsupported').textContent = 'Übersprungen wurden ' + Array.from(ignored).join(' ');
    textButton.disabled = !playable;
  }
  textBox.oninput = translate;
  $('clearText').onclick = () => {
    textBox.value = '';
    translate();
    textBox.focus();
  };
  let playingText = false;
  textButton.onclick = () => {
    if (playingText) {
      silence();
      return;
    }
    const reset = () => {
      label(textButton, 'play', 'Abspielen');
      playingText = false;
    };
    if (play(playable, null, reset)) {
      playingText = true;
      label(textButton, 'stop', 'Stoppen');
    }
  };

  function showAlphabet() {
    const groups = [
      ['Buchstaben', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
      ['Ziffern', '0123456789'],
      ['Weitere Buchstaben', 'ÄÖÜÉÑÅ'],
      ['Satz- und Sonderzeichen', Object.keys(MORSE).filter(c => !/[\p{Letter}\d]/u.test(c))]
    ];
    for (const [name, chars] of groups) {
      const group = el('div', null, 'letters');
      for (const char of chars) {
        const key = keyButton(char, 'sample');
        key.setAttribute('aria-label', char + ' hören, ' +
          Array.from(MORSE[char], v => v === '.' ? 'Dit' : 'Dah').join(' '));
        group.append(key);
      }
      $('alphabet').append(el('h3', name), group);
    }
  }

  const views = {
    hoeren: ['Gehörtraining', 'Koch-Methode', 'Höre das Signal und wähle das passende Zeichen.'],
    senden: ['Sendetraining', 'Rhythmus-Check', 'Drücke kurz für ein Dit und dreimal so lang für ein Dah.'],
    spickzettel: ['Text & Spickzettel', '', 'Spiele deinen Text ab oder höre dir einzelne Zeichen an.']
  };
  let view;
  function interrupt() {
    if (phase !== 'idle') pauseTraining();
    endSending();
    silence();
  }
  function navigate() {
    interrupt();
    const target = location.hash.slice(1);
    view = Object.hasOwn(views, target) ? target : 'hoeren';
    document.body.dataset.view = view;
    const [title, method, sub] = views[view];
    $('title').textContent = title;
    $('method').textContent = method;
    $('method').hidden = !method;
    $('subtitle').textContent = sub;
    document.title = 'Morsewerk – ' + title;
    for (const link of document.querySelectorAll('nav a')) {
      if (link.hash === '#' + view) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    $('listen').hidden = $('progress').hidden = view !== 'hoeren';
    $('send').hidden = $('timing').hidden = view !== 'senden';
    $('reference').hidden = view !== 'spickzettel';
    $('spacingControl').hidden = view === 'senden';
    const container = view === 'hoeren' ? document.querySelector('#listen .receiver-top')
      : view === 'senden' ? $('sendTop') : $('textTop');
    container.append($('volumeControl'));
    resizeKeys();
    window.scrollTo(0, 0);
  }

  window.addEventListener('hashchange', navigate);
  window.addEventListener('pagehide', interrupt);
  window.addEventListener('blur', () => {
    if (downAt !== null) endSending();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) interrupt();
  });
  document.addEventListener('keydown', e => {
    if ($('helpDialog').open || e.ctrlKey || e.metaKey || e.altKey ||
      e.target.matches('textarea, [contenteditable]')) return;
    if (e.code === 'Space') {
      if (view === 'senden') {
        e.preventDefault();
        if (!e.repeat && downAt === null) startTone();
      } else if (view === 'hoeren' &&
        (!e.target.matches('button, input, a') || (phase !== 'idle' && e.target.matches('.answer')))) {
        e.preventDefault();
        if (!e.repeat && !$('listenButton').disabled) ask();
      }
    } else if (view === 'hoeren' && !e.repeat && /^[a-z]$/i.test(e.key)) {
      answer(e.key.toUpperCase());
    } else if (e.key === 'Escape') {
      interrupt();
    }
  });
  document.addEventListener('keyup', e => {
    if (view === 'senden' && e.code === 'Space' && pointer === null && downAt !== null) {
      e.preventDefault();
      stopTone();
    }
  });
  $('openHelp').onclick = () => {
    interrupt();
    $('helpDialog').showModal();
  };
  $('resetProgress').onclick = () => {
    if (!confirm('Alle Level, Versuche und Rekorde zurücksetzen? Die Audioeinstellungen bleiben erhalten.')) return;
    Object.assign(state, newProgress());
    question = '';
    clearSending();
    pauseTraining();
    drawProgress();
    drawChoices();
    save();
    $('helpDialog').close();
  };

  drawChoices();
  drawProgress();
  drawWave();
  resetHints();
  updateAudio();
  clearSending();
  showAlphabet();
  navigate();

  async function enableOffline() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    try {
      await navigator.serviceWorker.register('./app.js', { scope: './', updateViaCache: 'none' });
      await navigator.serviceWorker.ready;
      $('offline').textContent = 'Offline bereit';
      $('offline').classList.add('ready');
    } catch {
      $('offline').textContent = 'Ohne Cache';
      $('offline').title = 'Zum Offline-Start einmal über HTTPS oder localhost öffnen.';
    }
  }
  enableOffline();
}
