export const local = (alias, type, fields) => ({ alias, operation: { type, coordinateSpace: 'local', ...fields } });
const wall = 'materials/dev/reflectivity_30.vmat';
export const accent = 'materials/dev/dev_measuregeneric01.vmat';
export const water = 'materials/de_aztec/hr_aztec/hr_aztec_water_shallow.vmat';
const gutter = 'models/generic/gutter_kit_01/gutter_kit_gutters_01.vsmart';
export const railing = 'models/generic/trimkit_01/trimkit_01_railing_generic.vsmart';
const box = (alias, origin, size, material = wall) => local(alias, 'create_world_box', { origin, size, material });
const shopFloorZ = 0;
const shopCeilingZ = shopFloorZ + 168;
const shopCeilingThickness = 6;
const windowSillZ = shopFloorZ + 56;
const windowHeight = 88;
const windowHeadZ = windowSillZ + windowHeight;
export const trim = (alias, x, width) => local(alias, 'fit_window_trim', { bottomCenter: [x, 56, windowSillZ], outward: [0, -1, 0],
  width, height: windowHeight, frameWidth: 6, frameDepth: 4, sillProjection: 14, sillDrop: 2, sillThickness: 3, material: accent });
const shopFront = (alias, x, width, bottomZ, topZ) =>
  box(alias, [x, 64, (bottomZ + topZ) / 2], [width, 16, topZ - bottomZ]);
export const shape = step => step.detail.streetscape;
export const stockLadder = local('ladder', 'place_climbable_ladder', { bottom: [2402, 164, 0], topZ: 256, outward: [1, 0, 0],
  width: 24, standOff: 7, visualAsset: 'train_ladder_a' });
export const stockRails = local('handrail', 'place_railing_run', { points: [[2592, 466, 0], [2720, 466, 96],
  [2968, 466, 96], [2968, 574, 96], [2720, 574, 96]], assetKit: 'cbble_metal_railing' });
export const platformStairs = local('stairs', 'create_stairs', { origin: [2592, 520, 0], yaw: 0,
  stepCount: 8, treadDepth: 16, width: 112, totalRise: 96, material: wall, sideMaterial: wall });
export function createPoolSteps(includeJet) {
  const waterStep = local('water', 'create_water_surface', { min: [1536, -400, 8], max: [1760, -216, 26], material: water });
  const poolSteps = [
    box('foundation', [2192, 0, -16], [1840, 1536, 32]),
    box('pool_bottom', [1648, -308, 4], [248, 208, 8], accent),
    box('pool_near', [1648, -406, 20], [248, 12, 40]),
    box('pool_far', [1648, -210, 20], [248, 12, 40]),
    box('pool_west', [1530, -308, 20], [12, 184, 40]),
    box('pool_east', [1766, -308, 20], [12, 184, 40]),
    box('nozzle', [1648, -308, 19], [12, 12, 22], accent),
    waterStep,
  ];
  if (includeJet) poolSteps.push(local('jet', 'place_fountain_jet', {
    origin: [1648, -308, 30], angles: [0, 0, 0], effect: 'particles/maps/de_inferno/inferno_fountain_top_spout.vpcf',
  }));
  return poolSteps;
}

export const shopSteps = [
  box('roof', [2084, 280, 250], [636, 456, 12]),
  box('interior_ceiling', [2084, 284, shopCeilingZ + shopCeilingThickness / 2], [600, 424, shopCeilingThickness],
    'materials/dev/reflectivity_30.vmat'),
  local('interior_light', 'create_entity', { className: 'light_omni2', targetName: 'streetscape_shop_interior_light',
    origin: [2084, 272, shopCeilingZ - 24], lumens: 1800, range: 512, color: [255, 244, 228] }),
  box('back', [2084, 504, 122], [616, 16, 244]),
  box('west', [1776, 284, 122], [16, 424, 244]),
  box('side_front', [2392, 139, 122], [16, 166, 244]),
  box('side_back', [2392, 459, 122], [16, 74, 244]),
  box('gate_lintel', [2392, 320, 198], [16, 196, 92]),
  box('gate_housing', [2392, 320, 286], [30, 208, 84]),
  shopFront('base_left', 1998, 444, shopFloorZ, windowSillZ),
  shopFront('front_header', 2084, 616, windowHeadZ, 244),
  shopFront('front_west', 1808, 64, windowSillZ, windowHeadZ),
  shopFront('front_middle', 1970, 60, windowSillZ, windowHeadZ),
  shopFront('front_east', 2184, 72, windowSillZ, windowHeadZ),
  shopFront('front_end', 2356, 72, shopFloorZ, windowHeadZ),
  trim('small_window', 1890, 100),
  trim('large_window', 2074, 148),
  local('shop_sign', 'create_entity', { className: 'point_worldtext', targetName: 'streetscape_shop',
    origin: [2270, 55, 197], angles: [0, 270, 0], message: 'STREET SHOP', fontSize: 12 }),
  local('gutter', 'place_linear_smartprop', { asset: gutter, start: [1776, 34, 253], end: [2352, 34, 247] }),
  local('pipe', 'place_drainpipe_run', { outlet: [2352, 34, 247], foot: [2352, 40, 0], offsetBaseZ: 208 }),
  stockLadder,
  platformStairs,
  box('landing', [2848, 520, 88], [256, 112, 16]),
  box('button_support', [2848, 520, 111], [8, 72, 30]),
  stockRails,
];
