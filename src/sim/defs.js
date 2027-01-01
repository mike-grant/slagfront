// Unit roster. Both factions share an archetype table with their own names and stat
// tweaks. Costs: m = metal, e = energy, bt = build time (seconds = bt / builder power).
// Distances in tiles, speeds in tiles/second, rates per second.
import { WALK, TANK, AMPH, SHIP, HOP } from './path.js';
export const FACTIONS = [
  { id: 'a', name: 'Accord', blurb: 'Fast, light and cheap. Wins by raiding and out-expanding.', color: '#4aa3ff' },
  { id: 'd', name: 'Dominion', blurb: 'Slow, armoured and hard-hitting. Wins the stand-up fight.', color: '#ff5a3c' },
];
export const DEFS = {};
export const W_BY_ID = {};

// ---- weapons -------------------------------------------------------------
const beam = (range, dmg, reload, o) => ({ k: 'beam', range, dmg, reload, col: 0xff3a2a, w: 0.12, turn: 5, ...o });
const bolt = (range, dmg, reload, o) => ({ k: 'bolt', range, dmg, reload, speed: 34, col: 0xffd76a, turn: 6, ...o });
const shell = (range, dmg, reload, aoe, o) => ({ k: 'shell', range, dmg, reload, aoe, speed: 17, arc: 0.18, col: 0xffa840, turn: 2.5, ...o });
const msl = (range, dmg, reload, o) => ({ k: 'msl', range, dmg, reload, speed: 17, track: 0.16, aoe: 1, col: 0xffffff, turn: 4, ...o });
const torp = (range, dmg, reload, o) => ({ k: 'torp', range, dmg, reload, speed: 9, deep: 1, col: 0xbfefff, turn: 4, tol: 0.5, ...o }); // runs in water only, and reaches submarines

// ---- helper --------------------------------------------------------------
function unit(key, names, cat, base, d = {}) {
  ['a', 'd'].forEach((f, i) => {
    const o = { ...base, ...(i ? d : {}) }, id = f + '_' + key;
    const def = {
      id, key, faction: f, name: names[i] || names[0], cat, tier: 1, sight: 18, r: 0.8, h: 1.6, hp: 100, m: 0, e: 0, bt: 1000,
      weapons: [], builds: null, bp: 0, ...o
    };
    def.builds = def.builds ? def.builds.map(b => f + '_' + b) : null;
    if (def.fp) { def.r = def.fp * 0.5; def.building = true; }
    def.weapons = def.weapons.map((w, n) => { const x = { ...w, id: id + ':' + n }; W_BY_ID[x.id] = x; return x; });
    def.armed = def.weapons.some(w => !w.manual);
    def.mobile = !def.building;
    if (def.mobile && !def.air) { def.accel = def.accel || def.speed * 2.2; def.turn = def.turn || (def.cls === TANK ? 2.4 : def.cls === SHIP ? 1.0 : 4.5); }
    DEFS[id] = def;
  });
}
const bld = (key, names, desc, o, d) => unit(key, names, 'building', { desc, ...o }, d);
const walker = (key, names, desc, o, d) => unit(key, names, 'walker', { desc, cls: WALK, ...o }, d);
const veh = (key, names, desc, o, d) => unit(key, names, 'vehicle', { desc, cls: TANK, r: 1.05, h: 1.3, ...o }, d);
const air = (key, names, desc, o, d) => unit(key, names, 'air', { desc, air: true, alt: 7, r: 1, h: 0.9, sight: 22, ...o }, d);
const ship = (key, names, desc, o, d) => unit(key, names, 'ship', { desc, cls: SHIP, r: 1.5, h: 1.8, ...o }, d);

const ECO1 = ['mine', 'solar', 'wind', 'tidal', 'geo', 'maker', 'mstore', 'estore'];
const DEF1 = ['radar', 'jammer', 'sonar', 'ltower', 'htower', 'aa', 'wall', 'plasma'];
const LABS1 = ['wplant', 'vplant', 'aplant', 'shipyard'];
const T1 = [...ECO1, ...LABS1, ...DEF1];
const T2 = ['deepmine', 'fusion', 'lradar', 'shield', 'battery', 'siege', 'heavy', 'silo', 'antinuke'];

// ---- commander -----------------------------------------------------------
unit('com', ['Commander'], 'commander', {
  desc: 'Your avatar. Builds fast, and the Disruptor disintegrates anything.', cls: AMPH, hp: 3600, m: 2500, e: 25000, bt: 75000, bp: 300, reach: 9,
  speed: 2.3, r: 0.95, h: 2.6, sight: 24, detect: 9, mMake: 1.5, eMake: 30, mStore: 1000, eStore: 1000, cloak: 100, capture: true, regen: 5,
  builds: [...ECO1.filter(k => k !== 'geo'), ...LABS1, 'radar', 'ltower', 'aa', 'wall'],
  weapons: [beam(19, 80, 0.7, { col: 0x59c8ff, air: 1, w: 0.14, turn: 7 }), { k: 'disrupt', range: 16, dmg: 99999, reload: 1.2, eCost: 500, speed: 13, manual: true, col: 0xffc03a, turn: 9 }],
  boom: { dmg: 4000, aoe: 13, big: 3 }
}, { hp: 4000, speed: 2.1, weapons: [beam(18, 95, 0.8, { col: 0xff5533, air: 1, w: 0.16, turn: 7 }), { k: 'disrupt', range: 16, dmg: 99999, reload: 1.2, eCost: 500, speed: 13, manual: true, col: 0xffa020, turn: 9 }] });

// ---- economy -------------------------------------------------------------
bld('mine', ['Metal Extractor'], 'Mines metal. Place on a deposit. Gets power before anything else.', { fp: 3, m: 50, e: 520, bt: 1800, hp: 380, h: 1.4, extract: 1.5, eUse: 3, sight: 11, onoff: 1 }, { hp: 460, m: 54 });
bld('solar', ['Solar Collector'], 'Steady +20 energy.', { fp: 5, m: 145, e: 760, bt: 2700, hp: 420, h: 1.6, eMake: 20, eStore: 50, sight: 11 }, { hp: 520, m: 150 });
bld('wind', ['Wind Generator'], 'Energy that follows the wind. Check the map before relying on it.', { fp: 3, m: 45, e: 510, bt: 1650, hp: 210, h: 5.5, wind: 1, sight: 11 }, { hp: 240, m: 48 });
bld('tidal', ['Tidal Generator'], 'Constant energy from the sea.', { fp: 3, m: 82, e: 850, bt: 2200, hp: 380, h: 2, tidal: 1, water: 1, sight: 11 });
bld('geo', ['Geothermal Plant'], '+250 energy. Must sit on a steam vent.', { fp: 5, m: 520, e: 9000, bt: 12500, hp: 1900, h: 3, eMake: 250, eStore: 1000, geo: 1, boom: { dmg: 700, aoe: 7, big: 1.5 } });
bld('maker', ['Converter'], 'Turns 60 energy into 1 metal.', { fp: 3, m: 1, e: 690, bt: 2600, hp: 230, h: 1.8, convert: 1, eUse: 60, sight: 11, onoff: 1 });
bld('mstore', ['Metal Storage'], '+1000 metal capacity.', { fp: 4, m: 305, e: 540, bt: 2900, hp: 1200, h: 2.4, mStore: 1000, sight: 11 });
bld('estore', ['Energy Storage'], '+3000 energy capacity.', { fp: 4, m: 250, e: 1700, bt: 4100, hp: 1000, h: 2.6, eStore: 3000, sight: 11, boom: { dmg: 250, aoe: 5, big: 1.2 } });
bld('deepmine', ['Deep Mine'], 'Deep-core extractor: 3x yield. Can replace your own extractor.', { fp: 3, tier: 2, m: 620, e: 7200, bt: 11000, hp: 1500, h: 2.2, extract: 4.5, eUse: 25, sight: 12, onoff: 1 });
bld('fusion', ['Fusion Reactor'], '+1000 energy. Do not stand near it when it dies.', { fp: 6, tier: 2, m: 3900, e: 19000, bt: 55000, hp: 3800, h: 3.4, eMake: 1000, eStore: 1500, boom: { dmg: 2200, aoe: 12, big: 2.6 } });

// ---- factories -----------------------------------------------------------
bld('wplant', ['Walker Plant'], 'Builds walking robots.', { fp: 7, m: 600, e: 1150, bt: 6400, hp: 2700, h: 2.8, bp: 160, factory: 1, mStore: 100, eStore: 100, builds: ['wcon', 'runner', 'light', 'rocket', 'lobber', 'flak', 'jumper'] }, { hp: 3000 });
bld('vplant', ['Vehicle Plant'], 'Builds tanks and trucks.', { fp: 7, m: 700, e: 1800, bt: 7100, hp: 2900, h: 2.8, bp: 160, factory: 1, mStore: 100, eStore: 100, builds: ['vcon', 'scout', 'raider', 'tank', 'arty', 'sam', 'layer'] }, { hp: 3200 });
bld('aplant', ['Aircraft Plant'], 'Builds aircraft.', { fp: 7, m: 820, e: 3800, bt: 7300, hp: 2500, h: 2.2, bp: 160, factory: 1, mStore: 100, eStore: 100, builds: ['acon', 'spy', 'fighter', 'bomber', 'lifter'] });
bld('shipyard', ['Shipyard'], 'Builds warships. Needs open water.', { fp: 8, m: 610, e: 1000, bt: 6100, hp: 3000, h: 2.6, bp: 190, factory: 1, water: 1, mStore: 100, eStore: 100, builds: ['scon', 'skiff', 'destroyer', 'sub', 'cruiser'] });
bld('awplant', ['Advanced Walker Plant'], 'Level 2 walkers.', { fp: 7, tier: 2, m: 2300, e: 12500, bt: 17000, hp: 4000, h: 3.6, bp: 300, factory: 1, mStore: 200, eStore: 200, builds: ['awcon', 'wradar', 'assault', 'bruiser', 'gunner', 'salvager'] });
bld('avplant', ['Advanced Vehicle Plant'], 'Level 2 vehicles.', { fp: 7, tier: 2, m: 2500, e: 13500, bt: 18500, hp: 4300, h: 3.6, bp: 300, factory: 1, mStore: 200, eStore: 200, builds: ['avcon', 'vradar', 'heavytank', 'launcher'] });
bld('aaplant', ['Advanced Aircraft Plant'], 'Level 2 aircraft.', { fp: 7, tier: 2, m: 2300, e: 18000, bt: 19000, hp: 3300, h: 3, bp: 300, factory: 1, mStore: 200, eStore: 200, builds: ['aacon', 'aradar', 'gunship', 'hbomber'] });

// ---- intel & defence -----------------------------------------------------
bld('radar', ['Radar Tower'], 'Shows enemies as blips far beyond sight. Hills block it, so build it high.', { fp: 2, m: 55, e: 560, bt: 1150, hp: 100, h: 5, radar: 62, eUse: 4, sight: 24, onoff: 1 });
bld('jammer', ['Radar Jammer'], 'Hides nearby friendly units from enemy radar.', { fp: 2, m: 115, e: 2300, bt: 3000, hp: 130, h: 4, jam: 24, eUse: 20, sight: 12, onoff: 1 });
bld('sonar', ['Sonar Buoy'], 'Finds submarines that nothing else can see. Must float in deep water.', { fp: 2, water: 1, m: 70, e: 900, bt: 1500, hp: 260, h: 2.6, sonar: 46, eUse: 6, sight: 16, onoff: 1 });
bld('shield', ['Shield Generator'], 'A dome that soaks up shells, rockets and cannon fire from outside. Lasers, bombs and nukes pass through, and so do enemy tanks. Hit it hard enough, or cut its power, and it drops.', { fp: 3, tier: 2, m: 950, e: 15000, bt: 19000, hp: 1700, h: 3.6, shield: { r: 15, max: 4200, regen: 65, down: 15 }, eUse: 70, sight: 14, onoff: 1 });
bld('ltower', ['Lantern', 'Brazier'], 'Light laser tower. Great value early on.', { fp: 2, m: 260, e: 2500, bt: 2700, hp: 1350, h: 3.4, sight: 27, weapons: [beam(26, 78, 0.85, { col: 0xff4030 })] }, { hp: 1550, weapons: [beam(25, 90, 0.95)] });
bld('htower', ['Lighthouse', 'Furnace'], 'Heavy laser tower. Uses energy to fire.', { fp: 3, m: 580, e: 5400, bt: 7600, hp: 2900, h: 4, sight: 30, weapons: [beam(38, 260, 1.6, { col: 0x4dff6a, w: 0.24, eCost: 60, turn: 2.6 })] }, { hp: 3300 });
bld('aa', ['Thistle', 'Smokestack'], 'Missile tower. Superb against aircraft, passable against ground.', { fp: 2, m: 82, e: 850, bt: 1900, hp: 520, h: 3, sight: 30, weapons: [msl(46, 95, 1.6, { air: 2, vsGround: 0.45, speed: 24, track: 0.3 })] });
bld('wall', ['Barrier', 'Slag Wall'], 'Cheap concrete obstacle. Shift-drag to lay a wall.', { fp: 2, m: 10, e: 260, bt: 260, hp: 2600, h: 1.4, sight: 2, inert: 1 });
bld('plasma', ['Breakwater', 'Drop Forge'], 'Plasma battery with a very long reach.', { fp: 4, m: 1250, e: 7800, bt: 16000, hp: 3300, h: 2.8, sight: 26, weapons: [shell(76, 340, 3.4, 4, { speed: 26, arc: 0.22, minRange: 10, turn: 1.4, scale: 1.7 })] });
bld('heavy', ['Solstice', 'Smelter'], 'The last word in base defence.', { fp: 4, tier: 2, m: 3300, e: 32000, bt: 42000, hp: 6500, h: 5, sight: 34, weapons: [beam(60, 1500, 4.5, { col: 0x7fe0ff, w: 0.5, eCost: 500, turn: 1.2 })] },
  { hp: 8500, weapons: [beam(46, 420, 1.3, { col: 0x5a7dff, w: 0.34, eCost: 120, turn: 1.8 }), beam(34, 110, 0.45, { col: 0xff3a2a, w: 0.18, eCost: 20, turn: 3 })] });
bld('siege', ['Long Tom', 'Pile Driver'], 'Strategic cannon. Shells bases from across the map, and lands far tighter on targets your radar is tracking.', { fp: 5, tier: 2, m: 4200, e: 52000, bt: 65000, hp: 4500, h: 6, sight: 20, weapons: [shell(200, 1150, 9, 7, { speed: 40, arc: 0.3, eCost: 700, turn: 0.6, scale: 2.8, minRange: 24, spread: 5, lockSpread: 1.8 })] });
bld('silo', ['Equinox', 'Last Shift'], 'Assembles nuclear missiles, then waits for your order.', { fp: 7, tier: 2, m: 5200, e: 68000, bt: 75000, hp: 5000, h: 2, sight: 14, stock: { m: 1200, e: 45000, t: 100, max: 5 }, weapons: [{ k: 'nuke', range: 9999, dmg: 9000, aoe: 20, reload: 3, speed: 17, manual: true, col: 0xffffff, turn: 9 }], boom: { dmg: 2500, aoe: 12, big: 2.4 } });
bld('antinuke', ['Umbrella', 'Firewall'], 'Automatically intercepts nukes headed for its area.', { fp: 5, tier: 2, m: 1500, e: 32000, bt: 32000, hp: 3500, h: 2, sight: 16, anti: 90, stock: { m: 250, e: 9000, t: 45, max: 6 } });

bld('lradar', ['Long-Range Radar'], 'Twice the reach of a radar tower, and sees through jamming nearby. Hills block it, so build it high.', { fp: 3, tier: 2, m: 420, e: 7500, bt: 9000, hp: 700, h: 6.5, radar: 125, pierce: 62, eUse: 25, sight: 28, onoff: 1 });
bld('battery', ['Meteor', 'Boilermaker'], 'Homing missiles that hunt anything your radar tracks, over hills and out of sight. Useless without radar cover.', { fp: 4, tier: 2, m: 1500, e: 15000, bt: 21000, hp: 3000, h: 3, sight: 20, weapons: [msl(110, 430, 5.5, { guided: 1, needLock: 1, cruise: 13, aoe: 3, speed: 24, track: 0.14, eCost: 150, minRange: 16, turn: 1.8, scale: 1.9 })] });

// Laid by the minelayer. Enemies see one only with a scout, a builder or their Commander close by.
bld('trap', ['Land Mine'], 'Hidden charge that goes off under enemy walkers and tanks. Shift-drag to lay a row.', { fp: 1, gap: 3, trap: { r: 1.1, dmg: 420, aoe: 3.2 }, m: 14, e: 260, bt: 260, hp: 60, h: 0.3, sight: 3 });

// ---- walkers ---------------------------------------------------------------
walker('wcon', ['Construction Walker'], 'Mobile builder. Opens the full level 1 build list and level 2 walkers.', { detect: 7, m: 115, e: 1700, bt: 3000, hp: 640, bp: 90, reach: 7, speed: 2.5, eStore: 50, mStore: 20, eMake: 5, builds: [...T1, 'awplant'] }, { hp: 720, speed: 2.3 });
walker('runner', ['Wren', 'Tack'], 'Throwaway scout. Finds the enemy, annoys his extractors.', { m: 20, e: 280, bt: 750, hp: 95, r: 0.5, h: 0.9, speed: 6.4, sight: 24, detect: 9, weapons: [beam(9, 16, 0.8, { w: 0.06 })] });
walker('light', ['Sparrow', 'Rivet'], 'Fast light infantry. Cheap, and deadly in packs.', { m: 55, e: 720, bt: 1500, hp: 350, speed: 3.8, r: 0.65, weapons: [bolt(12, 11, 0.55, { burst: 3, gap: 0.08 })] },
  { m: 48, hp: 320, speed: 3.9, weapons: [beam(13.5, 40, 0.85, { w: 0.08 })] });
walker('rocket', ['Shrike', 'Crowbar'], 'Rocket walker. Outranges light towers.', { m: 108, e: 1000, bt: 2100, hp: 700, speed: 2.6, sight: 24, weapons: [msl(30, 120, 3.1, { track: 0.03, aoe: 1.5, speed: 15 })] }, { m: 112, hp: 740, speed: 2.4, weapons: [msl(29, 135, 3.3, { track: 0.03, aoe: 1.5, speed: 15 })] });
walker('lobber', ['Heron', 'Mallet'], 'Plasma walker. Lobs shells over walls and wrecks.', { m: 130, e: 1250, bt: 2250, hp: 950, speed: 2.4, r: 0.8, weapons: [shell(24, 100, 1.75, 2.2, { arc: 0.24 })] }, { hp: 1030, speed: 2.2, weapons: [shell(23.5, 112, 1.8, 2.4, { arc: 0.24 })] });
walker('flak', ['Kestrel', 'Bellows'], 'Anti-air missile walker.', { m: 120, e: 1150, bt: 2100, hp: 620, speed: 2.9, sight: 26, weapons: [msl(40, 75, 1.3, { air: 2, vsGround: 0.35, speed: 23, track: 0.3 })] });
walker('jumper', ['Grasshopper', 'Jackhammer'], 'Jump-jet walker. Leaps straight up and down cliffs, so no plateau is safe behind its ramp.', { cls: HOP, m: 135, e: 1700, bt: 2600, hp: 640, speed: 3.3, weapons: [bolt(13, 19, 0.6, { burst: 3, gap: 0.07 })] },
  { m: 145, hp: 780, speed: 3, weapons: [bolt(12.5, 52, 1, { burst: 2, gap: 0.12, scale: 1.3 })] });
walker('awcon', ['Adv. Construction Walker'], 'Unlocks fusion, deep mines and superweapons.', { detect: 7, tier: 2, m: 330, e: 5600, bt: 9000, hp: 950, bp: 190, reach: 8, speed: 2.4, r: 0.9, eStore: 100, mStore: 50, eMake: 10, builds: [...T2, 'awplant', 'avplant', 'aaplant', 'solar', 'mine', 'radar', 'htower', 'aa', 'plasma', 'wall'] });
walker('wradar', ['Barn Owl', 'Lamplighter'], 'Walking radar. Climbs where trucks cannot.', { tier: 2, m: 150, e: 3200, bt: 5500, hp: 620, speed: 3, sight: 26, radar: 60, eUse: 8, onoff: 1 });
walker('assault', ['Swift', 'Blowtorch'], 'Assault runner: ruins undefended economies.', { tier: 2, m: 170, e: 2700, bt: 5000, hp: 950, speed: 6.2, weapons: [bolt(13, 17, 0.5, { burst: 3, gap: 0.07 })] },
  { m: 215, hp: 1700, speed: 4.3, weapons: [{ k: 'flame', range: 11, dmg: 26, reload: 0.15, speed: 17, aoe: 1.4, col: 0xff8a20, turn: 6 }], boom: { dmg: 160, aoe: 4, big: 1 } });
walker('bruiser', ['Petrel', 'Anvil'], 'Front-line bruiser.', { tier: 2, m: 280, e: 3900, bt: 7000, hp: 2700, speed: 2.7, r: 0.95, h: 2, weapons: [{ k: 'arc', range: 17, dmg: 250, reload: 1.5, col: 0x9fd8ff, w: 0.12, eCost: 25, turn: 6 }] },
  { m: 880, e: 12500, bt: 26000, hp: 11000, speed: 1.35, r: 1.35, h: 2.4, weapons: [beam(24, 230, 0.9, { col: 0x4dff6a, w: 0.26, eCost: 20 })] });
walker('gunner', ['Harrier', 'Trebuchet'], 'Long-range gun platform.', { tier: 2, m: 330, e: 3300, bt: 8000, hp: 1700, speed: 3.2, r: 1.05, sight: 26, weapons: [bolt(42, 210, 2.6, { speed: 48, col: 0xbfe6ff, scale: 1.6 })] },
  { hp: 1500, speed: 2.3, weapons: [shell(52, 170, 3, 3.4, { speed: 22, arc: 0.3 })] });

walker('salvager', ['Shearwater', 'Ragman'], 'Revives the wrecks of walkers and tanks, from either side, as your own. Costs energy but no metal. Also repairs and reclaims.', { tier: 2, m: 260, e: 5200, bt: 8000, hp: 1000, bp: 170, reach: 7, speed: 2.7, r: 0.9, revive: 1 });

// ---- vehicles ------------------------------------------------------------
veh('vcon', ['Construction Vehicle'], 'Mobile builder. Opens the full level 1 build list and level 2 vehicles.', { detect: 7, m: 140, e: 2000, bt: 3300, hp: 1000, bp: 100, reach: 7, speed: 2.7, eStore: 50, mStore: 20, eMake: 5, builds: [...T1, 'avplant'] });
veh('scout', ['Plover', 'Ratchet'], 'Fast scout buggy. Spots land mines.', { m: 38, e: 450, bt: 1100, hp: 260, r: 0.75, h: 0.9, speed: 6.8, sight: 28, detect: 10, weapons: [beam(11, 18, 0.7, { w: 0.06 })] });
veh('raider', ['Magpie', 'Chisel'], 'Light raider tank.', { m: 112, e: 1050, bt: 1900, hp: 760, r: 0.9, h: 1, speed: 5.2, weapons: [bolt(12.5, 14, 0.5, { burst: 3, gap: 0.08 })] }, { m: 118, hp: 860, speed: 4.8, weapons: [beam(13, 50, 0.75, { w: 0.09 })] });
veh('tank', ['Buzzard', 'Sledge'], 'Main battle tank. Backbone of any push.', { m: 212, e: 1750, bt: 2800, hp: 1650, speed: 3.5, weapons: [shell(22, 125, 1.6, 1.9, { speed: 24, arc: 0.1 })] }, { m: 228, hp: 1800, speed: 3.2, weapons: [shell(21.5, 138, 1.7, 2, { speed: 24, arc: 0.1 })] });
veh('arty', ['Bittern', 'Kiln'], 'Mobile artillery. Keep something in front of it.', { m: 185, e: 2100, bt: 3000, hp: 620, speed: 2.8, sight: 22, weapons: [shell(46, 135, 3.6, 3.6, { speed: 20, arc: 0.32, minRange: 6 })] });
veh('sam', ['Lapwing', 'Flare Stack'], 'Missile truck for air cover and fire support.', { m: 135, e: 1500, bt: 2400, hp: 800, speed: 3.3, sight: 27, weapons: [msl(38, 80, 1.5, { air: 2, vsGround: 0.7, speed: 22, track: 0.25 })] });
veh('layer', ['Dipper', 'Sapper'], 'Minelayer. Lays hidden charges on ramps and roads, and spots enemy ones.', { m: 98, e: 1300, bt: 2100, hp: 700, bp: 70, reach: 4, speed: 3.6, detect: 11, builds: ['trap'] });
veh('avcon', ['Adv. Construction Vehicle'], 'Unlocks fusion, deep mines and superweapons.', { detect: 7, tier: 2, m: 380, e: 6000, bt: 9500, hp: 1700, bp: 220, reach: 8, speed: 2.6, r: 1.2, eStore: 100, mStore: 50, eMake: 10, builds: [...T2, 'avplant', 'awplant', 'aaplant', 'solar', 'mine', 'radar', 'htower', 'aa', 'plasma', 'wall'] });
veh('heavytank', ['Condor', 'Steamroller'], 'Heavy assault tank.', { tier: 2, m: 580, e: 6800, bt: 12000, hp: 5600, speed: 2.9, r: 1.35, h: 1.6, weapons: [shell(26, 330, 1.7, 2.6, { speed: 28, arc: 0.08, scale: 1.5 })] },
  { m: 960, e: 11500, bt: 20000, hp: 9500, speed: 2, r: 1.6, h: 1.9, weapons: [shell(27, 620, 2.3, 3.4, { speed: 28, arc: 0.08, scale: 2 })] });
veh('vradar', ['Curlew', 'Signal Box'], 'Radar truck. Keeps an advancing army supplied with targets.', { tier: 2, m: 190, e: 4200, bt: 6000, hp: 1100, speed: 3.2, sight: 26, radar: 78, eUse: 12, onoff: 1 });
veh('launcher', ['Albatross', 'Foundry'], 'Rocket artillery. Rockets home in on anything your radar tracks; without radar they fly blind and scatter.', { tier: 2, m: 640, e: 6500, bt: 11000, hp: 1100, speed: 2.4, r: 1.2, weapons: [msl(80, 420, 6.8, { guided: 1, cruise: 11, spread: 4, aoe: 4, speed: 22, track: 0.13, minRange: 14, turn: 2.5, scale: 1.6 })] });

// ---- aircraft ------------------------------------------------------------
air('acon', ['Construction Aircraft'], 'Builds anywhere it can fly. Opens level 2 aircraft.', { detect: 7, m: 120, e: 4300, bt: 5800, hp: 320, bp: 65, reach: 8, speed: 8, hover: 1, turn: 3, eStore: 25, eMake: 5, builds: [...T1, 'aaplant'] });
air('spy', ['Swallow', 'Spyglass'], 'Unarmed spy plane.', { m: 32, e: 1400, bt: 2300, hp: 130, r: 0.7, speed: 16, turn: 2.4, sight: 40, alt: 10 });
air('fighter', ['Peregrine', 'Arrowhead'], 'Air superiority fighter.', { m: 78, e: 2700, bt: 3400, hp: 380, speed: 14, turn: 2.6, sight: 28, alt: 9, weapons: [msl(24, 60, 1.1, { air: 2, vsGround: 0.4, speed: 27, track: 0.35, fixed: 1, tol: 0.5 })] });
air('bomber', ['Skua', 'Hopper'], 'Carpets a line of ground with bombs.', { m: 155, e: 4800, bt: 6300, hp: 850, r: 1.5, speed: 10, turn: 1.7, alt: 9, weapons: [{ k: 'bomb', range: 3.5, dmg: 135, aoe: 3.4, reload: 5.5, burst: 6, gap: 0.14, fixed: 1, tol: 9, col: 0xffaa55 }] });
air('lifter', ['Pelican', 'Forklift'], 'Air transport. Carries six walkers, three tanks or one heavy. Shoot it down and everything aboard is lost.', { m: 150, e: 4200, bt: 5200, hp: 900, r: 1.9, h: 2.6, speed: 9, turn: 2.4, hover: 1, carry: 6 }, { hp: 1100, speed: 8 });
air('aacon', ['Adv. Construction Aircraft'], 'Level 2 builder on wings.', { detect: 7, tier: 2, m: 320, e: 9500, bt: 11500, hp: 600, bp: 130, reach: 9, speed: 7.5, hover: 1, turn: 3, r: 1.3, eStore: 50, eMake: 10, builds: [...T2, 'aaplant', 'awplant', 'avplant', 'radar', 'htower', 'aa', 'plasma'] });
air('aradar', ['Gyrfalcon', 'Skylight'], 'Flying radar with a very wide view. Set it to patrol, and keep it away from missiles.', { tier: 2, m: 260, e: 9000, bt: 12000, hp: 900, r: 1.7, speed: 9, turn: 1.8, sight: 34, alt: 12, radar: 100, pierce: 40, eUse: 20 });
air('gunship', ['Kingfisher', 'Grinder'], 'Hovering gunship. Shreds armour that lacks air cover.', { tier: 2, m: 310, e: 6300, bt: 12500, hp: 1650, r: 1.2, speed: 7, hover: 1, turn: 3, alt: 6, weapons: [bolt(15, 20, 0.45, { burst: 3, gap: 0.07, turn: 7 })] }, { weapons: [msl(17, 120, 1.3, { track: 0.2, speed: 22 })] });
air('hbomber', ['Osprey', 'Wrecking Ball'], 'Heavy bomber. One pass flattens a factory.', { tier: 2, m: 330, e: 13000, bt: 21000, hp: 1600, r: 2, speed: 11, turn: 1.5, alt: 11, weapons: [{ k: 'bomb', range: 4, dmg: 260, aoe: 4.4, reload: 6.5, burst: 8, gap: 0.12, fixed: 1, tol: 9, col: 0xffaa55 }] });

// ---- ships ---------------------------------------------------------------
ship('scon', ['Construction Ship'], 'Seagoing builder.', { m: 200, e: 2100, bt: 4400, hp: 1100, bp: 150, reach: 10, speed: 3, eStore: 50, mStore: 20, eMake: 5, builds: [...T1] });
ship('skiff', ['Tern', 'Bosun'], 'Patrol boat with light laser, anti-air, and sonar for hunting submarines.', { m: 100, e: 950, bt: 2000, hp: 700, r: 1.1, h: 1.3, speed: 6.4, sight: 26, sonar: 22, weapons: [beam(16, 45, 0.7, { w: 0.09 }), msl(30, 50, 1.6, { air: 2, onlyAir: 1, speed: 23, track: 0.3 }), torp(12, 110, 2.2, { onlySub: 1 })] });
ship('destroyer', ['Cormorant', 'Breaker'], 'Workhorse warship. Outranges shore turrets, and sinks submarines it finds on sonar.', { sonar: 26, m: 850, e: 5800, bt: 11500, hp: 4200, r: 2, h: 2.4, speed: 3.4, sight: 28, weapons: [shell(42, 190, 1.9, 2.6, { speed: 26, arc: 0.14, scale: 1.3 }), msl(34, 70, 1.4, { air: 2, onlyAir: 1, speed: 23, track: 0.3 }), torp(20, 260, 2.6, { onlySub: 1 })] }, { hp: 4600, speed: 3.1 });
ship('sub', ['Gannet', 'Mole'], 'Submarine. Invisible without sonar, except just after it fires. Torpedoes hit ships and anything built on water.', { m: 430, e: 4200, bt: 7000, hp: 1250, r: 1.3, h: 0.9, speed: 3.2, sight: 20, sonar: 18, sub: 1, weapons: [torp(27, 340, 3.6)] }, { hp: 1450, speed: 2.9 });
ship('cruiser', ['Frigatebird', 'Dreadnought'], 'Capital ship. Levels coastlines.', { m: 1850, e: 13500, bt: 23000, hp: 9500, r: 2.6, h: 3.2, speed: 2.5, sight: 30, weapons: [shell(56, 330, 2.4, 3.6, { speed: 30, arc: 0.16, scale: 1.8 }), beam(30, 240, 1.5, { col: 0x4dff6a, w: 0.22, eCost: 15 })] }, { hp: 10500 });

export const secs = (def, bp) => def.bt / bp;
