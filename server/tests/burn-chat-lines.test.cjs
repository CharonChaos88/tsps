// Run after `yarn build`: node --test tests/burn-chat-lines.test.cjs
// Mirrors venom-poisoned-line.test.cjs for player- and monster-inflicted burns.
const assert = require("node:assert/strict");
const { before, beforeEach, test } = require("node:test");
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");

const core = PluginManager.getCoreApi();
const events = new Map();
const tasks = [];
let cycle = 100;

const emit = (name, data) => {
  for (const fn of events.get(name) ?? []) fn(data);
};

const api = {
  core,
  onCustomEvent(name, fn) {
    const handlers = events.get(name) ?? [];
    handlers.push(fn);
    events.set(name, handlers);
  },
  emitCustomEvent: emit,
  onPlayerDefeated() {},
  onPlayerLogout() {},
  onNpcDeath() {},
};

before(() => {
  core.World.getProcessCycle = () => cycle;
  core.TaskManager.submit = (task) => {
    task.setRunning(true);
    tasks.push(task);
  };
  require("../plugins/combat/Burns.plugin").register(api);
});

beforeEach(() => {
  for (const task of tasks) task.stop();
  tasks.length = 0;
  cycle = 100;
});

function makePlayer(username) {
  const lines = [];
  const p = {
    lines,
    hp: 99,
    registered: true,
    isPlayer: () => true,
    isNpc: () => false,
    getAsPlayer: () => p,
    getUsername: () => username,
    isRegistered: () => p.registered,
    getHitpoints: () => p.hp,
    sendMessage: (m) => lines.push(m),
    getCombat: () => ({
      addDamage() {},
      getHitQueue: () => ({ addPendingDamage() {} }),
    }),
  };
  return p;
}

function makeMonster(name, id = 100) {
  const n = {
    hp: 100,
    registered: true,
    isPlayer: () => false,
    isNpc: () => true,
    getAsNpc: () => n,
    getId: () => id,
    getCurrentDefinition: () => ({ getName: () => name }),
    isRegistered: () => n.registered,
    getHitpoints: () => n.hp,
    manipulateHit: (hit) => hit,
    sendMessage: (m) => {
      throw new Error(`a monster must not chat: ${m}`);
    },
    getCombat: () => ({
      addDamage() {},
      getHitQueue: () => ({ addPendingDamage() {} }),
    }),
  };
  return n;
}

test("burning a monster notifies the attacker once, names the weapon when provided, and never chats on the monster", () => {
  const attacker = makePlayer("Ignis");
  const mob = makeMonster("Rotten maggot");
  const blade = { getDefinition: () => ({ getName: () => "Solar Blade" }) };

  const first = { attacker, target: mob, damage: 10, severity: "normal", source: blade };
  emit("combat:burn", first);
  assert.equal(first.applied, true);
  assert.deepEqual(attacker.lines, ["You have burned Rotten maggot with a Solar Blade!"]);

  // Additional stacks from the same attacker do not spam duplicate lines.
  const second = { attacker, target: mob, damage: 10, severity: "normal", source: blade };
  emit("combat:burn", second);
  assert.equal(second.applied, true);
  assert.equal(attacker.lines.length, 1);

  // Clearing the burn allows a fresh burn to announce again (without a weapon source).
  emit("combat:clear-burn", { target: mob });
  const third = { attacker, target: mob, damage: 10, severity: "normal" };
  emit("combat:burn", third);
  assert.equal(third.applied, true);
  assert.deepEqual(attacker.lines, [
    "You have burned Rotten maggot with a Solar Blade!",
    "You have burned Rotten maggot!",
  ]);
});

test("burning another player notifies both the victim and attacker chatboxes like poison", () => {
  const attacker = makePlayer("Pyro");
  const victim = makePlayer("Squelchin");
  const claws = { getDefinition: () => ({ getName: () => "Burning Claws" }) };

  const withSource = { attacker, target: victim, damage: 10, severity: "normal", source: claws };
  emit("combat:burn", withSource);
  assert.equal(withSource.applied, true);
  assert.deepEqual(attacker.lines, ["You have burned Squelchin with a Burning Claws!"]);
  assert.deepEqual(victim.lines, [
    "You have been burned!",
    "You have been burned by a Burning Claws!",
  ]);

  // A follow-up stack while already burning stays silent in both chatboxes.
  emit("combat:burn", { attacker, target: victim, damage: 10, severity: "normal", source: claws });
  assert.equal(attacker.lines.length, 1);
  assert.equal(victim.lines.length, 2);

  // After clearing, a source-less burn announces the base lines cleanly.
  emit("combat:clear-burn", { target: victim });
  attacker.lines.length = 0;
  victim.lines.length = 0;
  emit("combat:burn", { attacker, target: victim, damage: 10, severity: "normal" });
  assert.deepEqual(attacker.lines, ["You have burned Squelchin!"]);
  assert.deepEqual(victim.lines, ["You have been burned!"]);
});

test("a monster burning a player notifies the player without crashing on the monster", () => {
  const boss = makeMonster("Infernal Fiend");
  const victim = makePlayer("Adventurer");

  const event = { attacker: boss, target: victim, damage: 10, severity: "normal" };
  emit("combat:burn", event);
  assert.equal(event.applied, true);
  assert.deepEqual(victim.lines, ["You have been burned!"]);
});

test("immune targets send no burn chat lines, and a second attacker gets their own notification", () => {
  const first = makePlayer("Alice");
  const second = makePlayer("Bob");
  const immuneNpc = makeMonster("TzKal-Zuk");

  const blocked = { attacker: first, target: immuneNpc, damage: 10, severity: "normal" };
  emit("combat:burn", blocked);
  assert.equal(blocked.applied, undefined);
  assert.deepEqual(first.lines, []);

  const mob = makeMonster("Goblin");
  emit("combat:burn", { attacker: first, target: mob, damage: 10, severity: "normal" });
  emit("combat:burn", { attacker: second, target: mob, damage: 10, severity: "normal" });
  assert.deepEqual(first.lines, ["You have burned Goblin!"]);
  assert.deepEqual(second.lines, ["You have burned Goblin!"]);
});
