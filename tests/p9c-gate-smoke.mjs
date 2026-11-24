import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const logs = [];
const inputs = [];
const buttons = new Map();
const connections = new Map();
const closedZ = 204.125;
const openZ = 358.125;
let z = openZ;
let destination = openZ;
let activate;
let roundStart;

const mover = {
  IsValid: () => true,
  GetClassName: () => 'func_movelinear',
  GetEntityName: () => 'p9c_garage_mover',
  FireInput: ({ input }) => {
    assert.ok(input === 'Open' || input === 'Close');
    destination = input === 'Open' ? openZ : closedZ;
    inputs.push(input);
  },
};
const gate = {
  IsValid: () => true,
  GetClassName: () => 'prop_dynamic',
  GetParent: () => mover,
  GetAbsOrigin: () => ({ x: 0, y: 0, z }),
};
const blocker = {
  IsValid: () => true,
  GetClassName: () => 'func_brush',
  FireInput: ({ input }) => {
    assert.ok(input === 'Enable' || input === 'Disable');
    inputs.push(input);
  },
};
const trigger = { GetClassName: () => 'trigger_multiple', IsValid: () => true };
const entities = new Map([
  ['p9c_garage_gate', gate], ['p9c_garage_mover', mover],
  ['p9c_garage_blocker', blocker], ['p9c_garage_finish', trigger],
]);
const source = await readFile(new URL('./fixtures/p9c/p9c_garage_gate.js', import.meta.url), 'utf8');
const gameImport = 'import { Console, Entities, Instance } from "cs_script/point_script";';
assert.ok(source.startsWith(gameImport));
runInNewContext(source.slice(gameImport.length), {
  Console: { Log: message => logs.push(message) },
  Entities: {
    FindByName: name => entities.has(name) ? [entities.get(name)] : [],
    ConnectOutput: ({ target, output, callback }) => {
      assert.equal(target, output === 'OnStartTouch' ? trigger : mover);
      assert.ok(!connections.has(output), '同一实体的输出不应重复连接');
      connections.set(output, callback);
      return connections.size;
    },
  },
  Instance: {
    OnActivate: fn => { activate = fn; },
    OnRoundStart: fn => { roundStart = fn; },
    OnScriptInput: (name, callback) => buttons.set(name, callback),
  },
});

function arrive() {
  z = destination;
  connections.get(z === openZ ? 'OnFullyOpen' : 'OnFullyClosed')({});
}

const close = buttons.get('CloseGarageGate');
const open = buttons.get('OpenGarageGate');
const collisionCount = () => inputs.filter(input => input === 'Enable').length;
activate();
assert.deepEqual(inputs, ['Disable', 'Open']);
arrive();

for (let i = 0; i < 2; i++) {
  close();
  assert.deepEqual(inputs.slice(-2), ['Disable', 'Close']);
  assert.equal(collisionCount(), i, '收到引擎到位事件前不应恢复碰撞');
  arrive();
  assert.equal(z, closedZ);
  assert.equal(inputs.at(-1), 'Enable');
  open();
  assert.deepEqual(inputs.slice(-2), ['Disable', 'Open']);
  arrive();
  assert.equal(z, openZ);
}
assert.equal(collisionCount(), 2);
assert.equal(logs.filter(line => line.includes('finish reached')).length, 0);
for (let i = 0; i < 2; i++) connections.get('OnStartTouch')({ activator: { IsValid: () => true } });
assert.deepEqual(logs.filter(line => line.includes('finish reached')),
  ['[p9c/garage-rollup-native-v2] finish reached; cycle=2']);

close();
z = 270;
open();
assert.equal(z, 270, '改变方向时脚本不应传送门板');
connections.get('OnFullyClosed')({});
assert.equal(collisionCount(), 2, '反向之后忽略旧关门到位事件');
arrive();
assert.equal(z, openZ);

close();
arrive();
roundStart();
assert.deepEqual(inputs.slice(-2), ['Disable', 'Open']);
assert.equal(connections.size, 3);
arrive();
assert.equal(z, openZ);
console.log('P9-C 原生门开关 I/O、重复关门、方向反转、碰撞时机和回合重置通过。');
