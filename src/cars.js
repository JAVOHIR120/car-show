// Every car is data: model, rig hints, paint, drivetrain and the id of its sound set
// (built from real recordings by tools/audio/build.mjs).
// Angles: theta is measured from the car's nose (+Z) toward its left side (+X); phi from straight up.

/**
 * Camera shots shared by all cars. Targets are fractions of the car's size (x: width, y: height,
 * z: length). A shot with `wheel: true` aims at the wheel that turns instead (left side, front
 * axle when it is driven); its theta is given for a front wheel and mirrored for a rear one.
 */
export const SHOTS = {
  hero: { theta: 0.66, phi: 1.405, radius: 0.86, target: [0, 0.46, 0] },
  side: { theta: Math.PI / 2, phi: 1.46, radius: 0.9, target: [0, 0.45, 0] },
  front: { theta: 0.0, phi: 1.455, radius: 0.8, target: [0, 0.45, 0] },
  rear: { theta: Math.PI - 0.6, phi: 1.37, radius: 0.88, target: [0, 0.46, 0] },
  top: { theta: 0.42, phi: 0.74, radius: 0.96, target: [0, 0.3, 0] },
  wheel: { theta: 1.08, phi: 1.47, radius: 0.34, wheel: true, target: [0.4, 0.3, 0.28] },
  exhaust: { theta: Math.PI - 0.28, phi: 1.47, radius: 0.56, target: [0, 0.36, -0.36] },
};

export const SHOT_ORDER = ['hero', 'side', 'front', 'rear', 'top', 'wheel', 'exhaust'];

export const CARS = [
  {
    id: 'bmw-m4',
    make: 'BMW',
    name: 'M4 Coupé',
    year: '2014 · F82',
    layout: 'Qator-6 · qo‘sh turbo · orqa yuritma',
    blurb:
      'M bo‘limining 3.0 litrli S55 dvigateli: ikki turbina, 7600 ayl/daq gacha aylanadi. Eshitayotganingiz shu modelning tashqaridan yozib olingan haqiqiy ovozi: salt yurishdan 6500 ayl/daq gacha har bir pog‘ona asl yozuv.',
    specs: [
      ['Dvigatel', '3.0 l · S55 · qator-6 biturbo'],
      ['Quvvat', '431 o.k. · 550 N·m'],
      ['0–100 km/soat', '4.1 s'],
      ['Maks. tezlik', '250 km/soat'],
    ],
    credit: 'Model: “BMW M4 f82” by Black Snow (Sketchfab), CC BY 4.0.',
    model: { url: '/models/bmw-m4.glb', yaw: 0, length: 4.671 },
    // The driver's seat on the street: the eye, the steering wheel and the needles of the model's
    // own cluster (measured on the model: car metres, +X the car's left, +Z ahead). Needle angles:
    // degrees per unit, clockwise as the driver sees it is negative; `at` is the value the model
    // shows at rest (speedo 165 km/h and tacho 4000 rpm point straight up).
    cockpit: {
      eye: [0.36, 1.1, -0.18],
      steer: { nodes: ['ARm4_steer_carbon', 'ARm4_steer_stick_msport'], axis: [0, 1, 0], ratio: 12.5 },
      needles: [
        { node: 'ARm4_needle_speedo', value: 'speed', at: 165, perUnit: -0.709 },
        { node: 'ARm4_needle_tacho', value: 'rpm', at: 4000, perUnit: -0.0235 },
        { node: 'ARm4_needle_fuel', value: 'fixed', angle: -32 },
      ],
    },
    drive: 'rwd',
    suspension: { roll: 3.6, dive: 1.6, squat: 1.1 }, // degrees a g: a stiff sports coupe
    glass: [
      { match: /^ARm4_glass$/, tint: '#141a1e', opacity: 0.36 },
      { match: /^ARm4_glass_tinted$/, tint: '#07090b', opacity: 0.74 },
      { match: /^ARm4_glass_head_tinted$/, tint: '#2b0d0d', opacity: 0.5 },
      { match: /^ARm4_Light_D$/, tint: '#30363b', opacity: 0.16 },
    ],
    paint: {
      match: /^ARm4_main$/,
      options: [
        { name: 'Yas Marina Blue', hex: '#1d8bd8' },
        { name: 'Austin Yellow', hex: '#cdb533' },
        { name: 'Sakhir Orange', hex: '#d9541f' },
        { name: 'Alpine White', hex: '#eef0ee' },
        { name: 'Black Sapphire', hex: '#14161a' },
      ],
    },
    lights: [
      { match: /^ARm4_runninglight$/, on: 16, off: 0 },
      { match: /^ARm4_lowbeam$/, color: '#dfe8ff', on: 2.4, off: 0 },
      { match: /^ARm4_taillight_alt/, on: 6, off: 0 },
      { match: /^ARm4_rgb$/, on: 1.4, off: 0 },
    ],
    materialTweaks: [
      // Metallic base under a sharp clear coat (the export had a flat, mirror-smooth base).
      { match: /^ARm4_main$/, set: { metalness: 0.62, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.03 } },
      // Trim that was exported as half-metal mirrors.
      { match: /^ARm4_common_black(\.\d+)?$/, set: { metalness: 0, roughness: 0.38 } },
      { match: /^ARm4_forged_carbon$/, set: { metalness: 0.2, roughness: 0.3 } },
      { match: /^ARm4_common_(chrome|metal)$/, set: { metalness: 1, roughness: 0.12 } },
      { match: /^(ARm4_lowbeam|ARm4_highbeam|mirror)$/, set: { metalness: 1, roughness: 0.06 } },
      { match: /^amdb11_caliper/, set: { metalness: 0, roughness: 0.35 } },
      { match: /^amdb11_misc(\.\d+)?$/, set: { metalness: 1, roughness: 0.3 } },
    ],
    wheels: [{ match: /^ARm4_vt_wheel(\d{3})?$/ }],
    spinWith: [/^amdb11_brakedisc_FR\d*_amdb11_brake\d*_0$/],
    drivetrain: {
      idleRpm: 720,
      redline: 7600,
      launchRpm: 2800,
      gears: [4.806, 2.593, 1.701, 1.277, 1.0, 0.844, 0.671],
      finalDrive: 3.462,
      wheelRadius: 0.34,
      accel: 10.6,
      engineBrake: 1.6,
      drag: 0.00042,
      revUp: 3.6,
      revDown: 2.4,
      revUpMax: 6500,
      revDownMax: 2200,
      shiftTime: 0.14,
      stopTime: 0.9,
      startProfile: [
        [0, 0],
        [1.2, 720],
      ],
    },
    audio: 'bmw-m4',
  },
  {
    id: 'aventador',
    make: 'Lamborghini',
    name: 'Aventador SVJ',
    year: '2018',
    layout: 'V12 · atmosfera · to‘liq yuritma',
    blurb:
      'Turbinasiz 6.5 litrli V12: 8500 ayl/daq gacha chinqiradi. Ovoz haqiqiy Aventador ning egzoz trubasi yonida, tezlanish paytida yozib olingan.',
    specs: [
      ['Dvigatel', '6.5 l · V12 · atmosfera'],
      ['Quvvat', '770 o.k. · 720 N·m'],
      ['0–100 km/soat', '2.8 s'],
      ['Maks. tezlik', '350+ km/soat'],
    ],
    credit: 'Model: “Lamborghini Aventador with Interior” by BlackCube (Sketchfab), CC BY 4.0.',
    model: { url: '/models/aventador.glb', yaw: 0, length: 4.943 },
    // the steering wheel is part of the cabin mesh; the digital cluster is redrawn on its display
    cockpit: { eye: [0.37, 0.98, -0.25], display: { material: 'Display', kind: 'lambo' } },
    drive: 'awd',
    suspension: { roll: 2.6, dive: 1.2, squat: 0.9 }, // a supercar on racing springs
    glass: [
      { match: /^Window_Glass$/, tint: '#0b0e11', opacity: 0.5 },
      { match: /^(Glass_Lights|Front_Light_Lens)$/, tint: '#30363b', opacity: 0.16 },
    ],
    paint: {
      match: /^Body$/,
      options: [
        { name: 'Blu Sideris', hex: '#12296b' },
        { name: 'Arancio Atlas', hex: '#e2591c' },
        { name: 'Verde Mantis', hex: '#3fb21f' },
        { name: 'Giallo Orion', hex: '#e3b90d' },
        { name: 'Bianco Icarus', hex: '#eceeef' },
        { name: 'Nero Aldebaran', hex: '#101114' },
      ],
    },
    materialTweaks: [
      { match: /^Body$/, set: { metalness: 0.7, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.03 } },
      { match: /^Mirror$/, set: { roughness: 0.06 } },
      // Carbon-ceramic discs are dark grey; the export left them almost white.
      { match: /^Brake_disk$/, set: { color: '#6e7074', roughness: 0.55 } },
    ],
    lights: [
      { match: /^Front_Light$/, on: 9, off: 0 },
      { match: /^Red_Lights$/, on: 7, off: 0 },
      { match: /^Orange_Lights$/, on: 0, off: 0 },
      { match: /^Display$/, on: 1.4, off: 0 },
    ],
    wheels: [],
    mergedWheels: [/^(Wheels|Tires|Brake_disk_new)$/],
    drivetrain: {
      idleRpm: 1020,
      redline: 8500,
      launchRpm: 3600,
      gears: [3.909, 2.438, 1.81, 1.458, 1.185, 0.967, 0.844],
      finalDrive: 3.54,
      wheelRadius: 0.355,
      accel: 14.2,
      engineBrake: 1.9,
      drag: 0.00034,
      revUp: 5.4,
      revDown: 3.2,
      revUpMax: 10000,
      revDownMax: 4200,
      shiftTime: 0.09,
      stopTime: 0.8,
      startProfile: [
        [0, 0],
        [1.7, 1020],
      ],
    },
    audio: 'aventador',
  },
  {
    id: 'concept-gt',
    suspension: { roll: 3.0, dive: 1.4, squat: 1.0 }, // a low grand tourer
    make: 'Khronos',
    name: 'Concept GT',
    year: '2024',
    layout: 'Konsept kupe · V8 ovozi',
    blurb:
      'Khronos Group ochiq 3D standartlari uchun yaratilgan konsept kupe. Eshiklari, kapoti va salonigacha ishlangan. Ovozi haqiqiy: 6.2 litrli kompressorli V8 (Chevrolet Camaro ZL1) ning egzozi yonida yozib olingan.',
    specs: [
      ['Ovoz manbai', 'Camaro ZL1 · 6.2 l V8'],
      ['Uzatmalar', '6 pog‘onali'],
      ['Model', 'CC BY 4.0 · Khronos'],
    ],
    credit: 'Model: “Car Concept” © Khronos Group / Eric Chadwick (Darmstadt Graphics Group), CC BY 4.0.',
    model: { url: '/models/concept-gt.glb', yaw: 0 },
    // a central seat; the display sits on the dash above the wheel
    cockpit: {
      eye: [0, 0.95, 0.12],
      steer: { nodes: ['InteriorSteeringCylinder'], axis: [0, 1, 0], ratio: 9 },
      screen: { centre: [0, 0.822, 0.95], size: [0.26, 0.074] },
    },
    glass: [{ match: /^Glass$/, tint: '#11161a', opacity: 0.4 }],
    paint: {
      match: /^Paint 1 /,
      flake: 0.12,
      options: [
        { name: 'Carmine', hex: '#b3121d' },
        { name: 'Graphite', hex: '#3a3d42' },
        { name: 'Pearl', hex: '#e9e6df' },
        { name: 'Cobalt', hex: '#123c8f' },
        { name: 'Racing Green', hex: '#0f3d2a' },
      ],
    },
    lights: [
      { match: /^Headlight$/, on: 9, off: 0 },
      { match: /^Brakelight$/, on: 3.4, off: 0 },
      { match: /^Dashboard$/, on: 2.2, off: 0 },
      { match: /^Signallight$/, on: 0, off: 0 },
    ],
    wheels: [
      { node: 'WheelFrontL', static: /BrakePad/, driven: false },
      { node: 'WheelFrontR', static: /BrakePad/, driven: false },
      { node: 'WheelRearL', static: /BrakePad/, driven: true },
      { node: 'WheelRearR', static: /BrakePad/, driven: true },
    ],
    // The rev range is the recorded engine's: 6200 rpm limit, a heavy flywheel.
    drivetrain: {
      idleRpm: 690,
      redline: 6200,
      launchRpm: 2500,
      gears: [3.15, 1.95, 1.44, 1.15, 0.94, 0.76],
      finalDrive: 3.54,
      wheelRadius: 0.34,
      accel: 8.4,
      engineBrake: 1.7,
      drag: 0.00036,
      revUp: 3.9,
      revDown: 1.9,
      revUpMax: 5500,
      revDownMax: 1700,
      shiftTime: 0.2,
      stopTime: 0.9,
      startProfile: [
        [0, 0],
        [1.2, 690],
      ],
    },
    audio: 'camaro-zl1',
  },
  {
    id: 'nexia2',
    make: 'Daewoo',
    name: 'Nexia 2',
    year: '2008–2016 · N150',
    layout: 'Qator-4 · 1.5 l · old yuritma',
    blurb:
      'O‘zbekiston yo‘llarining eng ko‘p uchraydigan mashinasi: Asakada (GM Uzbekistan) yig‘ilgan sedan. 1.5 litrli 8 klapanli dvigatel, 5 pog‘onali mexanik quti, old yuritma. Ovozi haqiqiy yozuvdan: xuddi shunday sodda 8 klapanli to‘rt silindrli dvigatel (Skoda Octavia 1.6), egzoz yonida yozib olingan.',
    specs: [
      ['Dvigatel', '1.5 l · A15SMS · qator-4 · 8V'],
      ['Quvvat', '80 o.k. · 123 N·m'],
      ['0–100 km/soat', '12.5 s'],
      ['Maks. tezlik', '175 km/soat'],
    ],
    credit: 'Model: “Daewoo Nexia 2” by Q.SARDOR (Sketchfab), CC BY 4.0.',
    model: { url: '/models/nexia2.glb', yaw: 0, length: 4.482 },
    // the driver's eye (car metres, +X the car's left, +Z ahead); the wheel is part of the cabin mesh
    cockpit: { eye: [0.36, 1.16, -0.3] },
    drive: 'fwd',
    suspension: { roll: 5.5, dive: 2.6, squat: 1.6 }, // a soft family saloon
    glass: [{ match: /^Black_Opaque__Glass$/, tint: '#0d1114', opacity: 0.42 }],
    paint: {
      match: /^Car_Paint_PL$/,
      options: [
        { name: 'Summit White', hex: '#f0f0ec' },
        { name: 'Switchblade Silver', hex: '#b6b9bc' },
        { name: 'Mokriy asfalt', hex: '#4a4e53' },
        { name: 'Qora', hex: '#121315' },
        { name: 'Bordo', hex: '#5a1420' },
        { name: 'Moviy', hex: '#1d3a6b' },
      ],
    },
    materialTweaks: [
      // solid factory paint under a clear coat, not a metallic flake
      { match: /^Car_Paint_PL$/, set: { metalness: 0.1, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.05 } },
      { match: /^chrome$/, set: { metalness: 1, roughness: 0.1 } },
      { match: /^AR3DMat_Procedural_Realistic_Mirror$/, set: { metalness: 1, roughness: 0.04 } },
      // the plastic wheel covers over the steel wheels: silver-grey, not body white
      { match: /^material$/, set: { color: '#a9adb1', metalness: 0.55, roughness: 0.38 } },
    ],
    lights: [
      { match: /^redglass$/, on: 2.6, off: 0 },
      { match: /^orangeglass$/, on: 0, off: 0 },
    ],
    // the model names its axles the wrong way round: which pair steers and drives (front-wheel
    // drive) follows where the wheels stand, not their names
    wheels: [
      { node: 'wheel_front_left', static: /mattemetal|_black_/ },
      { node: 'wheel_front_right', static: /mattemetal|_black_/ },
      { node: 'wheel_rear_left', static: /mattemetal|_black_/ },
      { node: 'wheel_rear_right', static: /mattemetal|_black_/ },
    ],
    // A15SMS: 80 hp at 5600 rpm, 123 N·m at 3200; F15 five-speed gearbox, 185/60 R14 tyres.
    drivetrain: {
      idleRpm: 870,
      redline: 6000,
      launchRpm: 1900,
      gears: [3.545, 1.952, 1.276, 0.971, 0.763],
      finalDrive: 4.18,
      wheelRadius: 0.289,
      accel: 4.3,
      engineBrake: 1.1,
      drag: 0.00025,
      revUp: 3.2,
      revDown: 2.2,
      revUpMax: 4600,
      revDownMax: 2300,
      shiftTime: 0.34,
      stopTime: 0.7,
      startProfile: [
        [0, 0],
        [1.1, 870],
      ],
    },
    audio: 'nexia2',
  },
];

export const carById = (id) => CARS.find((c) => c.id === id) ?? CARS[0];
