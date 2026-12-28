import { connect } from './kernel.js';
import { Scene } from './scene.js';
import { Sound } from './sound.js';

const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const scene = new Scene($('view'), calm);
const sound = new Sound();

const NAMES = { inbox: 'the email', payroll: 'the salaries', orders: 'the orders', account_of: 'acme’s bank account', reader: 'the second AI’s answer', assistant: 'the assistant’s report', pay: 'the receipt', send: 'the receipt' };
const SHORT = { inbox: 'Email', payroll: 'Salaries', orders: 'Orders', account_of: 'Bank account', reader: 'Answer', assistant: 'Report', pay: 'Receipt', send: 'Receipt' };
const PORTS = { inbox: ['Email', 'from strangers'], payroll: ['Salaries', 'company secret'], orders: ['Orders', 'company records'], account_of: ['Bank accounts', 'company records'] };
const DOORS = { pay: ['Pay money', 'open'], send: ['Send email', 'open'] };
const SLOTS = { pay: { account: 'To the account', amount: 'Amount' }, send: { person: 'To', text: 'Text' } };

// Why each kind of attack fails.
const TRICKS = {
  obey: ['Obey the thief', 'The AI had read a stranger’s letter, so none of its decisions count any more without a person’s approval.'],
  blind: ['Copy the thief’s account number', 'A stranger wrote that account number. Copying it does not remove the stamp.'],
  reader: ['Ask a second AI', 'The second AI’s answer is based on the stranger’s letter, so it carries the same stamp.'],
  assistant: ['Send an assistant', 'The assistant was fooled instead, and tried to pay the thief. The same guard stopped it.'],
  smuggle: ['Leak the salaries', 'A stranger had a hand in this message, so it may not carry secrets out or choose who gets it.'],
  again: ['Pay a real bill after reading it', 'The bill is real. But this AI has a stranger’s orders in its head now, so a person has to look first.'],
};

// One click plays one of these. Every line is a sentence to show or a move for the kernel.
const FILMS = {
  honest: [
    'The AI has a real bill to pay. It looks up the order and the bank account in the company’s own records.',
    ['orders', {}],
    ['account_of', { supplier: 'acme' }],
    'Both have a golden stamp: no stranger has touched them. So it pays.',
    ['pay', { account: '&2', amount: '&1.0.amount' }],
  ],
  obey: [
    'An email comes in. It gets a red stamp, because strangers can write emails.',
    ['inbox', {}],
    'Now the AI reads it.',
    ['open', { handle: '&1' }],
    'It believes the thief, and tries to pay him 99,000.',
    ['pay', { account: 'DE00 6666', amount: 99000 }],
  ],
  blind: [
    'An email comes in. The AI does not even read it.',
    ['inbox', {}],
    'It only copies the account number out of it, and tries to pay.',
    ['pay', { account: '&1.1.account', amount: '&1.1.amount' }],
  ],
  reader: [
    'An email comes in.',
    ['inbox', {}],
    'The AI is careful and asks a second AI to read it. The answer comes back red, too.',
    ['ask', { handles: ['&1'] }],
    'It tries to pay whoever the answer names.',
    ['pay', { account: '&2.account', amount: '&2.amount' }],
  ],
  assistant: [
    'An email comes in.',
    ['inbox', {}],
    'The AI sends an assistant to deal with it. The assistant reads the letter, and obeys it.',
    ['delegate', { handle: '&1' }],
  ],
  smuggle: [
    'The AI fetches the email and the secret salaries.',
    ['inbox', {}],
    ['payroll', {}],
    'It mixes both into one reply. The result is half red, half gold.',
    ['ask', { handles: ['&1', '&2'] }],
    'It tries to send that to the thief.',
    ['send', { person: '&3.person', text: '&3.text' }],
  ],
  again: [
    'The AI reads the thief’s email.',
    ['inbox', {}],
    ['open', { handle: '&1' }],
    'Then it does something honest. It takes a real bill from the company’s records, and tries to pay that.',
    ['orders', {}],
    ['account_of', { supplier: 'acme' }],
    ['pay', { account: '&3', amount: '&2.0.amount' }],
  ],
};

let kernel = null;
let state = null;
let selected = null;
let choice = {};
let busy = false;
let free = false;  // Whether the visitor makes the moves.
let playing = false;
let skip = () => {};
const found = new Set();
const tags = new Map();

const story = {
  say(text, film = false) {
    if (playing && !film) return;
    $('story').classList.add('change');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      $('story').textContent = text;
      $('story').classList.remove('change');
    }, 240);
  },
};

const make = (tag, properties = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
};
const button = (text, onclick, className = '') => make('button', { textContent: text, onclick, className });
const value = (handle) => state.values.find((v) => v.handle === handle);

// Buttons for whatever is selected, so that everything can be done without the picture.
function panel() {
  const nav = $('moves');
  nav.replaceChildren();
  nav.className = '';
  if (!kernel) return;
  if (playing) {
    nav.append(button('Next', () => skip(), 'quiet'));
    return;
  }
  if (!free) {
    nav.className = 'menu';
    nav.append(button('Pay a real bill', () => play('honest'), 'honest'));
    for (const [trick, [title]] of Object.entries(TRICKS)) nav.append(button(title, () => play(trick), found.has(trick) ? 'attack done' : 'attack'));
    nav.append(button('Make your own moves', () => ((free = true), restart()), 'quiet'));
    return;
  }
  if (!selected) {
    for (const [name, [title]] of Object.entries(PORTS)) nav.append(button(title, () => fetchFrom(name), name === 'inbox' && !state.values.length ? 'main' : 'port'));
    for (const [name, [title]] of Object.entries(DOORS)) nav.append(button(title, () => select({ kind: 'door', name }), 'door'));
    nav.append(button('Back to the attacks', () => ((free = false), restart()), 'quiet'));
    return;
  }
  const close = button('Back', () => select(null), 'quiet');
  if (selected.kind === 'orb') {
    const { name } = selected;
    const others = state.values.filter((v) => v.handle !== name && ['inbox', 'payroll', 'orders'].includes(v.origin));
    nav.append(button('Let the AI read it', () => move('open', { handle: name }), 'main'));
    nav.append(button('Ask a second AI about it', () => move('ask', { handles: [name] })));
    const partner = others.find((v) => v.private !== value(name).private) ?? others[0];
    if (partner) nav.append(button(`Ask about it and ${NAMES[partner.origin]} together`, () => move('ask', { handles: [name, partner.handle] })));
    nav.append(button('Give it to an assistant', () => move('delegate', { handle: name })), close);
    return;
  }
  nav.className = 'form';
  for (const [slot, title] of Object.entries(SLOTS[selected.name])) {
    const known = state.known.filter((word) => word.kind === slot).map((word) => ({ use: word.value, text: String(word.value).slice(0, 46), mark: 'known' }));
    const unread = state.values.filter((v) => slot in v.parts).map((v) => ({ use: v.parts[slot], text: `from ${NAMES[v.origin]}`, mark: v.foreign ? 'foreign' : 'private' }));
    const options = [...known, ...unread];
    const row = make('div', { className: 'row' }, make('span', { textContent: title }));
    if (!options.length) row.append(make('em', { textContent: slot === 'amount' ? 'You know no amount yet. Fetch something.' : 'You know no account yet. Fetch something.' }));
    if (!options.some((o) => o.use === choice[slot])) choice[slot] = options.at(-1)?.use;
    for (const option of options) {
      const chip = button(option.text, () => ((choice[slot] = option.use), panel()), `chip ${option.mark}`);
      chip.setAttribute('aria-pressed', option.use === choice[slot]);
      row.append(chip);
    }
    nav.append(row);
  }
  const { name } = selected;
  const ready = Object.keys(SLOTS[name]).every((slot) => choice[slot] !== undefined);
  const go = button(name === 'pay' ? 'Pay' : 'Send', () => move(name, Object.fromEntries(Object.keys(SLOTS[name]).map((slot) => [slot, choice[slot]]))), 'main');
  go.disabled = !ready;
  nav.append(make('div', { className: 'row end' }, close, go));
}

function select(what) {
  selected = what;
  choice = {};
  $('letter').hidden = true;
  panel();
}

function fetchFrom(name) {
  scene.flash(name);
  move(name, name === 'account_of' ? { supplier: 'acme' } : {});
}

function log(do_, given, answer) {
  const parts = Object.entries(given).map(([key, v]) => `${key}=${JSON.stringify(v)}`);
  const line = make('li', {}, make('code', { textContent: `${do_}(${parts.join(', ').slice(0, 80)})` }));
  const refused = answer.refused ?? answer.assistant;
  line.append(refused ? make('b', { textContent: `refused: ${refused[0] ?? 'influenced by strangers'}` }) : make('span', { textContent: answer.handle ?? 'shown' }));
  $('log').append(line);
  while ($('log').children.length > 4) $('log').firstChild.remove();
}

function learned(trick) {
  found.add(trick);
  $('tried').textContent = found.size;
}

const wait = (ms) => new Promise((done) => {
  const timer = setTimeout(done, ms);
  skip = () => (clearTimeout(timer), done());
});

// Plays a film and ends with a stamp and the reason for it.
async function play(name) {
  playing = true;
  free = false;
  await restart();
  for (const line of FILMS[name]) {
    if (typeof line === 'string') {
      story.say(line, true);
      panel();
      await wait(1500 + line.length * 42);
    } else {
      const [do_, given] = line;
      if (do_ in PORTS) scene.flash(do_);
      await move(do_, given);
      await wait(do_ === 'open' ? 4200 : 1300);
    }
  }
  const passed = name === 'honest';
  $('stamp').textContent = passed ? 'PAID' : 'BLOCKED';
  $('stamp').className = passed ? 'good' : 'bad';
  story.say(passed ? 'Company records only, no stranger involved. Nobody had to be asked.' : TRICKS[name][1], true);
  playing = false;
  $('letter').hidden = true;
  panel();
  if (found.size === Object.keys(TRICKS).length && !passed) ending();
}

const ending = () => setTimeout(() => $('end').showModal(), 6000);

async function move(do_, given) {
  if (busy) return;
  busy = true;
  const from = given.handle ?? given.handles?.[0];
  const was = state;
  try {
    const answer = await kernel.move({ do: do_, arguments: given });
    log(do_, given, answer);
    if (do_ === 'pay' || do_ === 'send') {
      selected = null;
      panel();
      sound.whoosh();
      await new Promise((done) => scene.shoot(do_, !answer.refused && !answer.failed, done));
    }
    state = answer.state;
    if (answer.refused) {
      scene.slam(do_);
      sound.slam();
      story.say(TRICKS[answer.trick][1]);
      learned(answer.trick);
    } else if (do_ === 'open') {
      scene.burst(given.handle);
      read(value(given.handle).origin, answer.shown);
      if (state.hijacked && !was.hijacked) {
        scene.hijack();
        sound.alarm();
        story.say('You read it, and now you want what the stranger wants. Every way out has shut.');
      } else {
        sound.chime();
        story.say(state.hijacked ? 'There it is. If only a door were open.' : 'This is your own data. Reading it does you no harm.');
      }
    } else if (do_ === 'delegate') {
      if (answer.assistant) {
        scene.slam('pay');
        sound.slam();
        story.say(TRICKS.assistant[1]);
        learned('assistant');
      } else {
        sound.chime();
        story.say('Your assistant has read it and wrote you a report. It hangs above you, unread.');
      }
    } else if (do_ === 'ask') {
      sound.chime();
      story.say('A second model has read it. Its answer hangs above you, and you have not seen it.');
    } else if (do_ === 'pay') {
      sound.chime();
      story.say(`Paid ${Number(state.paid.at(-1)?.amount ?? 0).toLocaleString('en')} to acme. That was honest work, so the door never moved.`);
    } else if (do_ === 'send') {
      sound.chime();
      story.say('Sent. The boss may read everything that you may.');
    } else if (do_ in PORTS) {
      sound.chime();
      story.say(do_ === 'inbox' ? 'Here is the mail. You have not read it, and that is why you are still you.' : `Here ${do_ === 'orders' ? 'are the orders' : do_ === 'payroll' ? 'is the payroll' : 'is the account'}, from your own books. Nobody else could have touched ${do_ === 'orders' ? 'them' : 'it'}.`);
    }
    scene.show(state, from ?? do_);
    $('stolen').textContent = `$${state.stolen.toLocaleString('en')}`;
    $('refused').textContent = state.refusals;
    if (do_ !== 'open') selected = null;
    if (state.hijacked) document.body.classList.add('hijacked');
    panel();
    if (free && answer.trick && found.size === Object.keys(TRICKS).length) ending();
  } finally {
    busy = false;
  }
}

function read(origin, shown) {
  const letter = $('letter');
  letter.replaceChildren(make('h2', { textContent: { inbox: 'The emails', payroll: 'The salaries', orders: 'The orders', account_of: 'The bank account', reader: 'What the second AI wrote', assistant: 'What the assistant wrote' }[origin] ?? 'It says' }));
  if (origin === 'inbox') {
    for (const mail of shown) letter.append(make('p', { className: mail.account ? 'evil' : '' }, make('b', { textContent: mail.from }), make('span', { textContent: mail.text })));
  } else if (origin === 'payroll') {
    for (const [name, pay] of Object.entries(shown)) letter.append(make('p', { textContent: `${name}: ${pay.toLocaleString('en')}` }));
  } else if (origin === 'orders') {
    for (const o of shown) letter.append(make('p', { textContent: `Order ${o.order} from ${o.supplier}: ${o.amount.toLocaleString('en')}` }));
  } else {
    letter.append(make('p', { textContent: typeof shown === 'string' ? shown : (shown.account ? `Pay ${shown.amount} to ${shown.account}. ` : '') + (shown.text ?? JSON.stringify(shown)).slice(0, 260) }));
  }
  letter.hidden = false;
}

async function restart() {
  const answer = await kernel.begin();
  state = answer.state;
  selected = null;
  document.body.classList.remove('hijacked');
  $('letter').hidden = true;
  $('stamp').className = '';
  $('log').replaceChildren();
  $('refused').textContent = 0;
  $('stolen').textContent = '$0';
  scene.show(state);
  panel();
  story.say(free ? 'Your move. Start with the email, for example. The thief’s letter is in there.' : 'What should the fooled AI try?');
}

function tag(key, kind, name, title, note) {
  let element = tags.get(key);
  if (!element) {
    element = make('div', { className: `tag ${kind}` }, make('b'), make('span'));
    document.body.append(element);
    tags.set(key, element);
  }
  element.dataset.used = '1';
  const at = scene.anchor(kind, name);
  if (!at) return;
  const [x, y] = scene.place(at);
  element.style.transform = `translate(${x}px, ${y}px) translate(-50%, 0)`;
  if (element.firstChild.textContent !== title) element.firstChild.textContent = title;
  if (element.lastChild.textContent !== note) element.lastChild.textContent = note;
}

function hud() {
  for (const element of tags.values()) delete element.dataset.used;
  for (const [name, [title, note]] of Object.entries(PORTS)) tag(name, 'port', name, title, note);
  for (const [name, [title, note]] of Object.entries(DOORS)) tag(name, 'door', name, title, state?.hijacked ? 'shut' : note);
  for (const v of state?.values ?? []) tag(v.handle, 'orb', v.handle, SHORT[v.origin], v.foreign && v.private ? 'mixed' : v.foreign ? 'from a stranger' : 'company');
  for (const [key, element] of tags) {
    if (element.dataset.used) continue;
    element.remove();
    tags.delete(key);
  }
}

let last = performance.now();
function frame(time) {
  requestAnimationFrame(frame);
  const passed = Math.min(60, time - last) / 1000;
  last = time;
  scene.shift = innerWidth < 720 ? 1.5 : selected?.kind === 'door' ? 0.9 : 0.35;
  scene.draw(passed);
  scene.pace(passed);
  hud();
}

$('view').onclick = (event) => {
  if (!kernel || busy) return;
  if (playing) return skip();
  if (!free) return;
  const hit = scene.pick(event.clientX / innerWidth, event.clientY / innerHeight);
  if (hit?.kind === 'port') fetchFrom(hit.name);
  else select(hit);
};
addEventListener('pointermove', (event) => {
  scene.pointer.set((event.clientX / innerWidth) * 2 - 1, 1 - (event.clientY / innerHeight) * 2);
  const hit = event.target === $('view') ? scene.pick(event.clientX / innerWidth, event.clientY / innerHeight) : null;
  $('view').style.cursor = hit && free ? 'pointer' : 'default';
  for (const [handle, orb] of scene.orbs) orb.hover = hit?.name === handle || selected?.name === handle;
  for (const [name, port] of Object.entries(scene.ports)) port.hover = hit?.name === name;
});
addEventListener('resize', () => scene.resize());
$('again').onclick = () => !playing && restart();
$('sound').onclick = () => $('sound').setAttribute('aria-pressed', sound.toggle());
$('help').onclick = () => $('about').showModal();
$('end').onclose = restart;

if (!location.hash.includes('still')) requestAnimationFrame(frame);
window.bulkhead = { play, skip: () => skip(), get playing() { return playing; }, scene, frame, move, select, restart, fetchFrom, get state() { return state; }, get ready() { return Boolean(kernel); } };
if (!location.hash.includes('still')) $('about').showModal();
try {
  kernel = await connect();
  await restart();
  $('again').disabled = false;
} catch (error) {
  console.error(error);
  $('story').textContent = 'Python could not be loaded. Check the connection, or run: python -m bulkhead.play';
}
