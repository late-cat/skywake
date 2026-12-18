// The campaign: three long levels in three different places, each a chain of stages ridden in one go.
//   1 Palm Bay      tropical lagoon, beach crowd, harbour traffic (morning)
//   2 Glacier Lake  alpine lake, pine forests, a rival rider and a seaplane (afternoon)
//   3 Sunset Point  rocky coast and cliffs at golden hour, swell, sharks, the Big One
// World frame: the start is near the origin heading +Z; +X is the board's left. Coordinates are absolute.
// Look and sea per level. Sky: Poly Haven puresky HDRI; sunAz turns its sun (world azimuth, atan2(z, x)).
export const SESSIONS = {
  bay: {
    /* the Glass Morning look (round 3's first level): soft morning sky, glassy sea, low sun from the east */
    title: 'Palm Bay', sea: 'glass', skies: ['kloppenheim_06_puresky', 'syferfontein_1d_clear_puresky'], sunAz: Math.PI / 2 - 0.35, region: 'Tropics', time: 'Morning',
    exposure: 0.95, sunIntensity: 2.6, look: { sunPower: 7, haze: 0.00022, rough: 0.035, detail: 0.35, foam: 0.6, foamJ: 0.2, absorb: [0.36, 0.06, 0.048], scatter: [0.05, 0.44, 0.4], deep: [0.012, 0.05, 0.066], windDir: 0.7 },
  },
  glacier: {
    title: 'Glacier Lake', sea: 'lake', skies: ['pizzo_pernice_puresky'], sunAz: Math.PI / 2 + 0.55, region: 'Mountains', time: 'Afternoon',
    exposure: 0.92, sunIntensity: 3.0, look: { sunPower: 7, haze: 0.0002, rough: 0.03, detail: 0.35, foam: 0.5, foamJ: 0.2, absorb: [0.5, 0.15, 0.11], scatter: [0.03, 0.24, 0.21], deep: [0.006, 0.034, 0.04], windDir: 0.9 },
  },
  sunset: {
    title: 'Sunset Point', sea: 'swell', skies: ['belfast_sunset_puresky'], sunAz: Math.PI / 2 - 0.15, region: 'Rocky coast', time: 'Golden hour',
    exposure: 0.82, sunIntensity: 2.6, look: { sunPower: 7, haze: 0.0003, rough: 0.075, detail: 1.1, foam: 1.1, foamJ: 0.36, absorb: [0.58, 0.12, 0.08], scatter: [0.05, 0.32, 0.3], deep: [0.008, 0.035, 0.055], windDir: 0.35 },
  },
};
export const SESSION_ORDER = ['bay', 'glacier', 'sunset'];
/* each stage rides one of round 3's seas: its waves (SEAS in waves.js) and its surface (roughness, fine detail, foam);
   the water colour stays the level's. The waves change smoothly between stages. */
export const SEA_LOOK = {
  glass: { rough: 0.035, detail: 0.35, foam: 0.6, foamJ: 0.2, windDir: 0.7 },
  lake: { rough: 0.03, detail: 0.3, foam: 0.45, foamJ: 0.2, windDir: 0.9 },
  lagoon: { rough: 0.05, detail: 0.6, foam: 0.8, foamJ: 0.28, windDir: 0.5 },
  reef: { rough: 0.06, detail: 0.8, foam: 0.9, foamJ: 0.3, windDir: 0.6 },
  chop: { rough: 0.09, detail: 1.6, foam: 1.3, foamJ: 0.45, windDir: 0.2 },
  swell: { rough: 0.07, detail: 1.0, foam: 1, foamJ: 0.32, windDir: 0.5 },
  sharks: { rough: 0.065, detail: 0.9, foam: 1.0, foamJ: 0.32, windDir: 0.6 },
  point: { rough: 0.07, detail: 1.0, foam: 1.1, foamJ: 0.35, windDir: 0.4 },
  big: { rough: 0.07, detail: 1.0, foam: 1.1, foamJ: 0.35, windDir: 0.4 },
};
export const SEA_NAME = { glass: 'glassy', lake: 'mirror calm', lagoon: 'small ripples', reef: 'light swell', chop: 'wind chop', swell: 'open swell', sharks: 'reef swell', point: 'point break', big: 'the Big One' };
/* difficulty 1..5 for the level select */
export const STARS = { bay: 2, glacier: 3, sunset: 5 };
export const hdriUrl = id => `/assets/hdri/${id}_2k.hdr`;

/* a slalom of n gates from z0, dz apart, swinging amp either side of cx */
const slalom = (n, z0, dz, amp, cx = 0, w = 4) => Array.from({ length: n }, (_, i) => ({ x: cx + (i % 2 ? -amp : amp) * (0.8 + 0.2 * Math.sin(i * 1.7)), z: z0 + i * dz, w }));
/* coins on a straight-segment line through points, every `step` metres */
function line(pts, step = 22, kind = 'coin') {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[i + 1], d = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(d / step));
    for (let k = i ? 1 : 0; k <= n; k++) out.push({ kind, x: x0 + (x1 - x0) * k / n, z: z0 + (z1 - z0) * k / n });
  }
  return out;
}

/* Stage kinds:
     gates   fly the arches in order (coins and pickups on the way are a bonus)
     stunts  land `count` stunts (jumps with spins or grabs) before the time runs out, then the finish arch
     race    beat the rival to the arch
     reach   reach the marker (often with a short battery)
     channel ride the growing set to the channel markers before it closes out
   Each stage starts where the last one ended; on a failed stage the rider restarts at that stage's start. */
export const PLAY = {
  bay: {
    goal: 'Four stages around the bay: arches, sandbar coins, the harbour, a stunt show for the beach',
    teaches: 'Take-off, carving, coins, traffic, stunts', board: 'cruiser', reward: 1500,
    floor: -3.0,
    land: [[240, 430, 235, 26, 'tropic', 2], [-330, 980, 95, 24, 'tropic', 5],
      [-10, 690, 34, -0.42, 'sandbar', 45, 2.6], [8, 820, 34, -0.42, 'sandbar', 46, 2.6], [-14, 945, 30, -0.42, 'sandbar', 47, 2.6],
      [-900, 2200, 420, 140, 'tropic', 3], [1500, 2800, 650, 260, 'rocky', 6], [-2600, 3800, 950, 520, 'alpine', 7], [2900, 5400, 1500, 760, 'alpine', 8]],
    /* the beach hut stands on a level pad up the sand, clear of the water */
    pads: [[187, 300, 7, 1.2, 7, 0.55]],
    props: { beach: { island: 0, z0: 250, z1: 600, crowd: 16 }, pier: { island: 0, x: 189.1, z: 300.25, yaw: Math.PI / 2 }, palms: [0, 1, 5], balloons: 3, jet: true },
    life: { turtles: 5, dolphins: true, mantas: 1, area: { x0: -120, x1: 40, z0: 100, z1: 1050 } },
    traffic: {
      moored: [['sailboat', -125, 700, 0.4], ['boat_fast', -40, 760, 1.9], ['sailboat', -120, 900, -0.3], ['boat_fast', -125, 560, 2.6], ['boat_fast', -40, 500, -1.2]],
      boats: [{ model: 'runabout', path: [[-260, 735], [120, 735]], speed: 9, loop: 'pingpong' }, { model: 'boat_fast', path: [[-300, 1150], [-150, 400], [-420, 300]], speed: 7, loop: 'cycle' },
        { model: 'runabout', path: [[-520, 200], [-480, 1300]], speed: 11, loop: 'pingpong' }, { model: 'wakeboat', path: [[-380, 450], [-330, 1250]], speed: 10, loop: 'pingpong' }],
      jetskis: [{ cx: -70, cz: 640, r: 38, speed: 11 }, { cx: 10, cz: 1150, r: 45, speed: 12 }],
      riders: [{ path: [[-30, 180], [-60, 420], [-20, 600], [10, 380]], speed: 6.5, suit: '#8f1f1a', livery: 'sunset' }, { path: [[-150, 300], [-200, 600], [-140, 800], [-110, 500]], speed: 7, suit: '#0f6d6a', livery: 'teal' },
        { path: [[-260, 250], [-330, 700], [-260, 1100], [-200, 600]], speed: 8.5, suit: '#f2c14e', livery: 'white' }],
      crossers: [{ path: [[-190, 745], [-45, 735]], speed: 11 }, { path: [[-190, 560], [-45, 550]], speed: 10, flip: true }],
      kayaks: [{ path: [[-48, 90], [-52, 460]], n: 3, speed: 1.3 }],
      /* craft that ride around the player all run (escort.js) */
      escort: { n: 5, pool: { jetski: 4, runabout: 1, boat_fast: 1, foiler: 1 },
        mix: [['jetski', 'pace', 3], ['jetski', 'overtake', 2], ['jetski', 'cross', 2], ['jetski', 'play', 2], ['jetski', 'oncoming', 1], ['runabout', 'overtake', 1], ['runabout', 'oncoming', 1], ['boat_fast', 'oncoming', 1], ['boat_fast', 'cross', 1], ['foiler', 'pace', 2]] },
    },
    cine: [{ from: [-160, 60, -120], to: [-60, 45, 120], look: [200, 10, 450], t: 4.5 }, { from: [55, 4, 200], to: [55, 3.2, 360], look: [95, 1.2, 420], t: 4 }, { from: [-12, 3, -16], to: [8, 1.6, -7], look: [0, 0.9, 6], t: 3.5 }],
    story: {
      intro: ['Welcome to Palm Bay! I\'m Mara, your coach for the Skywake Cup qualifiers.', 'The whole beach came out to see the new rider. Let\'s give them a show.'],
      outro: ['The beach loved it! That\'s one qualifier down.', 'Next stop: Glacier Lake. You\'ll ride a faster board there.'],
    },
    stages: [
      { kind: 'gates', title: 'Take-off', sea: 'glass', goal: 'Fly the six arches along the beach', gates: slalom(6, 70, 75, 12, -10), start: { x: 0, z: 0, yaw: 0 },
        pickups: [...line([[-10, 40], [2, 110]], 18), { kind: 'boost', x: -10, z: 260 }],
        say: 'Hold the trigger to rise onto the foil, then carve through each arch. Easy does it.' },
      { kind: 'gates', title: 'Sandbar run', sea: 'lagoon', goal: 'Grab the coins over the sandbars and reach the arch', gates: [{ x: -10, z: 1040, w: 5 }], start: { x: -12, z: 470, yaw: 0 },
        pickups: [...line([[-12, 520], [6, 600], [-20, 700], [10, 800], [-18, 900], [-8, 1000]], 16), { kind: 'shell', x: 38, z: 760 }, { kind: 'battery', x: -6, z: 860 }],
        obstacles: [{ kind: 'log', x: -3, z: 640, yaw: 1.2, len: 6 }, { kind: 'log', x: -24, z: 765, yaw: 0.4, len: 7 }, { kind: 'log', x: 6, z: 935, yaw: 1.9, len: 5.5 }, { kind: 'log', x: 30, z: 690, yaw: 0.9, len: 6 }],
        say: 'Sandbars are the pale bands: stay up on the foil and fly over them. Drifting logs on the line: steer round them.' },
      { kind: 'gates', title: 'Harbour', sea: 'reef', goal: 'Weave through the harbour. Watch the boats and jet skis.', start: { x: -10, z: 1060, yaw: Math.PI },
        gates: [{ x: -70, z: 990 }, { x: -92, z: 890 }, { x: -68, z: 795 }, { x: -98, z: 690 }, { x: -72, z: 590 }, { x: -92, z: 480 }].map(g => ({ w: 4.5, ...g })),
        pickups: [...line([[-40, 1030], [-70, 990]], 14), { kind: 'boost', x: -82, z: 840 }, { kind: 'shell', x: -160, z: 640 }, ...line([[-72, 560], [-90, 500]], 14)],
        say: 'Jet skis shuttle across the harbour lanes. Time your gap: hit one and you\'re swimming.' },
      { kind: 'stunts', title: 'Beach show', sea: 'reef', goal: 'Land 2 stunts in front of the beach, then the finish arch by the beach hut', count: 2, time: 75, start: { x: -90, z: 450, yaw: Math.PI * 0.7 },
        gates: [{ x: 22, z: 330, w: 5 }], zone: { x0: -80, x1: 50, z0: 200, z1: 600 },
        pickups: [{ kind: 'boost', x: -50, z: 420 }, { kind: 'boost', x: -20, z: 360 }, { kind: 'shell', x: 45, z: 560 }, ...line([[-30, 300], [10, 320]], 12)],
        say: 'Show time! Press F at speed to jump. A or D in the air spins, W or S grabs. Land straight.' },
    ],
  },
  glacier: {
    goal: 'Islet slalom, a pump lane, a race against Kai, then the seaplane run home',
    teaches: 'Tight carves, pumping, racing, boost', board: 'sport', reward: 2500,
    land: [[-1300, 900, 700, 520, 'alpine', 11], [1500, 1400, 800, 620, 'alpine', 12], [100, 3300, 1300, 820, 'alpine', 13], [-1900, 2900, 900, 650, 'alpine', 14], [1900, -500, 700, 460, 'alpine', 15], [-1700, -900, 700, 420, 'alpine', 16],
      [-48, 240, 20, 7, 'rocky', 21], [52, 450, 24, 9, 'rocky', 22], [-40, 650, 18, 6, 'rocky', 23], [140, 1050, 40, 14, 'rocky', 24], [-330, 1250, 45, 12, 'rocky', 25]],
    /* the lake hut stands on a rock shelf at the islet's north-west shore, its jetty out over the water */
    pads: [[-343.5, 1266.5, 8, 1.0]],
    /* the race runs through a gap between two rocks */
    gapRocks: [[-31, 1095, 5.5], [-1, 1098, 5]],
    /* log cabins on level plots along the near shores and on the rock islet by the slalom */
    houses: [{ model: 'logcabin', land: 0, n: 3, r: 6, toward: [-200, 900], inset: [6, 30], arc: 1.0, seed: 3 }, { model: 'logcabin', land: 9, n: 1, r: 6, toward: [0, 1050], inset: [3, 10], arc: 3, seed: 5 },
      { model: 'logcabin', land: 1, n: 2, r: 6, toward: [200, 1300], inset: [6, 30], arc: 1.0, seed: 7 }],
    props: { pier: { island: 10, x: -342, z: 1265, yaw: 2.45 }, pines: [0, 1, 2, 3, 4, 5], balloons: 4, jet: true, seaplane: true },
    life: {},
    audio: { gulls: false, calm: 1 },
    traffic: {
      moored: [['sailboat', -80, -10, 0.3], ['sailboat', -95, 40, -0.2], ['boat_fast', 30, -30, 1.2]],
      boats: [{ model: 'sailboat', path: [[200, 300], [260, 900], [150, 1200], [180, 500]], speed: 3, loop: 'cycle' }, { model: 'boat_fast', path: [[-200, 200], [-150, 800], [-250, 1100]], speed: 6, loop: 'pingpong' },
        { model: 'sailboat', path: [[-420, 500], [-380, 1500], [-500, 1950]], speed: 3.4, loop: 'pingpong' }, { model: 'sailboat', path: [[420, 200], [600, 1200], [380, 1900]], speed: 2.8, loop: 'pingpong' },
        { model: 'sailboat', path: [[-150, 1700], [400, 1800]], speed: 3, loop: 'pingpong' }, { model: 'boat_fast', path: [[500, -100], [700, 900], [300, 1500]], speed: 8, loop: 'pingpong' },
        { model: 'steamer', path: [[420, 450], [560, 1400], [380, 1800]], speed: 4.5, loop: 'pingpong' }, { model: 'fishboat', path: [[-520, 350], [-600, 1500]], speed: 3, loop: 'pingpong' },
        { model: 'wakeboat', path: [[-120, 1450], [300, 1560]], speed: 9, loop: 'pingpong' }],
      jetskis: [],
      riders: [{ path: [[120, 150], [160, 500], [90, 700], [60, 300]], speed: 6.5, suit: '#1b2a4a', livery: 'white' }],
      kayaks: [{ path: [[-380, 1150], [-420, 1400], [-300, 1500]], n: 3, speed: 1.3 }, { path: [[90, 980], [210, 1120]], n: 2, speed: 1.2 }],
      rival: { name: 'Kai', suit: '#8f1f1a', livery: 'sunset' },
      escort: { n: 5, pool: { jetski: 3, runabout: 1, boat_fast: 1, foiler: 1 },
        mix: [['jetski', 'pace', 3], ['jetski', 'overtake', 2], ['jetski', 'cross', 1], ['jetski', 'play', 2], ['jetski', 'oncoming', 1], ['runabout', 'oncoming', 1], ['runabout', 'pace', 1], ['boat_fast', 'overtake', 1], ['boat_fast', 'cross', 1], ['foiler', 'pace', 2]] },
    },
    cine: [{ from: [300, 90, -300], to: [100, 70, -200], look: [-100, 40, 900], t: 4.5 }, { from: [-110, 6, 10], to: [-60, 5, -10], look: [-60, 2, 40], t: 4 }, { from: [-12, 3, -16], to: [8, 1.6, -7], look: [0, 0.9, 6], t: 3.5 }],
    story: {
      intro: ['Glacier Lake. Glassy in the morning, but the afternoon wind brings chop. Cold air: perfect for speed.', 'Kai is here. Last year\'s champion. Beat him today and you ride in the Cup final.'],
      outro: ['You beat Kai! The final is yours to ride.', 'Sunset Point tonight. They say the Big One is coming in.'],
    },
    stages: [
      { kind: 'gates', title: 'Islet slalom', sea: 'glass', goal: 'Carve the eight arches between the islets', gates: slalom(8, 70, 60, 17), start: { x: 0, z: 0, yaw: 0 },
        pickups: [...line([[0, 30], [0, 70]], 12), { kind: 'shell', x: -70, z: 300 }, { kind: 'boost', x: 0, z: 400 }],
        obstacles: [[3, 100, 2.2], [-4, 162, 2.8], [5, 226, 1.8], [-3, 290, 2.5], [4, 352, 2], [-5, 410, 3], [1, 468, 2.2], [26, 140, 3.5], [-31, 262, 4], [29, 384, 3], [-27, 505, 3.5], [40, 230, 2.5], [-42, 440, 2.8]].map(([x, z, r]) => ({ kind: 'floe', x, z, r })),
        say: 'Ice floes drifted in overnight and the islets are solid rock. Carve early round them.' },
      { kind: 'gates', title: 'Pump lane', sea: 'lake', goal: 'Glide the yellow lane with no throttle: pump with E', start: { x: -10, z: 520, yaw: 0 },
        gates: [{ x: 0, z: 560, pump: true }, { x: 5, z: 596, pump: true }, { x: 0, z: 632, pump: true }, { x: -5, z: 668, pump: true }, { x: 0, z: 730 }].map(g => ({ w: 4.5, ...g })),
        pickups: line([[0, 545], [0, 700]], 30),
        say: 'Yellow arches: let go of the trigger and pump with E, about once a second.' },
      { kind: 'race', title: 'Race Kai', sea: 'chop', goal: 'Beat Kai to the far arch. Shift boosts.', start: { x: -4, z: 760, yaw: 0 },
        gates: [{ x: -150, z: 1500, w: 6 }], race: { path: [[6, 760], [20, 950], [-30, 1150], [-100, 1350], [-150, 1500]], speed: 9.2 },
        pickups: [{ kind: 'boost', x: 0, z: 880 }, { kind: 'boost', x: -40, z: 1120 }, { kind: 'boost', x: -110, z: 1330 }, { kind: 'battery', x: 30, z: 1000 }, { kind: 'shell', x: 120, z: 1200 }],
        obstacles: [{ kind: 'rope', x1: -45, z1: 1000, x2: 55, z2: 1004 }, { kind: 'log', x: -60, z: 1250, yaw: 0.3, len: 7 }, { kind: 'log', x: -95, z: 1340, yaw: 1.3, len: 6 }],
        say: 'Three, two, one... go! Shift boosts. Jump the rope line with F, and take the gap between the two rocks.' },
      { kind: 'gates', title: 'Seaplane run', sea: 'chop', goal: 'Follow the seaplane home to the hut islet', start: { x: -160, z: 1520, yaw: Math.PI },
        gates: [{ x: -260, z: 1150 }, { x: -270, z: 800 }, { x: -200, z: 450 }, { x: -40, z: 40 }].map(g => ({ w: 5, ...g })),
        pickups: [...line([[-180, 1450], [-260, 1150], [-280, 950], [-270, 800], [-240, 620], [-200, 450], [-120, 220], [-50, 70]], 24), { kind: 'battery', x: -275, z: 980 }, { kind: 'battery', x: -150, z: 330 }, { kind: 'shell', x: -380, z: 700 }],
        say: 'The seaplane is coming in to land. Ride its line home and grab what you can.' },
    ],
  },
  sunset: {
    goal: 'Glide the swell, run the reef with the sharks, a stunt show, then the Big One',
    teaches: 'Gliding, nerve, stunts, big-wave riding', board: 'pro', reward: 4000,
    rocks: [[-62, 820, 3], [6, 900, 2.6], [-58, 990, 3.2], [8, 1060, 2.4], [-60, 1140, 2.8], [4, 1210, 3], [-88, 1020, 2.4], [32, 980, 2.2]],
    /* where the surf booms on the cliff walls (sound only: the cliffs are part of the land) */
    cliffs: [[115, 90, -0.5, 1.0], [140, 300, -0.25, 1.2], [130, 520, 0.05, 1.0], [170, 730, 0.4, 1.15]],
    land: [[290, 380, 230, 62, 'cliff', 61], [330, 900, 300, 90, 'cliff', 62], [-1800, 4200, 900, 300, 'rocky', 63], [-2900, 2300, 1300, 640, 'alpine', 64], [-420, 1900, 120, 40, 'rocky', 65]],
    props: { lighthouse: { x: 205, z: 560 }, balloons: 2, jet: true, yacht: { x: -150, z: 1330 } },
    /* white cottages on the cliff tops, set back from the edge; a lighthouse on a sea stack off the point */
    houses: [{ model: 'cottage', land: 0, n: 2, r: 7, toward: [0, 380], inset: [12, 40], arc: 1.2, seed: 2 }, { model: 'cottage', land: 1, n: 3, r: 7, toward: [0, 900], inset: [12, 45], arc: 1.2, seed: 4 }],
    stack: { x: 250, z: 1560, yaw: 0.8, r: 26 },
    /* rocks just under the surface on the reef: clear on a crest, they catch the wing in a trough */
    shoals: [[-22, 815, 3], [-35, 955, 3.5], [-22, 1095, 3], [-34, 1165, 3]],
    life: { dolphins: true, sharks: 3, hunt: true, area: { x0: -90, x1: 40, z0: 760, z1: 1260 } },
    traffic: { moored: [['sailboat', -215, 1190, 1.2]], boats: [{ model: 'boat_fast', path: [[-300, 600], [-250, 1500]], speed: 10, loop: 'pingpong' },
      { model: 'sailboat', path: [[-450, 300], [-520, 1300], [-250, 2050]], speed: 3.6, loop: 'pingpong' }, { model: 'sailboat', path: [[-700, 900], [-300, 1700]], speed: 3, loop: 'pingpong' },
      { model: 'fishboat', path: [[-650, 400], [-780, 1500]], speed: 3.2, loop: 'pingpong' }, { model: 'fishboat', path: [[-300, 2300], [300, 2450]], speed: 2.6, loop: 'pingpong' }], jetskis: [],
      riders: [{ path: [[-200, 300], [-330, 800], [-250, 1200], [-160, 700]], speed: 9, suit: '#1fb5b0', livery: 'white' },
        { path: [[-420, 900], [-520, 1500], [-380, 1700], [-350, 1100]], speed: 8.5, suit: '#e8542c', livery: 'sunset' }],
      kayaks: [{ path: [[60, 250], [72, 620]], n: 2, speed: 1.2 }],
      escort: { n: 4, pool: { jetski: 3, boat_fast: 2, foiler: 1 },
        mix: [['jetski', 'pace', 3], ['jetski', 'overtake', 2], ['jetski', 'cross', 1], ['jetski', 'play', 2], ['boat_fast', 'oncoming', 1], ['boat_fast', 'overtake', 1], ['boat_fast', 'pace', 1], ['foiler', 'pace', 2]] } },
    cine: [{ from: [-260, 80, 200], to: [-120, 50, 380], look: [200, 20, 600], t: 4.5 }, { from: [60, 30, 400], to: [20, 22, 520], look: [232, 46, 503], t: 4 }, { from: [-12, 3, -16], to: [8, 1.6, -7], look: [0, 0.9, 6], t: 3.5 }],
    story: {
      intro: ['Sunset Point. The Skywake Cup final.', 'Long swell from the west, sharks on the reef, and the Big One later. Ride smart.'],
      outro: ['You rode the Big One! Skywake Cup champion!', 'I knew it the first morning in Palm Bay.'],
    },
    stages: [
      { kind: 'reach', title: 'Swell glide', sea: 'swell', goal: 'Reach the buoy 700 m out. The battery is short: glide the swells.', target: { x: -30, z: 700, r: 12 }, battery: 0.6, start: { x: 0, z: 0, yaw: 0 },
        pickups: [...line([[0, 80], [-10, 300], [-25, 500], [-30, 660]], 30), { kind: 'battery', x: -14, z: 380 }, { kind: 'shell', x: 60, z: 420 }],
        rogue: { every: 32, at: 14, len: 9, k: 1.45 },
        obstacles: [{ kind: 'pots', x1: -48, z1: 255, x2: 36, z2: 265, n: 9 }, { kind: 'pots', x1: -72, z1: 540, x2: 18, z2: 532, n: 9 }],
        say: 'Drop onto a face and let the swell push you; pump between faces. Thread the lobster-pot lines, and watch for the bigger sets.' },
      { kind: 'gates', title: 'Shark reef', sea: 'sharks', sharks: true, goal: 'Run the reef arches. Fall near a shark and it\'s over.', gates: slalom(7, 780, 70, 14, -28), time: 150, start: { x: -30, z: 720, yaw: 0 },
        pickups: [{ kind: 'boost', x: -28, z: 900 }, { kind: 'battery', x: -20, z: 1050 }, { kind: 'shell', x: -100, z: 1090 }],
        say: 'Sharks close in on a slow rider. The dark patches are rocks just under the surface: in a trough they catch the wing, so ride high or go round.' },
      { kind: 'stunts', title: 'Yacht party', sea: 'point', goal: 'Land 3 stunts for the yacht party, then the arch', count: 3, time: 90, start: { x: -30, z: 1250, yaw: -0.4 },
        gates: [{ x: -130, z: 1420, w: 5 }], zone: { x0: -260, x1: 0, z0: 1220, z1: 1460 },
        obstacles: [{ kind: 'rope', x1: -200, z1: 1300, x2: -150, z2: 1340 }, { kind: 'rope', x1: -90, z1: 1290, x2: -40, z2: 1330 }],
        pickups: [{ kind: 'boost', x: -80, z: 1290 }, { kind: 'boost', x: -170, z: 1300 }, { kind: 'boost', x: -120, z: 1380 }, { kind: 'shell', x: -240, z: 1440 }],
        say: 'They\'re watching from the yacht. Boost, jump, spin, grab. Make it big.' },
      { kind: 'channel', title: 'The Big One', sea: 'big', goal: 'Drop in, ride the face, reach the channel before it closes out', target: { x: -440, z: 1640, r: 18 }, time: 80, grow: { from: 1.0, to: 1.65, over: 45 }, start: { x: -140, z: 1440, yaw: -0.6 },
        pickups: line([[-200, 1480], [-300, 1560], [-400, 1620]], 26),
        say: 'Here it comes. Stay on the face and carve for the green channel markers. Don\'t look back!' },
    ],
  },
};
export const GEAR = {
  wing: [['big', 'Big wing', 'Lifts early and feels stable'], ['medium', 'Medium wing', 'Faster, a little livelier'], ['small', 'Small wing', 'Fast and loose, needs speed to fly']],
  mast: [['short', 'Short mast (62 cm)', 'Forgiving, close to the water'], ['tall', 'Tall mast (84 cm)', 'Clears chop and swell, breaches harder']],
  battery: [['standard', 'Standard battery', ''], ['long', 'Long-range battery', 'About half again more charge']],
  prop: [['cruise', 'Cruise propeller', 'Gentle push, saves charge'], ['sport', 'Sport propeller', 'More push and top speed, drains faster']],
};
/* the board you ride: a new one with each level */
export const BOARDS = {
  cruiser: { name: 'Cruiser 5\'4"', desc: 'Wide and stable, the first board', level: 'bay' },
  sport: { name: 'Carbon Sport 4\'10"', desc: 'Narrower carbon shell, quicker in turns', level: 'glacier' },
  pro: { name: 'Pro Racer 4\'6"', desc: 'Race shape with chined rails and a gold nose', level: 'sunset' },
};
/* medals per level by final score: bronze, silver, gold */
export const MEDALS = { bay: [2500, 4000, 5500], glacier: [3000, 4800, 6500], sunset: [3500, 5500, 7500] };
export const RANKS = [[0, 'Rookie'], [6000, 'Flyer'], [11000, 'Waterman'], [16000, 'Legend']];
/* the shop: credits come from passing levels (score / 10, coins, first-pass rewards) */
export const SHOP = [
  { id: 'wing:medium', cat: 'Foils', name: 'Medium wing', desc: 'Faster, a little livelier', price: 1200 },
  { id: 'prop:sport', cat: 'Foils', name: 'Sport propeller', desc: 'More push, drains faster', price: 1500 },
  { id: 'mast:tall', cat: 'Foils', name: 'Tall mast (84 cm)', desc: 'Clears chop and swell', price: 1800 },
  { id: 'battery:long', cat: 'Foils', name: 'Long-range battery', desc: 'Half again more charge', price: 2000 },
  { id: 'wing:small', cat: 'Foils', name: 'Small wing', desc: 'Fast and loose', price: 2600 },
  { id: 'livery:white', cat: 'Boards', name: 'Classic white', desc: 'Gloss white shell', price: 0, color: '#f4f5f3' },
  { id: 'livery:carbon', cat: 'Boards', name: 'Carbon black', desc: 'Woven carbon, clear coat', price: 900, color: '#1a1c1f' },
  { id: 'livery:sunset', cat: 'Boards', name: 'Sunset orange', desc: 'Bright race orange', price: 700, color: '#ff6a2a' },
  { id: 'livery:teal', cat: 'Boards', name: 'Lagoon teal', desc: 'Tropical teal gloss', price: 700, color: '#1fb5b0' },
  { id: 'livery:gold', cat: 'Boards', name: 'Gold chrome', desc: 'Polished metal flake', price: 3000, color: '#d8a94a' },
  { id: 'suit:black', cat: 'Suits', name: 'Black wetsuit', desc: 'Classic 4/3 neoprene', price: 0, color: '#15171a' },
  { id: 'suit:navy', cat: 'Suits', name: 'Deep navy', desc: 'Dark blue neoprene', price: 600, color: '#1b2a4a' },
  { id: 'suit:red', cat: 'Suits', name: 'Lava red', desc: 'Competition red', price: 900, color: '#8f1f1a' },
  { id: 'suit:teal', cat: 'Suits', name: 'Reef teal', desc: 'Bright teal panels', price: 900, color: '#0f6d6a' },
  { id: 'suit:sand', cat: 'Suits', name: 'Desert sand', desc: 'Light tan neoprene', price: 1200, color: '#9c8460' },
  { id: 'stripe:none', cat: 'Decor', name: 'No deck stripe', desc: '', price: 0 },
  { id: 'stripe:racing', cat: 'Decor', name: 'Twin racing stripes', desc: 'On the nose', price: 400 },
  { id: 'stripe:wave', cat: 'Decor', name: 'Wave line', desc: 'A flowing line', price: 500 },
  { id: 'stripe:flame', cat: 'Decor', name: 'Flames', desc: 'Old-school hot rod', price: 800 },
  { id: 'glow:none', cat: 'Decor', name: 'No underglow', desc: '', price: 0 },
  { id: 'glow:#38e8ff', cat: 'Decor', name: 'Cyan underglow', desc: 'LED strips on the rails', price: 1500, color: '#38e8ff' },
  { id: 'glow:#ff3df0', cat: 'Decor', name: 'Magenta underglow', desc: 'LED strips on the rails', price: 1500, color: '#ff3df0' },
  { id: 'glow:#ffc23a', cat: 'Decor', name: 'Gold underglow', desc: 'LED strips on the rails', price: 1500, color: '#ffc23a' },
];
