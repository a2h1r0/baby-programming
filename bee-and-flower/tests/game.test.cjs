/* Node.js built-ins only: no install step or browser/network dependency. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const coreMatch = html.match(/<script\b[^>]*\bid=["']game-core["'][^>]*>([\s\S]*?)<\/script\s*>/i);
assert.ok(coreMatch, 'index.html must expose the independently testable game-core script');
const coreContext = vm.createContext({});
vm.runInContext(coreMatch[1], coreContext, { timeout: 1000 });
const game = coreContext.BeeGame;
assert.ok(game, 'game-core must define BeeGame');

function plain(value) { return JSON.parse(JSON.stringify(value)); }
function sameCell(left, right) { return left.x === right.x && left.y === right.y; }
function seededRandom(seed) {
  let state = seed % 2147483646 + 1;
  return () => {
    state = state * 16807 % 2147483647;
    return state / 2147483647;
  };
}
function mathWithRandom(random) { return Object.assign(Object.create(Math), { random }); }
function run(level, commands) {
  let position = game.start(level);
  for (const command of commands) {
    position = game.step(position, command, level);
    if (position.outside || position.blocked) break;
  }
  return position;
}

/* Independent state-space search checks solvability without trusting solution or step. */
function shortestSolution(level) {
  const queue = [{ ...plain(level.start), commands: [] }];
  const seen = new Set();
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    const key = [current.x, current.y, current.direction].join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    if (sameCell(current, level.goal)) return current.commands;
    if (current.commands.length >= game.maxCommands) continue;
    for (const command of level.allowTurns ? ['F', 'L', 'R'] : ['F']) {
      const next = { ...current, commands: current.commands.concat(command) };
      if (command === 'L') next.direction = (next.direction + 3) % 4;
      else if (command === 'R') next.direction = (next.direction + 1) % 4;
      else {
        next.x += [0, 1, 0, -1][next.direction];
        next.y += [-1, 0, 1, 0][next.direction];
      }
      if (next.x < 0 || next.y < 0 || next.x >= level.columns || next.y >= level.rows) continue;
      if (level.obstacles.some(rock => sameCell(rock, next))) continue;
      queue.push(next);
    }
  }
  return null;
}

test('thousands of randomized courses and distant levels remain valid and independently solvable', () => {
  assert.equal(game.maxCommands, 12);
  const numbers = Array.from({ length: 500 }, (_, index) => index + 1).concat([1000, 10001, 1000000]);
  const sources = [1, 12345, 987654321, 2147483645].map(seed => () => seededRandom(seed))
    .concat([() => () => 0, () => () => 1 - Number.EPSILON]);
  for (const { number, source } of numbers.flatMap(number => sources.map(source => ({ number, source })))) {
    const level = game.createLevel(number, source());
    assert.deepEqual(plain(game.createLevel(number, source())), plain(level), 'injected randomness must be reproducible');
    assert.equal(level.number, number);
    assert.equal(level.stage, Math.floor((number - 1) / 5) + 1);
    assert.equal(level.columns, 5);
    assert.equal(level.rows, 5);
    assert.equal(level.allowTurns, number >= 6);
    assert.equal(typeof level.showPath, 'boolean');
    assert.ok(Array.isArray(level.path));
    assert.ok(Array.isArray(level.obstacles));
    assert.ok(level.solution.length > 0 && level.solution.length <= game.maxCommands);
    assert.ok(level.solution.every(command => ['F', 'L', 'R'].includes(command)));
    if (number <= 5) {
      assert.equal(level.solution.length, [1, 2, 2, 3, 4][number - 1]);
      assert.ok(level.solution.every(command => command === 'F'));
    } else {
      assert.ok(level.solution.some(command => command !== 'F'));
    }
    assert.equal(level.obstacles.length > 0, number >= 11);
    assert.ok(sameCell(level.path[0], level.start));
    assert.ok(sameCell(level.path[level.path.length - 1], level.goal));
    assert.ok(!sameCell(level.start, level.goal));
    const pathCells = new Set();
    for (let index = 0; index < level.path.length; index += 1) {
      const cell = level.path[index];
      const key = cell.x + ',' + cell.y;
      assert.ok(cell.x >= 0 && cell.x < 5 && cell.y >= 0 && cell.y < 5);
      assert.ok(!pathCells.has(key), 'the teaching route must not cross itself');
      pathCells.add(key);
      if (index) {
        const previous = level.path[index - 1];
        assert.equal(Math.abs(previous.x - cell.x) + Math.abs(previous.y - cell.y), 1);
      }
    }
    const obstacleCells = new Set();
    for (const rock of level.obstacles) {
      const key = rock.x + ',' + rock.y;
      assert.ok(rock.x >= 0 && rock.x < 5 && rock.y >= 0 && rock.y < 5);
      assert.ok(!pathCells.has(key), 'rocks must leave the guaranteed route open');
      assert.ok(!obstacleCells.has(key));
      obstacleCells.add(key);
    }
    const position = run(level, level.solution);
    assert.equal(position.outside, false, 'level ' + number);
    assert.equal(position.blocked, false, 'level ' + number);
    assert.equal(game.outcome(position, level), 'success', 'level ' + number);
    const shortest = shortestSolution(level);
    assert.ok(shortest, 'independent search failed at level ' + number);
    assert.equal(shortest.length, level.solution.length,
      'an unintended shortcut must not skip the lesson at level ' + number);
  }
});

test('every level varies its placement, and normal generation uses fresh randomness', () => {
  for (const number of Array.from({ length: 35 }, (_, index) => index + 1).concat([1000, 1000000])) {
    const placements = new Set(), rockPlacements = new Set();
    for (let sample = 1; sample <= 48; sample += 1) {
      const level = game.createLevel(number, seededRandom(sample * 104729));
      placements.add(JSON.stringify([level.start, level.goal]));
      rockPlacements.add(JSON.stringify(level.obstacles.map(rock => rock.x + ',' + rock.y).sort()));
    }
    assert.ok(placements.size > 1, 'start and goal must vary at level ' + number);
    if (number >= 11) assert.ok(rockPlacements.size > 1, 'rocks must vary at level ' + number);
  }
  const context = vm.createContext({ Math: mathWithRandom(seededRandom(12345)) });
  vm.runInContext(coreMatch[1], context, { timeout: 1000 });
  const placements = new Set(Array.from({ length: 24 }, () => JSON.stringify(context.BeeGame.createLevel(1))));
  assert.ok(placements.size > 1, 'calling without a random source must also generate fresh courses');
});

test('five-level stages introduce forward movement, turns, then obstacles', () => {
  for (let number = 1; number <= 15; number += 1) {
    const level = game.createLevel(number);
    if (number <= 5) {
      assert.ok(level.solution.every(command => command === 'F'));
      assert.equal(level.obstacles.length, 0);
      assert.equal(level.showPath, true);
    } else {
      assert.ok(level.solution.some(command => command !== 'F'), 'turn lesson needs a turn');
      assert.ok(shortestSolution(level).some(command => command !== 'F'), 'a straight shortcut must not skip the turn lesson');
      assert.equal(level.obstacles.length > 0, number >= 11);
    }
  }
  assert.equal(game.createLevel(25).showPath, true);
  assert.equal(game.createLevel(26).showPath, false);
  assert.equal(game.createLevel(26).partialPath, true);
  assert.equal(game.createLevel(30).partialPath, true);
  assert.equal(game.createLevel(31).showPath, false);
  assert.equal(game.createLevel(31).partialPath, false);
  const level = game.createLevel(31, seededRandom(12345));
  const snapshot = plain(level);
  level.path[0].x = -10;
  level.solution.length = 0;
  level.obstacles.length = 0;
  assert.deepEqual(plain(game.createLevel(31, seededRandom(12345))), snapshot, 'courses must not share mutable arrays');
});

test('forward moves in each orientation; turns rotate in place and wrap', () => {
  const level = { ...plain(game.createLevel(6)), obstacles: [] };
  const destinations = [{ x: 2, y: 1 }, { x: 3, y: 2 }, { x: 2, y: 3 }, { x: 1, y: 2 }];
  destinations.forEach((destination, direction) => {
    const input = { x: 2, y: 2, direction, outside: false, blocked: false };
    assert.deepEqual(plain(game.step(input, 'F', level)), { ...destination, direction, outside: false, blocked: false });
    assert.deepEqual(plain(game.step(input, 'L', level)), { ...input, direction: (direction + 3) % 4 });
    assert.deepEqual(plain(game.step(input, 'R', level)), { ...input, direction: (direction + 1) % 4 });
    assert.deepEqual(input, { x: 2, y: 2, direction, outside: false, blocked: false });
  });
  assert.deepEqual(plain(run(level, ['L', 'L', 'L', 'L'])), plain(game.start(level)));
  assert.deepEqual(plain(run(level, ['R', 'R', 'R', 'R'])), plain(game.start(level)));
});

test('start and step return independent positions without changing course definitions', () => {
  const level = game.createLevel(11), snapshot = plain(level);
  const first = game.start(level), second = game.start(level);
  assert.notEqual(first, second);
  assert.equal(first.outside, false);
  assert.equal(first.blocked, false);
  first.x = -1;
  assert.notEqual(first.x, second.x);
  assert.notEqual(game.step(second, 'L', level), second);
  assert.deepEqual(plain(second), plain(game.start(level)));
  assert.deepEqual(plain(level), snapshot);
});

test('all edges fail; rocks block forward movement while nearby rotation stays possible', () => {
  const level = { ...plain(game.createLevel(11)), obstacles: [{ x: 2, y: 2 }] };
  const edges = [{ x: 2, y: 0, direction: 0 }, { x: 4, y: 2, direction: 1 },
    { x: 2, y: 4, direction: 2 }, { x: 0, y: 2, direction: 3 }];
  edges.forEach(edge => {
    const output = game.step({ ...edge, outside: false, blocked: false }, 'F', level);
    assert.equal(output.outside, true);
    assert.equal(game.outcome(output, level), 'outside');
  });
  for (const input of [{ x: 2, y: 3, direction: 0 }, { x: 1, y: 2, direction: 1 },
    { x: 2, y: 1, direction: 2 }, { x: 3, y: 2, direction: 3 }]) {
    const position = { ...input, outside: false, blocked: false };
    const output = game.step(position, 'F', level);
    assert.equal(output.blocked, true);
    assert.equal(output.outside, false);
    assert.equal(game.outcome(output, level), 'blocked');
    assert.equal(game.step(position, 'L', level).blocked, false);
    assert.equal(game.step(position, 'R', level).blocked, false);
    assert.deepEqual(position, { ...input, outside: false, blocked: false });
  }
});

test('success uses the final square; command order and overshooting change the result', () => {
  const level = { ...plain(game.createLevel(1)), start: { x: 0, y: 2, direction: 1 }, goal: { x: 1, y: 2 }, obstacles: [] };
  assert.equal(game.outcome(run(level, ['F']), level), 'success');
  assert.equal(game.outcome(run(level, ['F', 'F']), level), 'retry');
  const turning = { ...level, goal: { x: 1, y: 3 } };
  assert.equal(game.outcome(run(turning, ['F', 'R', 'F']), turning), 'success');
  assert.equal(game.outcome(run(turning, ['R', 'F', 'F']), turning), 'retry');
});

test('the game needs only its HTML file; sharing metadata and the favicon are optional for offline play', () => {
  const runtimeHtml = html.replace(/<meta\b[^>]*>/gi, '')
    .replace(/<link\b[^>]*\brel\s*=\s*["'](?:canonical|icon)["'][^>]*>/gi, '');
  const allowedSvgNamespaceRemoved = runtimeHtml.replace(/https?:\/\/www\.w3\.org\/2000\/svg/g, 'SVG_NAMESPACE');
  assert.doesNotMatch(allowedSvgNamespaceRemoved, /https?:\/\//i, 'external URLs require an offline dependency review');
  assert.doesNotMatch(html, /\b(?:src|srcset)\s*=/i, 'all visuals and scripts must be inline');
  assert.doesNotMatch(html, /<link\b[^>]*rel\s*=\s*["']?stylesheet/i);
  assert.doesNotMatch(html, /@import\b/i);
  for (const reference of runtimeHtml.matchAll(/\bhref\s*=\s*["']([^"']*)["']/gi)) {
    assert.match(reference[1], /^#/, 'links may reference only content in this HTML file');
  }
  for (const reference of html.matchAll(/\burl\s*\(\s*([^)]+)\)/gi)) {
    assert.match(reference[1].replace(/["'\s]/g, ''), /^#/, 'CSS/SVG URLs must reference inline definitions');
  }
  assert.doesNotMatch(html, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(/);
  assert.doesNotMatch(html, /\b(?:localStorage|sessionStorage|indexedDB)\b|document\s*\.\s*cookie/);
  assert.doesNotMatch(html, /<script\b[^>]*type\s*=\s*["']module["']/i);
});

test('inline scripts retain conservative ES5 syntax for older classroom browsers', () => {
  const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi), match => match[1]).join('\n');
  assert.doesNotMatch(scripts, /\b(?:const|let|class)\s+[A-Za-z_$]/);
  assert.doesNotMatch(scripts, /=>|\x60|\?\.|\?\?|\.\.\./);
  assert.doesNotMatch(scripts, /\b(?:import|export)\s|\basync\s+function|\bawait\s+/);
  assert.doesNotMatch(scripts, /\bfor\s*\([^)]*\bof\b/);
  assert.doesNotMatch(scripts, /\b(?:Map|Set|Promise)\s*\(/);
  assert.doesNotMatch(scripts, /\.\s*(?:includes|find|findIndex|startsWith|endsWith|assign)\s*\(/);
});

/* Minimal DOM and controlled timers exercise the shipped UI, without duplicating its state. */
function makeApp({ startGame = true, random = seededRandom(12345) } = {}) {
  const elements = new Map();
  let focused = null;
  class Element {
    constructor(tagName, id) {
      this.tagName = tagName.toUpperCase();
      this.id = id || '';
      this.children = [];
      this.parentNode = null;
      this.attributes = {};
      this.listeners = {};
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.className = '';
      this.textContent = '';
      this.offsetWidth = 64;
      this._html = '';
    }
    set innerHTML(value) {
      this._html = value;
      this.children.forEach(child => { child.parentNode = null; });
      this.children = [];
    }
    get innerHTML() { return this._html; }
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
    addEventListener(type, callback) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(callback);
    }
    click(target = this) {
      if (this.disabled) return;
      for (const callback of this.listeners.click || []) callback({ target });
    }
    focus() { focused = this; }
  }
  for (const tag of html.matchAll(/<([a-z][\w:-]*)\b([^<>]*)>/gi)) {
    const id = tag[2].match(/\bid\s*=\s*["']([^"']+)["']/i);
    if (!id) continue;
    const element = new Element(tag[1], id[1]);
    for (const attribute of tag[2].matchAll(/([^\s"'=<>`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      element.setAttribute(attribute[1], attribute[2] ?? attribute[3] ?? attribute[4] ?? '');
    }
    element.className = element.getAttribute('class') || '';
    element.textContent = html.slice(tag.index + tag[0].length).match(/^[^<]*/)[0].trim();
    element.hidden = /(?:^|\s)hidden(?:\s|=|$)/i.test(tag[2]);
    element.disabled = /(?:^|\s)disabled(?:\s|=|$)/i.test(tag[2]);
    elements.set(id[1], element);
  }
  const document = {
    body: new Element('body'),
    getElementById(id) {
      assert.ok(elements.has(id), 'the UI referenced an absent element: ' + id);
      return elements.get(id);
    },
    createElement(tagName) { return new Element(tagName); }
  };
  let timerId = 0;
  let timers = [];
  const window = {
    setTimeout(callback, delay) {
      timerId += 1;
      timers.push({ id: timerId, callback, delay });
      return timerId;
    },
    clearTimeout(id) { timers = timers.filter(timer => timer.id !== id); }
  };
  const context = vm.createContext({ document, window, Math: mathWithRandom(random) });
  let generatedLevel, generationCount = 0;
  for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    vm.runInContext(script[1], context, { timeout: 1000 });
    if (script[0].includes('id="game-core"')) {
      const createLevel = context.BeeGame.createLevel;
      context.BeeGame.createLevel = (...args) => {
        generatedLevel = createLevel(...args);
        generationCount += 1;
        return generatedLevel;
      };
    }
  }
  const app = {
    course() { return plain(generatedLevel); },
    generationCount() { return generationCount; },
    element(id) { return document.getElementById(id); },
    click(id, target) { document.getElementById(id).click(target); },
    commandButtons() { return document.getElementById('program').children.flatMap(item => item.children); },
    add(commands) {
      const ids = { F: 'forward', L: 'left', R: 'right' };
      for (const command of commands) this.click(ids[command]);
    },
    tick() {
      assert.ok(timers.length, 'expected a pending animation timer');
      const timer = timers.shift();
      timer.callback();
      return timer.delay;
    },
    finish() {
      let count = 0;
      while (timers.length) {
        assert.ok(count < 100, 'animation should finish, not loop indefinitely');
        this.tick(); count += 1;
      }
    },
    pendingTimers() { return timers.length; },
    focused() { return focused; }
  };
  if (startGame) app.click('start-easy');
  return app;
}

function levelNumber(app) { return Number(app.element('level-text').textContent.match(/\d+/)[0]); }
/* The board draws the 5x5 course centered in a 7x7 grid with a one-cell margin. */
function boardPct(value) { return ((value + 1) * 100 / 7) + '%'; }
function assertSuccessDialog(app) {
  assert.equal(app.element('intro').hidden, true);
  assert.equal(app.element('result').hidden, false);
  assert.equal(app.element('result').className, 'result');
  assert.equal(app.element('result-title').textContent, 'できたね！');
  assert.equal(app.element('next').hidden, false);
  assert.equal(app.element('retry').hidden, true);
  assert.equal(app.focused(), app.element('next'));
}
function assertFailureDialog(app, reason) {
  assert.equal(app.element('intro').hidden, true);
  assert.equal(app.element('result').hidden, false);
  assert.match(app.element('result').className, /\bretry\b/);
  assert.equal(app.element('result-title').textContent, 'おっと！');
  assert.equal(app.element('result').getAttribute('role'), 'dialog');
  assert.equal(app.element('result').getAttribute('aria-modal'), 'true');
  assert.equal(app.element('next').hidden, true);
  assert.equal(app.element('retry').hidden, false);
  assert.equal(app.element('retry').textContent, 'もういっかい ↻');
  assert.equal(app.element('retry').getAttribute('aria-label'), 'おなじレベルでもういっかい');
  assert.equal(app.focused(), app.element('retry'));
  assert.match(app.element('board').className, /retry/);
  for (const id of ['forward', 'left', 'right', 'go', 'restart']) {
    assert.equal(app.element(id).disabled, true, id + ' must stay locked until retry');
  }
  assert.ok(app.commandButtons().every(button => button.disabled));
  assert.equal(app.pendingTimers(), 0);
}
function winLevel(app, number) {
  assert.equal(app.course().number, number);
  app.add(shortestSolution(app.course()));
  app.click('go'); app.finish();
  assertSuccessDialog(app);
  assert.equal(app.pendingTimers(), 0);
}

test('UI explains the game to parents on every visit and requires starting before play', () => {
  const app = makeApp({ startGame: false });
  assert.equal(app.element('intro').hidden, false);
  assert.equal(app.element('intro').getAttribute('role'), 'dialog');
  assert.equal(app.element('intro').getAttribute('aria-modal'), 'true');
  assert.equal(app.element('game').getAttribute('aria-hidden'), 'true');
  assert.equal(app.focused(), app.element('intro-title'));
  assert.equal(app.element('start-easy').disabled, false);
  assert.equal(app.element('start-easy').textContent, 'かんたん');
  assert.equal(app.element('start-hard').disabled, false);
  assert.equal(app.element('start-hard').textContent, 'むずかしい');
  for (const id of ['forward', 'left', 'right', 'go', 'restart']) {
    assert.equal(app.element(id).disabled, true);
    app.click(id);
  }
  assert.equal(app.commandButtons().length, 0);
  assert.equal(app.pendingTimers(), 0);
  app.click('start-easy');
  assert.equal(app.element('intro').hidden, true);
  assert.equal(app.element('game').getAttribute('aria-hidden'), 'false');
  assert.equal(app.element('game').getAttribute('data-difficulty'), 'easy');
  assert.equal(app.focused(), app.element('forward'));
  assert.equal(app.element('forward').disabled, false);
  assert.equal(app.element('go').disabled, true);
  app.add(['F']);
  app.click('start-easy');
  assert.equal(app.commandButtons().length, 1, 'starting again must not reset play');
  app.click('go'); app.finish(); app.click('next');
  assert.equal(app.element('intro').hidden, true, 'advancing must not show the introduction again');
  assert.equal(makeApp({ startGame: false }).element('intro').hidden, false, 'a fresh visit must show the introduction');
});

test('the hard button starts the game on the hard branch', () => {
  const app = makeApp({ startGame: false });
  app.click('start-hard');
  assert.equal(app.element('intro').hidden, true);
  assert.equal(app.element('game').getAttribute('aria-hidden'), 'false');
  assert.equal(app.element('game').getAttribute('data-difficulty'), 'hard');
  assert.equal(app.focused(), app.element('forward'));
});

test('UI starts at level 1, hides turns, edits commands, and enforces 12-command capacity', () => {
  const app = makeApp();
  const course = app.course();
  assert.equal(app.element('game').hidden, false);
  assert.equal(levelNumber(app), 1);
  assert.doesNotMatch(html, /\bid\s*=\s*["']back["']/i, 'the game must not show a back button');
  assert.equal(app.element('left').hidden, true);
  assert.equal(app.element('right').hidden, true);
  assert.equal(app.element('go').disabled, true);
  assert.equal(app.element('result').hidden, true);
  assert.equal(app.element('next').hidden, false);
  assert.equal(app.element('retry').hidden, true);
  assert.doesNotMatch(html, /\bid\s*=\s*["']same["']/i, 'success dialog must only offer the next level');
  app.click('left'); app.click('right');
  assert.equal(app.commandButtons().length, 0);
  app.add(Array(13).fill('F'));
  assert.equal(app.element('command-count').textContent, '12 / 12');
  assert.equal(app.commandButtons().length, 12);
  assert.equal(app.element('forward').disabled, true);
  app.click('program', { parentNode: app.commandButtons()[11] });
  assert.equal(app.commandButtons().length, 11);
  assert.equal(app.element('forward').disabled, false);
  const button = app.commandButtons()[4];
  app.click('program', { parentNode: button });
  assert.equal(app.commandButtons().length, 10);
  app.click('restart');
  assert.equal(app.commandButtons().length, 0);
  assert.equal(app.element('go').disabled, true);
  assert.equal(levelNumber(app), 1);
  assert.deepEqual(app.course(), course, 'editing and restart must preserve the course');
  assert.equal(app.generationCount(), 1, 'editing and restart must not generate a new course');
});

test('fresh visits draw different maps while each visit keeps its course', () => {
  const courses = new Set();
  for (let seed = 1; seed <= 24; seed += 1) {
    const app = makeApp({ random: seededRandom(seed * 104729) });
    const course = app.course();
    courses.add(JSON.stringify([course.start, course.goal]));
    app.add(['F']); app.click('restart');
    assert.deepEqual(app.course(), course);
    assert.equal(app.generationCount(), 1);
  }
  assert.ok(courses.size > 1, 'fresh visits must not be tied to the level number');
});

test('UI progresses beyond every five-level boundary to level 31 without wrapping', () => {
  const app = makeApp();
  for (let number = 1; number <= 31; number += 1) {
    assert.equal(levelNumber(app), number);
    assert.equal(app.element('left').hidden, number <= 5);
    assert.equal(app.element('right').hidden, number <= 5);
    const level = app.course();
    app.add(shortestSolution(level));
    app.click('go');
    for (const id of ['forward', 'left', 'right', 'go', 'restart']) assert.equal(app.element(id).disabled, true);
    const count = app.commandButtons().length;
    app.click('forward'); app.click('restart');
    assert.equal(app.commandButtons().length, count);
    app.finish();
    const goal = level.goal;
    assert.equal(app.element('bee').style.left, boardPct(goal.x));
    assert.equal(app.element('bee').style.top, boardPct(goal.y));
    assertSuccessDialog(app);
    assert.match(app.element('bee').className, /happy/);
    assert.equal(app.focused(), app.element('next'));
    assert.ok(app.commandButtons().every(button => /finished/.test(button.className)));
    assert.doesNotMatch(app.element('next').textContent, /はじめから/);
    app.click('next');
    assert.equal(app.element('result').hidden, true);
    assert.equal(app.commandButtons().length, 0);
  }
  assert.equal(levelNumber(app), 32);
  assert.equal(app.generationCount(), 32, 'generate once on each new level');
});

test('UI highlights each command and turns in place; restart preserves the current level', () => {
  const app = makeApp();
  for (let number = 1; number < 6; number += 1) { winLevel(app, number); app.click('next'); }
  const level = app.course();
  app.add(level.solution); app.click('go');
  assert.equal(app.element('countdown').hidden, false);
  assert.equal(app.element('countdown').textContent, '3');
  assert.equal(app.tick(), 1000);
  assert.equal(app.element('countdown').textContent, '2');
  assert.equal(app.tick(), 1000);
  assert.equal(app.element('countdown').textContent, '1');
  for (let index = 0; index < level.solution.length; index += 1) {
    const before = { left: app.element('bee').style.left, top: app.element('bee').style.top };
    app.tick();
    assert.match(app.commandButtons()[index].className, /active/);
    assert.equal(app.commandButtons()[index].getAttribute('aria-current'), 'step');
    if (level.solution[index] !== 'F') {
      assert.equal(app.element('bee').style.left, before.left);
      assert.equal(app.element('bee').style.top, before.top);
      assert.match(app.element('bee-direction').style.transform, /^rotate\(-?\d+deg\)$/);
    }
  }
  app.finish(); app.click('next');
  assert.equal(levelNumber(app), 7);
  assert.equal(app.commandButtons().length, 0);
  app.add(['F']); app.click('restart');
  assert.equal(levelNumber(app), 7);
  assert.equal(app.commandButtons().length, 0);
  assert.equal(app.element('left').hidden, false);
});

test('UI opens a failure dialog at edges and clears the program for a fresh retry on the same board', () => {
  const app = makeApp();
  const course = app.course(), start = course.start;
  const board = app.element('cells').innerHTML;
  app.add(Array(6).fill('F')); app.click('go'); app.finish();
  assertFailureDialog(app, /^もういっかい ためしてみよう$/);
  assert.equal(app.commandButtons().length, 6);
  const commands = app.commandButtons().map(button => button.getAttribute('aria-label'));
  const x = parseFloat(app.element('bee').style.left), y = parseFloat(app.element('bee').style.top);
  assert.ok(x >= 0 && x <= 600 / 7 && y >= 0 && y <= 600 / 7, 'bee must stay inside the drawn board');
  const gridX = Math.round(x / (100 / 7)) - 1, gridY = Math.round(y / (100 / 7)) - 1;
  assert.ok(gridX === -1 || gridX === 5 || gridY === -1 || gridY === 5,
    'an overshoot must show the bee exactly one cell into the margin');
  for (const id of ['forward', 'go', 'restart', 'next']) app.click(id);
  app.click('program', { parentNode: app.commandButtons()[0] });
  assert.equal(levelNumber(app), 1);
  assert.deepEqual(app.commandButtons().map(button => button.getAttribute('aria-label')), commands);
  assert.equal(app.element('result').hidden, false);
  assert.equal(app.pendingTimers(), 0);

  app.click('retry');
  assert.equal(app.element('result').hidden, true);
  assert.equal(levelNumber(app), 1);
  assert.equal(app.element('cells').innerHTML, board);
  assert.deepEqual(app.course(), course, 'retry must preserve start, goal, path and rocks');
  assert.equal(app.generationCount(), 1, 'retry must reuse the drawn course');
  assert.equal(app.commandButtons().length, 0);
  assert.equal(app.element('command-count').textContent, '0 / 12');
  assert.equal(app.element('bee').style.left, boardPct(start.x));
  assert.equal(app.element('bee').style.top, boardPct(start.y));
  assert.doesNotMatch(app.element('board').className, /retry/);
  assert.equal(app.focused(), app.element('forward'));
  for (const id of ['forward', 'restart']) assert.equal(app.element(id).disabled, false);
  for (const id of ['go']) assert.equal(app.element(id).disabled, true);
  app.click('go');
  assert.equal(app.pendingTimers(), 0, 'an empty retry cannot start a run');
  winLevel(app, 1);
  app.click('next');
  assert.equal(levelNumber(app), 2);
  assert.equal(app.element('result').hidden, true);
  assert.equal(app.element('result').className, 'result');
  assert.equal(app.element('result-title').textContent, 'できたね！');
  assert.equal(app.element('next').hidden, false);
  assert.equal(app.element('retry').hidden, true);
  assert.equal(app.commandButtons().length, 0);
  assert.equal(app.element('forward').disabled, false);
});

for (const scenario of [
  { name: 'stopping before the flower', level: 2, commands: ['F'] },
  { name: 'moving beyond the flower', level: 1, commands: ['F', 'F'] }
]) {
  test('UI offers a fresh retry after ' + scenario.name + ' and can solve after re-entering commands', () => {
    const app = makeApp();
    for (let number = 1; number < scenario.level; number += 1) { winLevel(app, number); app.click('next'); }
    app.add(scenario.commands); app.click('go'); app.finish();
    assertFailureDialog(app, /あと すこし/);
    assert.equal(app.commandButtons().length, scenario.commands.length);
    app.click('retry');
    assert.equal(levelNumber(app), scenario.level);
    assert.equal(app.element('result').hidden, true);
    assert.equal(app.commandButtons().length, 0);
    winLevel(app, scenario.level);
    app.click('next');
    assert.equal(levelNumber(app), scenario.level + 1);
    assert.equal(app.element('result').hidden, true);
    assert.equal(app.commandButtons().length, 0);
    assert.equal(app.element('retry').hidden, true);
    assert.equal(app.element('next').hidden, false);
  });
}

test('UI stops beside a rock and can solve with a new program after retry', () => {
  const app = makeApp();
  for (let number = 1; number < 11; number += 1) { winLevel(app, number); app.click('next'); }
  const level = app.course();
  const board = app.element('cells').innerHTML;
  let collision = null;
  for (const rock of level.obstacles) {
    for (let direction = 0; direction < 4 && !collision; direction += 1) {
      const neighbor = { x: rock.x - [0, 1, 0, -1][direction], y: rock.y - [-1, 0, 1, 0][direction] };
      if (neighbor.x < 0 || neighbor.x > 4 || neighbor.y < 0 || neighbor.y > 4) continue;
      if (level.obstacles.some(other => sameCell(other, neighbor))) continue;
      const commands = shortestSolution({ ...plain(level), goal: neighbor });
      if (!commands) continue;
      const position = run(level, commands);
      const turns = (direction - position.direction + 4) % 4;
      commands.push(...(turns === 3 ? ['L'] : Array(turns).fill('R')), 'F');
      if (commands.length <= game.maxCommands) collision = { commands, neighbor };
    }
    if (collision) break;
  }
  assert.ok(collision, 'the first rock lesson must allow the collision behavior to be exercised');
  app.add(collision.commands); app.click('go'); app.finish();
  assertFailureDialog(app, /いわ/);
  assert.equal(app.commandButtons().length, collision.commands.length);
  assert.equal(app.element('bee').style.left, boardPct(collision.neighbor.x));
  assert.equal(app.element('bee').style.top, boardPct(collision.neighbor.y));
  assert.equal(app.pendingTimers(), 0);
  app.click('retry');
  assert.equal(levelNumber(app), 11);
  assert.equal(app.commandButtons().length, 0);
  assert.equal(app.element('result').hidden, true);
  assert.equal(app.element('cells').innerHTML, board);
  assert.deepEqual(app.course(), level, 'retry after hitting a rock must preserve the whole course');
  assert.equal(app.generationCount(), 11);
  assert.equal(app.element('bee').style.left, boardPct(level.start.x));
  assert.equal(app.element('bee').style.top, boardPct(level.start.y));
  winLevel(app, 11);
});

test('UI frames the 5x5 course with a paler one-cell margin on every side', () => {
  const app = makeApp();
  const cells = app.element('cells').innerHTML;
  assert.equal((cells.match(/class="cell margin"/g) || []).length, 24,
    'the margin adds one cell around the course: 7x7 minus 5x5');
  assert.equal((cells.match(/<div class="cell/g) || []).length, 49,
    'the drawn grid is 7x7 while the course stays 5x5');
});

test('hint button plots a translucent ghost where the queued program takes the bee', () => {
  const app = makeApp();
  const course = app.course(), start = course.start;
  assert.equal(app.element('hint').disabled, false);
  assert.equal(app.element('hint').getAttribute('aria-pressed'), 'false');
  assert.ok(app.element('hint-icon').innerHTML.length > 0);
  assert.equal(app.element('hint-icon').innerHTML, app.element('bee-direction').innerHTML,
    'the hint button carries the bee icon');
  assert.equal(app.element('ghost').hidden, true);
  app.add(['F']);
  assert.equal(app.element('ghost').hidden, true, 'ghost stays hidden until the hint is on');
  app.click('hint');
  assert.equal(app.element('hint').getAttribute('aria-pressed'), 'true');
  assert.equal(app.element('ghost').hidden, false);
  const dx = [0, 1, 0, -1][start.direction], dy = [-1, 0, 1, 0][start.direction];
  assert.equal(app.element('ghost').style.left, boardPct(start.x + dx));
  assert.equal(app.element('ghost').style.top, boardPct(start.y + dy));
  assert.equal(app.element('ghost-direction').style.transform, 'rotate(' + (start.direction * 90) + 'deg)');
  app.click('restart');
  assert.equal(app.element('ghost').hidden, true, 'an empty program has nothing to project');
  /* Overshoot: the ghost steps into the margin exactly like a real run. */
  const steps = dx === 1 ? 5 - start.x : dx === -1 ? start.x + 1 : dy === 1 ? 5 - start.y : start.y + 1;
  app.add(Array(steps).fill('F'));
  assert.equal(app.element('ghost').hidden, false);
  assert.equal(app.element('ghost').style.left, boardPct(start.x + dx * steps));
  assert.equal(app.element('ghost').style.top, boardPct(start.y + dy * steps));
  app.click('hint');
  assert.equal(app.element('hint').getAttribute('aria-pressed'), 'false');
  assert.equal(app.element('ghost').hidden, true);
});

test('ghost turns with the queued program once turns are unlocked', () => {
  const app = makeApp();
  for (let number = 1; number < 6; number += 1) { winLevel(app, number); app.click('next'); }
  const start = app.course().start;
  app.click('hint');
  app.add(['L']);
  assert.equal(app.element('ghost').hidden, false);
  assert.equal(app.element('ghost').style.left, boardPct(start.x));
  assert.equal(app.element('ghost').style.top, boardPct(start.y));
  assert.equal(app.element('ghost-direction').style.transform, 'rotate(' + (start.direction * 90 - 90) + 'deg)');
  app.add(['R', 'R']);
  assert.equal(app.element('ghost-direction').style.transform, 'rotate(' + (start.direction * 90 + 90) + 'deg)');
});

test('hint button is offered through level 15 and gone from level 16', () => {
  const app = makeApp();
  for (let number = 1; number < 15; number += 1) { winLevel(app, number); app.click('next'); }
  assert.equal(levelNumber(app), 15);
  assert.equal(app.element('hint').hidden, false);
  app.click('hint');
  assert.equal(app.element('hint').getAttribute('aria-pressed'), 'true');
  winLevel(app, 15); app.click('next');
  assert.equal(levelNumber(app), 16);
  assert.equal(app.element('hint').hidden, true);
  assert.equal(app.element('hint').getAttribute('aria-pressed'), 'false', 'the hint turns off with the button');
  assert.equal(app.element('ghost').hidden, true);
});

test('there is no undo button, and the restart button is labelled やりなおす', () => {
  assert.doesNotMatch(html, /id="undo"/);
  assert.doesNotMatch(html, /intro-undo/);
  const restart = html.match(/<button id="restart"[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(restart && restart[1].includes('やりなおす'), 'restart shows its text label next to the icon');
});

test('GO counts down 3, 2, 1 on the board before the bee moves', () => {
  const app = makeApp();
  const course = app.course();
  app.add(course.solution);
  const startLeft = app.element('bee').style.left, startTop = app.element('bee').style.top;
  app.click('go');
  assert.equal(app.element('countdown').hidden, false);
  assert.equal(app.element('countdown').textContent, '3');
  assert.equal(app.element('bee').style.left, startLeft, 'the bee waits during the countdown');
  assert.equal(app.element('bee').style.top, startTop);
  assert.equal(app.tick(), 1000);
  assert.equal(app.element('countdown').textContent, '2');
  assert.equal(app.tick(), 1000);
  assert.equal(app.element('countdown').textContent, '1');
  assert.equal(app.element('bee').style.left, startLeft);
  assert.equal(app.tick(), 1000);
  assert.equal(app.element('countdown').hidden, true);
  app.finish();
  assert.equal(app.element('result').hidden, false);
  assert.equal(app.element('result-title').textContent, 'できたね！');
});

test('countdown overlay covers the board without the inset shorthand', () => {
  const rule = html.match(/\.countdown \{[^}]*\}/);
  assert.ok(rule, 'the countdown rule exists');
  assert.doesNotMatch(rule[0], /inset\s*:/,
    'inset is ignored by older browsers, which leaves the overlay below the board where the frame clips it');
  assert.match(rule[0], /top: 0; right: 0; bottom: 0; left: 0;/,
    'the overlay is stretched over the board with longhand offsets');
});

test('flex containers carry the -ms- fallback for Internet Explorer 10', () => {
  assert.match(html, /X-UA-Compatible/);
  assert.equal((html.match(/display: -ms-flexbox/g) || []).length,
    (html.match(/display: flex/g) || []).length,
    'every flex container also declares the IE10 -ms-flexbox form');
  assert.equal((html.match(/-ms-flex: /g) || []).length,
    (html.match(/(?<!-ms-)flex: /g) || []).length,
    'every flex item sizing also declares the IE10 -ms-flex form');
  const countdown = html.match(/\.countdown \{[^}]*\}/);
  assert.match(countdown[0], /-ms-flex-align: center/);
  assert.match(countdown[0], /-ms-flex-pack: center/);
});

test('there is no status message area', () => {
  assert.doesNotMatch(html, /id="status"/);
  assert.doesNotMatch(html, /やじるしを おしてね/);
});
