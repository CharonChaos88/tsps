// Run after `yarn build`: node --test tests/venom-poisoned-line.test.cjs
// Live names venom when it starts from nothing: "You have been poisoned by venom!" (275 recorded, e.g.
// rsprox_transcripts/237/01087.txt line 30368); a poison turned to venom says nothing more.
const assert = require('node:assert/strict');
const { test, before } = require('node:test');
const { Server } = require('../dist/Server');
Server.installProductionPathResolver();
const { Player } = require('../dist/game/entity/impl/player/Player');
const { CombatFactory } = require('../dist/game/content/combat/CombatFactory');
const { TaskManager } = require('../dist/game/task/TaskManager');
const { CombatPoisonEffect } = require('../dist/game/task/impl/CombatPoisonEffect');
before(async () => require('../dist/game/cache/CachePipeline').CachePipeline.initialize(process.cwd()));

function player(t) {
  const p = new Player(null); const lines = [];
  p.setRegistered(true);
  t.mock.method(p, 'getSession', () => ({ sendClientPacket: () => true }));
  t.mock.method(p, 'sendMessage', m => lines.push(m));
  t.after(() => { p.setRegistered(false); CombatPoisonEffect.suspend(p); TaskManager.cancelTasks(p); });
  return { p, lines };
}

test('venom from nothing says "You have been poisoned by venom!" once', t => {
  const { p, lines } = player(t);
  CombatFactory.poisonEntity(p, 6, 2);
  assert.equal(p.isVenomed(), true);
  CombatFactory.poisonEntity(p, 6, 2);
  assert.deepEqual(lines, ['You have been poisoned by venom!']);
});

test('poison keeps its line, and turning it to venom adds none', t => {
  const { p, lines } = player(t);
  CombatFactory.poisonEntity(p, 30);
  CombatFactory.poisonEntity(p, 6, 2);
  assert.equal(p.isVenomed(), true);
  assert.deepEqual(lines, ['You have been poisoned!']);
});

// Our custom content poisons monsters too (a Royal Sickle swing), and a monster never
// chats, so the player who landed it hears the result in their own chatbox.
function monster(t) {
  let severity = 0, venomed = false;
  const definition = { getName: () => 'Rotten maggot', isPoisonImmune: () => false, isVenomImmune: () => false };
  const entity = {
    isPlayer: () => false, isNpc: () => true, getAsNpc: () => entity, getCurrentDefinition: () => definition,
    isVenomed: () => venomed, isPoisoned: () => severity > 0, getPoisonDamage: () => severity,
    setPoisonDamage: n => severity = n, setVenomed: b => venomed = b,
    sendMessage: (m) => { throw new Error(`a monster must not chat ${m}`); },
  };
  t.mock.method(TaskManager, 'submit', () => undefined);
  return entity;
}

test('a poison weapon tells its player which monster it poisoned, and venom says so', t => {
  const { p, lines } = player(t);
  const npc = monster(t);
  const sickle = { getDefinition: () => ({ getName: () => 'Royal Sickle' }) };
  CombatFactory.poisonEntity(npc, 30, 1, sickle, p);
  assert.deepEqual(lines, ['You have poisoned Rotten maggot with a Royal Sickle!']);
  CombatFactory.poisonEntity(npc, 6, 2, undefined, p);
  assert.deepEqual(lines, [
    'You have poisoned Rotten maggot with a Royal Sickle!',
    'You have poisoned Rotten maggot with venom!',
  ]);
  // A poison no stronger than the current one takes nothing, so it says nothing.
  CombatFactory.poisonEntity(npc, 30, 1, sickle, p);
  assert.equal(lines.length, 2);
});

test('poisoning another player names them in the attacker chatbox too', t => {
  const { p, lines } = player(t);
  const victim = player(t);
  victim.p.setUsername('Squelchin');
  const sickle = { getDefinition: () => ({ getName: () => 'Royal Sickle' }) };
  CombatFactory.poisonEntity(victim.p, 30, 1, sickle, p);
  assert.deepEqual(lines, ['You have poisoned Squelchin with a Royal Sickle!']);
  assert.deepEqual(victim.lines, ['You have been poisoned!', 'You have been poisoned by a Royal Sickle!']);
  CombatFactory.poisonEntity(victim.p, 6, 2, undefined, p);
  assert.equal(lines[lines.length - 1], 'You have poisoned Squelchin with venom!');
  assert.equal(victim.lines.length, 2);
});
