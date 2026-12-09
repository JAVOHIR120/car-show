// Lamborghini Aventador (6.5 l V12), Pole Position Production recording at the exhaust,
// from the Sonniss #GameAudioGDC 2020 bundle (royalty-free licence).
// V12, four stroke: firing frequency = rpm / 10, twelve firings per engine cycle.
// The loops are cut out of one long real acceleration ramp (about 300 rpm per second) and
// pitch-flattened, so every loop is the engine under load at that speed.
const ramp = (centre, hz) => ({ src: 'ex', from: centre - 0.3, to: centre + 0.3, hz, seconds: 0.42, fade: 0.07, tol: 0.06 });

export default {
  id: 'aventador',
  credit: 'Engine and horn: Lamborghini Aventador (2014), recorded by Pole Position Production · Sonniss #GameAudioGDC bundle',
  rpmPerHz: 10,
  cyclePeriods: 12,
  combSub: 4, // spectral lines every 1.5 orders
  loopRms: -26,
  sources: {
    ex: 'aventador/aventador_onb_start_drive_ramps_stop_off_exhaust.wav',
    horn: 'aventador/aventador_horn.wav',
    gear: 'shared/gear_shifter_foley.wav',
  },
  loops: [
    { src: 'ex', from: 506.0, to: 519.0, hz: 101, seconds: 4.0, fade: 0.4, tol: 0.06 }, // warm idle
    { src: 'ex', from: 7.2, to: 9.6, hz: 125, seconds: 1.6, fade: 0.15 },
    { src: 'ex', from: 14.8, to: 17.4, hz: 146, seconds: 1.6, fade: 0.15 },
    { src: 'ex', from: 206.6, to: 208.4, hz: 180, seconds: 1.1, fade: 0.12 },
    ramp(209.4, 210),
    ramp(210.86, 250),
    ramp(212.6, 300),
    ramp(214.27, 350),
    ramp(215.88, 400),
    ramp(217.5, 450),
    ramp(219.0, 500),
    ramp(220.64, 550),
    ramp(222.0, 600),
    ramp(223.2, 650),
    ramp(224.33, 700),
    { src: 'ex', from: 225.0, to: 225.6, hz: 738, seconds: 0.36, fade: 0.06, tol: 0.06 },
  ],
  // The same ramp, coming back down on a closed throttle (225.6 s to 240 s, about 330 rpm per
  // second): the real overrun at every speed, 6 to 9 dB quieter than the pull.
  loopsOff: [
    ramp(238.3, 350),
    ramp(236.38, 400),
    ramp(234.62, 450),
    ramp(232.85, 500),
    ramp(231.27, 550),
    ramp(229.87, 600),
    ramp(228.45, 650),
    ramp(227.15, 700),
  ],
  // Cracks on the overrun and at blips (241.4 s, 488 s, 141 s...): sharp and few, five in
  // three quarters of a second at most.
  pops: { raw: [{ src: 'ex', regions: [[5, 520]], minSnr: 10 }], src: 'ex', regions: [[5, 262], [262, 520]], count: 12, minExcess: 15, rate: 26, burst: 16, peak: 14, from: 0.36, quick: 0.22, shift: 1, limiter: 0.7, gain: 2.4 },
  // Starter, the V12 catching, then the cold fast idle; the loops take over from there.
  start: {
    src: 'ex',
    from: 0.35,
    to: 4.75,
    runAt: 1.7,
    matchTail: 1.2,
    fadeOut: 0.3,
    profile: [
      [0, 0],
      [0.1, 230],
      [0.82, 270],
      [1.02, 1420],
      [1.5, 1150],
      [2.4, 1080],
      [4.4, 1160],
    ],
  },
  stop: { src: 'ex', from: 520.2, to: 523.2, offAt: 1.36, fadeOut: 0.4 },
  horn: {
    src: 'horn',
    from: 17.85,
    to: 19.95,
    sustain: [0.3, 1.6],
    release: 1.84,
    credit: 'Horn: Lamborghini Aventador, Pole Position Production',
  },
  shifts: [
    { src: 'gear', from: 0.86, to: 1.46 },
    { src: 'gear', from: 6.04, to: 6.72 },
    { src: 'gear', from: 3.42, to: 3.84 },
  ],
};
