const point = (alias, className, targetName, origin, extra) => ({
  alias, operation: { type: 'create_entity', className, targetName, coordinateSpace: 'local', origin, ...extra },
});
const button = (alias, y) => point(alias, 'func_button', 'p9c_' + alias, [449, y, 240],
  { size: [8, 20, 16], movedir: [0, 0, 0], speed: 30, lip: 5, wait: 0.7 });
const label = (alias, origin, message, size = 10) => point(alias, 'point_worldtext', 'p9c_' + alias, origin,
  { angles: [0, 180, 0], message, fontSize: size });
const connect = (sourceName, parameter) => ({
  operation: { type: 'add_connection', sourceEntityId: '@' + sourceName, targetEntityId: '@script', parameter },
});
const frame = (alias, origin, size) => ({
  alias, operation: { type: 'create_world_box', coordinateSpace: 'local', origin, size,
    material: 'materials/dev/reflectivity_30.vmat' },
});

export function createGateSteps({ moverName, gateOpen, gateModel, scriptEntityName, asset }) {
  return [
    point('mover', 'func_movelinear', moverName, gateOpen,
      { size: [8, 8, 8], movedir: [-90, 0, 0], speed: 110, moveDistance: 154, startPosition: 1, nonSolid: true }),
    point('blocker', 'func_brush', 'p9c_garage_blocker', [0, 0, 204],
      { size: [8, 192, 152], startDisabled: true, material: 'materials/tools/toolsblockbullets_cs.vmat' }),
    point('gate', 'prop_dynamic', 'p9c_garage_gate', gateOpen, { model: gateModel }),
    { operation: { type: 'update_entity', className: 'prop_dynamic', coordinateSpace: 'local',
      entityId: '@gate', parentMoverId: '@mover', solid: 0 } },
    frame('frame_left', [0, -112, 204], [16, 33, 152]),
    frame('frame_right', [0, 112, 204], [16, 33, 152]),
    frame('frame_header', [0, 0, 300], [16, 257, 40]),
    point('finish', 'trigger_multiple', 'p9c_garage_finish', [-80, 0, 126], { size: [32, 192, 112] }),
    button('close_gate', 188),
    button('open_gate', 214),
    label('close_label', [443, 188, 254], 'CLOSE  [E]'),
    label('open_label', [443, 214, 254], 'OPEN  [E]'),
    label('finish_label', [-100, -102, 185], 'P9-C FINISH', 16),
    { alias: 'script', operation: { type: 'create_point_entity', className: 'point_script',
      coordinateSpace: 'local', targetName: scriptEntityName, origin: [435, 172, 256] } },
    { operation: { type: 'set_script_asset', entityId: '@script', oldAsset: '', newAsset: asset } },
    connect('close_gate', 'CloseGarageGate'),
    connect('open_gate', 'OpenGarageGate'),
  ];
}
