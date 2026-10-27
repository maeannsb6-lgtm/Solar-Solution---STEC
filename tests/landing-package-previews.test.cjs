'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { PUBLIC_FILES } = require('../build-static.cjs');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const source = fs.readFileSync(path.join(root, 'solar-package-preview.js'), 'utf8');

test('external rendering engine loads before the private house story', () => {
  const context = vm.createContext({ window: {}, console });
  vm.runInContext(fs.readFileSync(path.join(root, 'walkthrough-engine.js'), 'utf8'), context);
  const engine = context.window.STECWalkthroughEngine;
  assert(Object.isFrozen(engine));
  assert.equal(typeof engine.At, 'function');
  assert.equal(typeof engine.D, 'function');
  assert.equal(new engine.D(1, 2, 3).lengthSq(), 14);
  assert.equal(context.D, undefined, 'renderer internals retain their private scope');
  const library = html.indexOf('<script src="./walkthrough-engine.js?');
  const story = html.indexOf('} = window.STECWalkthroughEngine;');
  assert(library > html.indexOf('<script src="./solar-package-preview.js?'));
  assert(story > library, 'classic scripts retain their blocking execution order');
});

// Independently transcribed from the three supplied PDF drawings. The wiring
// and mounting counts disagree, so each drawing basis has its own expectation.
const PDF = {
  3: { electrical: [5, 1, 5], mounting: [6, 2, 3], battery: 5,
    hardware: { lFeet: 16, railSplices: 4, endClamps: 8, groundingClips: 8, midClamps: 8, groundingLugs: 4, rails1200: 4, rails2400: 4 } },
  6: { electrical: [10, 2, 5], mounting: [12, 2, 6], battery: 16,
    hardware: { lFeet: 32, railSplices: 8, endClamps: 8, groundingClips: 20, midClamps: 20, groundingLugs: 4, rails1200: 0, rails2400: 12 } },
  10: { electrical: [16, 2, 8], mounting: [18, 3, 6], battery: 16,
    hardware: { lFeet: 48, railSplices: 12, endClamps: 12, groundingClips: 30, midClamps: 30, groundingLugs: 6, rails1200: 0, rails2400: 18 } }
};
const plain = value => JSON.parse(JSON.stringify(value));

function loadPackages() {
  const window = {};
  vm.runInNewContext(source, { window, document: { getElementById: () => null } });
  return window.STECSolarPackages;
}
const packages = loadPackages();

function between(start, end) {
  const first = html.indexOf(start), last = html.indexOf(end, first);
  assert(first >= 0 && last > first, `Scene function boundary exists: ${start}`);
  return html.slice(first, last);
}

function sceneHarness() {
  class Vector {
    constructor(x = 0, y = 0, z = 0) { this.set(x, y, z); }
    set(x, y, z) { Object.assign(this, { x, y, z }); return this; }
    copy(value) { return this.set(value.x, value.y, value.z); }
    add(value) { this.x += value.x; this.y += value.y; this.z += value.z; return this; }
    applyQuaternion(rotation) {
      if (rotation.pitch !== undefined) {
        const cos=Math.cos(rotation.pitch), sin=Math.sin(rotation.pitch), y=this.y;
        this.y=y*cos-this.z*sin;this.z=y*sin+this.z*cos;
      }
      return this;
    }
    clone() { return new Vector(this.x, this.y, this.z); }
  }
  class Group {
    constructor() { this.children = []; this.userData = {}; this.position = new Vector(); this.rotation = new Vector(); this.quaternion = { copy() {} }; }
    add(...children) { this.children.push(...children); return this; }
    traverse(callback) { callback(this); this.children.forEach(child => child.traverse(callback)); }
  }
  class Geometry { translate() { return this; } }
  class Matrix {
    compose(position, quaternion, scale) { this.position = position.clone(); this.scale = scale.clone(); return this; }
  }
  class Mesh extends Group {
    constructor(geometry, material) { super(); this.geometry = geometry; this.material = material; }
  }
  class Instances extends Mesh {
    constructor(geometry, material, count) { super(geometry, material); this.count = count; this.matrices = []; this.instanceMatrix = {}; }
    setMatrixAt(index, matrix) { assert(index < this.count); this.matrices[index] = { position: matrix.position.clone(), scale: matrix.scale.clone() }; }
    computeBoundingSphere() {}
  }
  class Curve {
    constructor(points = []) { this.points = points.map(p => Array.isArray(p) ? new Vector(...p) : p); }
    getSpacedPoints() { return this.points.map(p => p.clone()); }
    getLength() { return 1; }
  }
  const material = () => ({ clone: material, opacity: 1, transparent: false, depthWrite: true,
    color: { setHex() {} }, emissive: { setHex() {} } });
  const materials = new Proxy({ label: lines => ({ lines }) }, { get: (target, key) => target[key] || material() });
  const context = vm.createContext({
    St: Group, D: Vector, zt: class {}, ct: Matrix, Ft: Geometry, Tn: Geometry, Ot: Geometry, Ui: Group,
    Mi: (geometry, finish, count) => new Instances(geometry, finish, count),
    ft: value => value, ms: geometries => geometries, vt: () => new Geometry(),
    Re: (w, h, d, finish, x = 0, y = 0, z = 0) => {
      const mesh = new Mesh(new Geometry(), finish);
      mesh.geometry.size = { width: w, height: h, depth: d };
      mesh.position.set(x, y, z);
      return mesh;
    },
    rn: points => new Curve(points), on: (curve, radius, finish) => { const mesh=new Mesh(new Geometry(),finish);mesh.userData.curve=curve;mesh.userData.radius=radius;return mesh; },
    Nn: (x, y, z) => new Vector(x, y, z), Gv: (x, z, y) => new Vector(x, y, z), ii: Curve,
    je: (geometry, finish) => new Mesh(geometry, finish), Yl() {}, ql: curve => curve,
    Co: (group, finishes, config) => {
      group.userData.enclosureLabel = config.label;
      group.userData.enclosureSize = { width: config.w, height: config.h, depth: config.d };
    },
    ci: value => Math.max(0, Math.min(1, value)), Vd: {}, vn: 2,
    wt: { xHalf: 6 }
  });
  vm.runInContext(between('var Hv = Math.PI / 180,', '\nvar Be ='), context);
  vm.runInContext('Vd={pitch:kt.pitch};Gv=(x,s,lift)=>{const p=Wl(x,s,lift);return new D(p.x,p.y,p.z);};', context);
  const geStart = html.indexOf('  ge = {', html.indexOf('var Be = createHouseLayout'));
  const geEnd = html.indexOf('\nge.jbox.s =', geStart);
  assert(geStart >= 0 && geEnd > geStart);
  vm.runInContext('var ' + html.slice(geStart, geEnd).trim() + '\nge.jbox.s = 1;', context);
  vm.runInContext(between('function createHouseLayout(pkg)', '\nvar gs ='), context);
  vm.runInContext(between('function xs(', '\nvar Zl ='), context);
  vm.runInContext(between('function qd(', '\nfunction ql('), context);
  vm.runInContext(between('function buildUtilityRoom(', '\nfunction zd('), context);
  return {
    array(pkg) { return context.Gd(materials, context.createHouseLayout(pkg)); },
    equipment(pkg) { return context.qd(materials, pkg); },
    utilityRoom() { return context.buildUtilityRoom(materials); }
  };
}

function cameraHarness() {
  class Vector {
    constructor(x = 0, y = 0, z = 0) { this.set(x, y, z); }
    set(x, y, z) { Object.assign(this, { x, y, z }); return this; }
    copy(v) { return this.set(v.x, v.y, v.z); }
    clone() { return new Vector(this.x, this.y, this.z); }
    sub(v) { return this.set(this.x - v.x, this.y - v.y, this.z - v.z); }
    addScaledVector(v, scale) { return this.set(this.x + v.x * scale, this.y + v.y * scale, this.z + v.z * scale); }
    multiplyScalar(scale) { return this.set(this.x * scale, this.y * scale, this.z * scale); }
    lengthSq() { return this.dot(this); }
    length() { return Math.sqrt(this.lengthSq()); }
    normalize() { return this.multiplyScalar(1 / (this.length() || 1)); }
    dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
    lerp(v, progress) { return this.set(this.x + (v.x - this.x) * progress, this.y + (v.y - this.y) * progress, this.z + (v.z - this.z) * progress); }
    lerpVectors(a, b, progress) { return this.copy(a).lerp(b, progress); }
  }
  const camera = { position: new Vector(19, 14, 21) };
  const orbit = { target: new Vector(0, 3, .2) };
  const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
  const context = vm.createContext({
    l: camera, re: orbit, fly: null, ve: null, flyDir: new Vector(),
    ci: clamp, sn: (a, b, progress) => a + (b - a) * progress,
    Sh: progress => { const p = clamp(progress); return p * p * p * (p * (p * 6 - 15) + 10); }
  });
  vm.runInContext(between('  function flyTo(', '\n  function Ze('), context);
  return { camera, orbit, Vector, flyTo: context.flyTo, step: context.stepFly };
}

function element(attributes = {}) {
  const events = new Map(), classes = new Set();
  return {
    attributes: { ...attributes }, dataset: {}, children: [], textContent: '', disabled: false,
    classList: {
      add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name),
      toggle(name, active) { if (active ?? !classes.has(name)) classes.add(name); else classes.delete(name); }
    },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    closest() { return null; },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    addEventListener(name, callback) { if (!events.has(name)) events.set(name, []); events.get(name).push(callback); },
    emit(name, extra = {}) { (events.get(name) || []).forEach(callback => callback(extra)); }
  };
}

function interfaceHarness({ ready = true } = {}) {
  const packageButtons = [3, 6, 10].map(kw => Object.assign(element({ 'aria-pressed': String(kw === 6) }), { dataset: { housePackage: String(kw) } }));
  const focusButtons = ['roof', 'equipment', 'house', 'wiring'].map(focus => Object.assign(element(), { dataset: { houseFocus: focus } }));
  const ids = Object.fromEntries([
    'solar-packages', 'package-basis', 'package-explanation', 'package-specs', 'package-hardware',
    'package-source-note', 'package-house-status', 'package-apply', 'package-auto-rotate', 'package-reset',
    'package-transparency', 'package-connections', 'package-electrical'
  ].map(id => [id, element()]));
  ids['package-basis'].value = 'electrical';
  let bounds = { top: 1000, bottom: 2200 };
  const section = ids['solar-packages'];
  section.getBoundingClientRect = () => bounds;
  section.querySelectorAll = selector => selector === '[data-house-package]' ? packageButtons : focusButtons;
  const body = element(), calls = [], current = { selected: null, active: false, focus: null, rotating: false, transparent: false };
  section.scrollIntoView = () => { calls.push(['restoreExplorer']); bounds = { top: 0, bottom: 1700 }; };
  const engine = {
    applyPackage(kw, basis) { current.selected = [kw, basis]; calls.push(['apply', kw, basis]); },
    setActive(active) { current.active = active; calls.push(['active', active]); },
    focus(focus) { current.focus = focus; calls.push(['focus', focus]); },
    setTransparent(transparent) { current.transparent = !!transparent; calls.push(['transparent', !!transparent]); },
    rotate(rotating) { current.rotating = rotating; calls.push(['rotate', rotating]); },
    reset() { current.rotating = false; current.focus = 'house'; calls.push(['reset']); },
    getState: () => ({ ...current })
  };
  const window = Object.assign(element(), { innerHeight: 800, STECHousePreview: ready ? engine : undefined });
  const document = { body, getElementById: id => ids[id], createElement: () => element() };
  vm.runInNewContext(source, { window, document, URLSearchParams, location: { search: '?qa=1' } });
  return {
    window, body, ids, calls, current, packageButtons, focusButtons,
    enter() { bounds = { top: 100, bottom: 1700 }; window.emit('scroll'); },
    leave() { bounds = { top: 1000, bottom: 2200 }; window.emit('scroll'); },
    passExplorer() { bounds = { top: -1400, bottom: 0 }; window.emit('scroll'); },
    resizeAway() { bounds = { top: 4500, bottom: 6200 }; window.innerHeight = 844; window.emit('resize'); },
    connect() { window.STECHousePreview = engine; window.emit('stec:house-ready'); }
  };
}

test('the final landing section configures the existing house and its public assets are deployed', () => {
  const mainEnd = html.indexOf('</main>');
  const sectionStart = html.indexOf('<section class="package-configurator"');
  assert(mainEnd >= 0 && sectionStart > mainEnd, 'the configurator follows the last story chapter');
  const finalSection = html.slice(sectionStart, html.indexOf('</section>', sectionStart));
  assert.deepEqual([...finalSection.matchAll(/data-house-package="(\d+)"/g)].map(match => Number(match[1])), [3, 6, 10]);
  assert.equal([...html.matchAll(/<canvas\b/g)].length, 1, 'only the original house canvas is present');
  assert.match(html, /<canvas\b[^>]*id="world"/);
  assert(!/<canvas\b|<iframe\b/i.test(finalSection));
  const dataScript = html.indexOf('<script src="./solar-package-preview.js');
  const engineScript = html.indexOf('<script>', dataScript);
  assert(dataScript > sectionStart && engineScript > dataScript && engineScript < html.indexOf('function Gd('));
  assert(PUBLIC_FILES.includes('solar-package-preview.js'));
  assert(PUBLIC_FILES.includes('solar-package-preview.css'));
});

test('the explorer identifies its illustration and ends with a clear next step', () => {
  const explorerStart = html.indexOf('id="solar-packages"');
  const explorerEnd = html.indexOf('</section>', explorerStart);
  const finalStart = html.indexOf('id="start-with-stec"');
  assert(finalStart > explorerEnd, 'the closing invitation follows the package explorer');
  const finalSection = html.slice(finalStart, html.indexOf('</section>', finalStart));
  assert.match(finalSection, /href="\.\/app\.html"/, 'the closing invitation opens the solar assessment');
  assert.match(finalSection, /href="#solar-packages"/, 'clients can return to compare options');
  const explorer = html.slice(explorerStart, explorerEnd);
  assert.match(explorer, /illustrativ|illustration|representation/i, 'the 3D preview is described as an illustration');
  assert.match(explorer, /final|actual|site/i, 'the representation note distinguishes the final installation');
  assert.match(explorer, /id="package-transparency"/, 'transparent walls have a visible control');
  assert.match(explorer, /data-house-focus="wiring"/, 'the internal wiring has a dedicated view');
});

test('all three options preserve the exact PDF counts and identify the drawing source', () => {
  assert.deepEqual(Object.keys(packages.options).map(Number), [3, 6, 10]);
  for (const [key, expected] of Object.entries(PDF)) {
    const kw = Number(key);
    for (const basis of ['electrical', 'mounting']) {
      const selected = packages.get(kw, basis);
      assert.deepEqual([selected.panelCount, selected.panelRows, selected.panelColumns], expected[basis]);
      assert.equal(selected.watts, 630);
      assert.equal(selected.pvKwp, Number((expected[basis][0] * .63).toFixed(2)));
      assert.equal(selected.inverterKw, kw);
      assert.equal(selected.batteryKwh, expected.battery);
      assert.deepEqual(plain(selected.hardware), expected.hardware);
      assert.deepEqual(plain(selected.equipment), { inverter: 1, battery: 1, dcProtection: 1, acProtection: 1,
        ats: 1, criticalPanel: 1, mainPanel: 1, meter: 1, ctSensor: 1 });
      assert.equal(selected.wiringPanelCount, expected.electrical[0]);
      assert.equal(selected.wiringPvKwp, Number((expected.electrical[0] * .63).toFixed(2)));
      assert.equal(selected.pvKwpConfirmed, basis === 'electrical');
      assert.equal(selected.hardwareSourceLabel, 'Roof mounting drawing');
      assert.equal(selected.batterySourceLabel, 'Wiring diagram');
      assert.match(selected.sourceFile, new RegExp(`BOQ-${kw}kW`));
    }
  }
  const changed = packages.get(3); changed.hardware.lFeet = 999;
  assert.equal(packages.get(3).hardware.lFeet, 16, 'a returned configuration cannot change the shared PDF quantities');
  assert.throws(() => packages.get(7), /3, 6 or 10/);
});

for (const kw of [3, 6, 10]) for (const basis of ['electrical', 'mounting']) {
  test(`${kw} kW ${basis} builds the actual roof with the PDF panel count`, () => {
    const model = sceneHarness().array(packages.get(kw, basis));
    const expected = PDF[kw][basis];
    const panels = model.moduleMesh;
    assert.equal(panels.name, 'pv-panels');
    assert.equal(panels.count, expected[0]);
    assert.equal(panels.matrices.length, expected[0]);
    assert.equal(new Set(panels.matrices.map(m => m.position.x)).size, expected[2]);
    assert.equal(new Set(panels.matrices.map(m => m.position.z)).size, expected[1]);
    assert.equal(model.components['panel-frames'].count, expected[0]);
    for (const progress of [0, .4, 1]) {
      model.setInstall(progress);
      assert.equal(panels.count, expected[0]);
      panels.matrices.forEach(matrix => {
        for (const value of Object.values(matrix.position)) assert(Number.isFinite(value));
        if (progress === 1) assert.deepEqual(plain(matrix.scale), { x: 1, y: 1, z: 1 });
      });
    }
    if (basis === 'mounting') {
      const names = { 'l-feet': 'lFeet', 'rail-splices': 'railSplices', 'end-clamps': 'endClamps',
        'ground-clips': 'groundingClips', 'mid-clamps': 'midClamps', 'ground-lugs': 'groundingLugs',
        'rails-1200': 'rails1200', 'rails-2400': 'rails2400' };
      for (const [name, key] of Object.entries(names)) {
        const component = model.components[name];
        assert.equal(component?.count || 0, PDF[kw].hardware[key], name);
        if (component) assert.equal(component.matrices.length, PDF[kw].hardware[key], `${name} has a transform for each rendered instance`);
      }
    }
  });
}

for (const kw of [3, 6, 10]) {
  test(`${kw} kW equipment has one battery cabinet and one of each PDF device`, () => {
    const equipment = sceneHarness().equipment(packages.get(kw));
    const objects = []; equipment.group.traverse(object => objects.push(object));
    for (const name of ['battery-cabinet', 'dc-distribution', 'ac-distribution', 'automatic-transfer-switch', 'ct-sensor']) {
      assert.equal(objects.filter(object => object.name === name).length, 1, name);
    }
    for (const label of ['INVERTER', 'BIDIRECTIONAL METER', 'MAIN PANEL BOARD', 'ESSENTIAL LOADS', 'DC DISTRIBUTION', 'AC DISTRIBUTION', 'ATS']) {
      assert.equal(objects.filter(object => object.userData.enclosureLabel?.[0] === label).length, 1, label);
    }
    const batteryLabels = objects.filter(object => object.material?.lines?.[0] === 'BATTERY CABINET');
    assert.equal(batteryLabels.length, 1, 'capacity is not represented as multiple battery cabinets');
    assert.match(batteryLabels[0].material.lines[1], new RegExp(`^${PDF[kw].battery} kWh`));
    assert.deepEqual(plain(equipment.group.userData.componentCounts), {
      inverter: 1, batteryCabinet: 1, acDistribution: 1, dcDistribution: 1, ats: 1,
      criticalLoadPanel: 1, mainDistributionPanel: 1, bidirectionalMeter: 1, ctSensor: 1
    });
  });
}

test('the equipment fits inside a covered utility room with clear wall edges', () => {
  const scene = sceneHarness(), room = scene.utilityRoom();
  const equipment = scene.equipment(packages.get(10));
  const objects = []; equipment.group.traverse(object => objects.push(object));
  const enclosures = objects.filter(object => object.userData.enclosureSize && object.name !== 'bidirectional-meter');
  const externalMeter=objects.find(object=>object.name==='bidirectional-meter');
  assert(externalMeter.position.x>room.bounds.maxX, 'the service meter remains outside the utility room as drawn');
  const roomNames = room.group.children.map(object => object.name);
  for (const name of ['utility-back-wall', 'utility-floor', 'utility-front-facade', 'utility-ceiling-roof']) {
    assert(roomNames.includes(name), name);
  }
  for (const object of enclosures) {
    const size = object.userData.enclosureSize;
    assert(object.position.z - size.width / 2 > room.bounds.minZ + .1, 'enclosures clear the south wall');
    assert(object.position.z + size.width / 2 < room.bounds.maxZ - .1, 'enclosures clear the north wall');
    assert(object.position.y - size.height / 2 >= room.anchors.floorTop, 'enclosures clear the floor');
    assert(object.position.y + size.height / 2 < room.anchors.ceilingBottom - .1, 'enclosures clear the ceiling');
  }
  for (let a = 0; a < enclosures.length; a++) for (let b = a + 1; b < enclosures.length; b++) {
    const first = enclosures[a], second = enclosures[b];
    const firstSize = first.userData.enclosureSize, secondSize = second.userData.enclosureSize;
    const separated = Math.abs(first.position.z - second.position.z) > (firstSize.width + secondSize.width) / 2
      || Math.abs(first.position.y - second.position.y) > (firstSize.height + secondSize.height) / 2;
    assert(separated, `${first.userData.enclosureLabel[0]} and ${second.userData.enclosureLabel[0]} do not overlap`);
  }
  room.setCutaway(0);
  assert.equal(room.wireGroup.visible, true, 'house wiring is permanently present when the room is closed');
  assert(room.shellMaterials.every(finish => finish.opacity === 1));
  room.setCutaway(.5);
  assert(room.shellMaterials.every(finish => finish.opacity > .06 && finish.opacity < 1));
  room.setCutaway(1);
  assert.equal(room.wireGroup.visible, true);
  assert(room.shellMaterials.every(finish => finish.opacity < .1));
  assert(room.shellMeshes.every(mesh=>mesh.visible===false), 'only the local front facade is removed at the inspection opening');
  assert(room.interiorMeshes.every(object => object.material.opacity === 1), 'the mounting wall and floor stay solid');
  assert(room.interiorMeshes.find(object=>object.name==='utility-ceiling-roof').visible!==false, 'the room retains its physical roof');
  assert.equal(room.wireGroup.userData.representationOnly, true);
  room.setCutaway(0);
  assert(room.shellMeshes.every(mesh=>mesh.visible===true), 'Close restores the enclosure');
  assert(room.wireGroup.visible, 'closing does not delete circuit branches');
});

test('the source electrical topology retains separate circuits and a battery breaker', () => {
  for(const kw of [3,6,10]){
    const scene=sceneHarness(),equipment=scene.equipment(packages.get(kw));
    const byName=Object.fromEntries(equipment.permanentConduits.map(mesh=>[mesh.name,mesh]));
    for(const name of ['battery-to-dc-150at-breaker','dc-150at-breaker-to-inverter',
      'inverter-grid-to-ac-breaker','ac-grid-breaker-to-main',
      'ac-backup-breaker-to-ats-reserve','main-spare-to-ats-normal','ats-output-to-critical-loads',
      'meter-through-ct-to-main','service-entrance-to-meter','service-ground-rod-and-bond']){
      assert(byName[name],name);assert(byName[name].userData.curve.points.length>=2);
    }
    assert.equal(equipment.routes.ac.length,2,'inverter-to-AC-box is one tube, plus the short AC-box-to-main run');
    assert.equal(equipment.routes.backup.length,3,'ATS RESERVE, NORMAL and critical output remain distinct paths');
    assert.equal(equipment.routes.battery.length,2,'both sides of the 150 AT battery breaker are wired');
    assert.equal(equipment.routes.ct.length,0,'the pink CT signal route is removed');
    assert.equal(equipment.routes.dc.length,0,'the yellow DC route inside the utility room is removed');
    const objects=[];equipment.group.traverse(object=>objects.push(object));
    assert.equal(objects.filter(object=>object.name?.startsWith('pv-20at-breaker-')).length,kw===3?1:2);
    assert.equal(objects.filter(object=>object.name?.startsWith('dc-surge-protector-')).length,kw===3?1:2);
    assert.equal(objects.filter(object=>object.name?.startsWith('ac-surge-protector-')).length,2);
    assert.equal(objects.filter(object=>object.name==='battery-150at-breaker').length,1);
    const label=name=>objects.find(object=>object.userData.enclosureLabel?.[0]===name);
    assert(label('MAIN PANEL BOARD').position.y>label('ESSENTIAL LOADS').position.y);
    assert(label('ESSENTIAL LOADS').position.z>label('ATS').position.z);
    assert(label('ATS').position.z>label('INVERTER').position.z);
    assert(label('AC DISTRIBUTION').position.z>label('DC DISTRIBUTION').position.z);
    assert(label('DC DISTRIBUTION').position.y<label('INVERTER').position.y);
    const array=scene.array(packages.get(kw));
    const roofObjects=[];array.group.traverse(object=>roofObjects.push(object));
    assert.equal(roofObjects.filter(object=>object.name?.startsWith('pv-string-')).length,kw===3?1:2);
    assert.equal(roofObjects.filter(object=>object.name?.startsWith('roof-to-dc-string-')).length,kw===3?1:2);
    assert(roofObjects.some(object=>object.name==='roof-mounting-ground-bond'));
    assert(roofObjects.some(object=>object.name==='roof-to-service-earth'));
  }
  assert(!html.includes('prepareGhosts('),'opening the room never makes the whole house translucent');
});

test('roof conduits follow the pitched surface and descend against the exterior wall', () => {
  // Independently calculate the real house envelope. A level path from the
  // ridge toward the lower eave must fail this check even with valid endpoints.
  const pitch=25*Math.PI/180, cos=Math.cos(pitch), roofTop=z=>6+4*Math.tan(pitch)+.22/cos-Math.abs(z)*Math.tan(pitch);
  const close=(actual,expected,message)=>assert(Math.abs(actual-expected)<1e-8,message);
  const onRoof=point=>{
    close(point.y-roofTop(point.z),.12/cos,'roof-mounted cable retains only its mounting clearance');
    assert(point.x<=6.4 && point.z>=0 && point.z<=4.6,'roof path stays within the pitched roof footprint');
  };
  for(const kw of [3,6,10])for(const basis of ['electrical','mounting']){
    const array=sceneHarness().array(packages.get(kw,basis));
    const routes=array.group.children.filter(mesh=>mesh.name?.startsWith('roof-to-dc-string-'));
    assert.equal(routes.length,kw===3?1:2);
    for(const route of routes){
      const points=route.userData.curve.points;
      points.slice(0,3).forEach(onRoof);
      const [roofExit,wallBottom,indoorReturn,terminal]=points.slice(2);
      assert(roofExit.x-6>=.04 && roofExit.x-6<=.1,'the downlead remains close to the exterior wall');
      close(wallBottom.x,roofExit.x,'vertical downlead follows the wall');
      close(wallBottom.z,roofExit.z,'downlead does not cut diagonally through the attic');
      assert(wallBottom.y<=3.1 && wallBottom.y>=3,'wall penetration is below the utility ceiling');
      close(indoorReturn.y,wallBottom.y,'indoor return follows the room ceiling');
      assert(indoorReturn.x>=4.6 && indoorReturn.x<=4.75,'return reaches the equipment mounting wall');
      close(terminal.x,indoorReturn.x,'DC termination remains on the equipment wall');
      close(terminal.z,indoorReturn.z,'DC termination remains aligned with its incoming cable');
      close(terminal.y,1.78,'downlead still terminates at the DC protection box');
    }
    const earth=array.group.children.find(mesh=>mesh.name==='roof-to-service-earth').userData.curve.points;
    earth.slice(0,3).forEach(onRoof);
    assert(earth[1].y<earth[0].y-1,'earth cable descends with the roof slope');
    close(earth[3].x,earth[2].x,'earth downlead follows the wall');
    close(earth[3].z,earth[2].z,'earth downlead remains vertical');
    assert(earth[3].y>=.05 && earth[3].y<=.1,'earth cable reaches the gravel surface before crossing to the service post');
    close(earth[4].y,earth[3].y,'service earth connection stays at ground level');
    close(earth[4].x,6.98,'earth still reaches the existing service grounding node');
    close(earth[4].z,3.65,'earth still reaches the existing service grounding node');
  }
});

test('all source protections and cable details remain readable before 3D is ready', () => {
  const app=interfaceHarness({ready:false});
  for(const kw of [3,6,10]){
    app.packageButtons.find(button=>Number(button.dataset.housePackage)===kw).emit('click');
    const detail=packages.get(kw).electricalDetails;
    assert.equal(detail.acBreakerAt,kw===3?20:kw===6?30:50);
    assert.equal(detail.criticalBreakerAt,kw===10?50:30);
    assert.equal(detail.acGroundDownstreamMm2,kw===10?3.5:2);
    assert.equal(app.ids['package-connections'].children.length,7);
    assert.match(app.ids['package-connections'].children[1].textContent,/150 AT battery breaker/);
    assert.match(app.ids['package-connections'].children[3].textContent,/ATS RESERVE/);
    assert.match(app.ids['package-connections'].children[4].textContent,/ATS NORMAL/);
    assert.equal(app.ids['package-electrical'].children.length,10);
  }
});

test('capacity and drawing controls update the same house and readable PDF explanations', () => {
  const app = interfaceHarness();
  app.enter();
  assert(app.current.active);
  assert(app.body.classList.contains('package-configuring'));
  for (const kw of [3, 6, 10]) for (const basis of ['electrical', 'mounting']) {
    app.ids['package-basis'].value = basis; app.ids['package-basis'].emit('change');
    app.packageButtons.find(button => Number(button.dataset.housePackage) === kw).emit('click');
    assert.deepEqual(app.current.selected, [kw, basis]);
    assert.equal(app.current.focus, 'house');
    assert.match(app.ids['package-explanation'].textContent, new RegExp(`${PDF[kw][basis][0]} rooftop panels`));
    assert.match(app.ids['package-source-note'].textContent, new RegExp(`wiring shows ${PDF[kw].electrical[0]} panels; roof mounting shows ${PDF[kw].mounting[0]}`));
    assert.match(app.ids['package-source-note'].textContent, /Roof hardware follows/);
    if (kw !== 3) assert.match(app.ids['package-source-note'].textContent, /wiring says 16 kWh; equipment drawing says 5 kWh/);
    const rows = app.ids['package-hardware'].children.filter(row => row.children.length === 2);
    assert.deepEqual(rows.slice(0, 9).map(row => Number(row.children[1].textContent)), Array(9).fill(1));
    const quantities = rows.slice(9).map(row => row.children[1].textContent);
    assert.deepEqual(quantities, Object.values(PDF[kw].hardware).map(value => value === 0 ? 'Not listed' : String(value)));
    assert.equal(app.packageButtons.filter(button => button.getAttribute('aria-pressed') === 'true').length, 1);
  }
});

test('the final section enables close-ups, rotation and reset, then returns to the story', () => {
  const app = interfaceHarness(); app.enter();
  app.focusButtons[0].emit('click'); assert.equal(app.current.focus, 'roof');
  app.focusButtons[1].emit('click'); assert.equal(app.current.focus, 'equipment');
  app.ids['package-auto-rotate'].emit('click');
  assert.equal(app.current.rotating, true);
  assert.equal(app.ids['package-auto-rotate'].getAttribute('aria-pressed'), 'true');
  app.ids['package-reset'].emit('click');
  assert.equal(app.current.rotating, false); assert.equal(app.current.focus, 'house');
  app.ids['package-apply'].emit('click'); assert.equal(app.current.focus, 'house');
  app.leave();
  assert.equal(app.current.active, false);
  assert(!app.body.classList.contains('package-configuring'));
});

test('scrolling past the explorer releases the house for the closing invitation', () => {
  const app = interfaceHarness();
  app.enter();
  app.ids['package-auto-rotate'].emit('click');
  assert(app.current.active);
  assert(app.current.rotating);
  app.passExplorer();
  assert.equal(app.current.active, false);
  assert.equal(app.current.rotating, false);
  assert(!app.body.classList.contains('package-configuring'));
  assert(!app.ids['solar-packages'].classList.contains('configuring'));
});

test('resizing keeps an active inspection on screen without pulling visitors back from other sections', () => {
  const app=interfaceHarness();app.enter();app.packageButtons[2].emit('click');
  app.focusButtons.find(button=>button.dataset.houseFocus==='equipment').emit('click');
  app.resizeAway();
  assert.equal(app.current.active,true);
  assert.equal(app.current.focus,'equipment');
  assert.equal(app.current.transparent,true);
  assert.deepEqual(app.current.selected,[10,'electrical']);
  assert.equal(app.calls.filter(call=>call[0]==='restoreExplorer').length,1);
  app.passExplorer();app.resizeAway();
  assert.equal(app.current.active,false,'resizing beyond the explorer does not reopen it');
  assert.equal(app.calls.filter(call=>call[0]==='restoreExplorer').length,1);
  const story=interfaceHarness();story.resizeAway();
  assert(!story.calls.some(call=>call[0]==='restoreExplorer'),'story readers retain their position');
});

test('the inside view follows the selected view and remains available across package changes', () => {
  const app = interfaceHarness(); app.enter();
  app.focusButtons.find(button => button.dataset.houseFocus === 'wiring').emit('click');
  assert.equal(app.current.focus, 'wiring');
  assert.equal(app.current.transparent, true);
  assert.equal(app.ids['package-transparency'].getAttribute('aria-pressed'), 'true');
  app.packageButtons[2].emit('click');
  assert.equal(app.current.transparent, true);
  app.ids['package-transparency'].emit('click');
  assert.equal(app.current.transparent, false);
  assert.equal(app.current.focus, 'house');
  app.focusButtons.find(button => button.dataset.houseFocus === 'equipment').emit('click');
  assert.equal(app.current.transparent, true);
  app.ids['package-reset'].emit('click');
  assert.equal(app.current.transparent, false);
});

test('Open and Close are explicit accessible choices and preserve the selected package', () => {
  const app=interfaceHarness();app.enter();
  assert.equal(app.ids['package-transparency'].textContent,'Open utility room');
  assert.equal(app.ids['package-transparency'].getAttribute('aria-expanded'),'false');
  app.ids['package-transparency'].emit('click');
  assert.equal(app.current.focus,'equipment');
  assert.equal(app.current.transparent,true);
  assert.equal(app.ids['package-transparency'].textContent,'Close utility room');
  assert.equal(app.ids['package-transparency'].getAttribute('aria-expanded'),'true');
  app.packageButtons[2].emit('click');
  assert.deepEqual(app.current.selected,[10,'electrical']);
  assert.equal(app.current.focus,'equipment');
  assert.equal(app.current.transparent,true);
  app.ids['package-transparency'].emit('click');
  assert.equal(app.current.focus,'house');
  assert.equal(app.current.transparent,false);
  assert.deepEqual(app.current.selected,[10,'electrical']);
});

test('the complete utility room fits above mobile controls and beside the desktop panel', () => {
  const camera=vm.createContext({});
  vm.runInContext(between('function utilityCameraDistance(', '\nfunction Gd('),camera);
  for(const [width,height,panelEdge] of [[390,844,378],[670,612,658],[700,400,688],[720,612,338],[1147,612,390]]){
    for(const fov of [26,36]){
      const distance=camera.utilityCameraDistance(width,height,panelEdge,fov);
      const focal=height/(2*Math.tan(fov*Math.PI/360)), length=Math.hypot(1,.12);
      const mobile=width<=700, centerX=mobile?width/2:width/2+Math.min(200,width*.18);
      const centerY=height*(mobile?.28:.5);
      // Project every corner of the real room, including its front facade.
      // This detects vertical cropping even when horizontal sizing is valid.
      for(const x of [4.38,6.04])for(const y of [.45,3.22])for(const z of [-.95,3.05]){
        const depth=(distance+4.5-x+.12*(1.8+distance*.12-y))/length;
        const up=(y-1.8-.12*(x-4.5))/length;
        const px=centerX-(z-1)*focal/depth,py=centerY-up*focal/depth;
        assert(px>=(mobile?18:panelEdge+24) && px<=width-(mobile?18:24),`room clears the side controls at ${width}x${height}/${fov}`);
        assert(py>=58 && py<=(mobile?height*.48-38:height-124),`room clears the brand, disclaimer and lower controls at ${width}x${height}/${fov}: y=${py}`);
      }
    }
  }
});

test('house close-ups move continuously and can be redirected during a transition', () => {
  const flight = cameraHarness();
  const start = plain(flight.camera.position);
  const destination = new flight.Vector(11, 4, 2);
  const target = new flight.Vector(4.5, 1.7, .4);
  flight.flyTo(destination, target, 1.3);
  assert.deepEqual(plain(flight.camera.position), start, 'starting a close-up does not snap the camera');
  let previous = flight.camera.position.clone();
  for (let frame = 0; frame < 18; frame++) {
    flight.step(1 / 60);
    const movement = flight.camera.position.clone().sub(previous).length();
    assert(movement < 1, 'each rendered frame advances smoothly');
    for (const value of Object.values(flight.camera.position)) assert(Number.isFinite(value));
    previous = flight.camera.position.clone();
  }
  const redirected = plain(flight.camera.position);
  flight.flyTo(new flight.Vector(10, 14, 14), new flight.Vector(0, 6.5, 2), 1.2);
  assert.deepEqual(plain(flight.camera.position), redirected, 'changing views uses the current in-flight position');
  for (let frame = 0; frame < 73; frame++) flight.step(1 / 60);
  assert(flight.camera.position.clone().sub(new flight.Vector(10, 14, 14)).length() < 1e-8);
  assert(flight.orbit.target.clone().sub(new flight.Vector(0, 6.5, 2)).length() < 1e-8);
});

test('delayed or unavailable 3D leaves all three package details usable', () => {
  const app = interfaceHarness({ ready: false });
  assert(app.ids['package-apply'].disabled);
  app.packageButtons[2].emit('click');
  assert.match(app.ids['package-explanation'].textContent, /10 kW inverter/);
  assert.equal(app.ids['package-specs'].children.length, 8);
  app.enter(); app.connect();
  assert.deepEqual(app.current.selected, [10, 'electrical']);
  assert.equal(app.current.active, true);
  assert.equal(app.ids['package-apply'].disabled, false);
  app.window.emit('stec:house-error');
  assert(app.ids['package-apply'].disabled);
  assert.match(app.ids['package-house-status'].textContent, /unavailable.*Compare all three options/);
  app.packageButtons[0].emit('click');
  assert.match(app.ids['package-explanation'].textContent, /3 kW inverter/);
});

test('explicit explorer actions activate the scene before invoking gated engine controls', () => {
  for (const action of ['package-auto-rotate', 'package-reset', 'package-transparency', 'package-apply']) {
    const app = interfaceHarness();
    app.ids[action].emit('click');
    assert.equal(app.current.active, true, action);
    assert(app.body.classList.contains('package-configuring'), action);
  }
  const app = interfaceHarness();
  app.focusButtons.find(button => button.dataset.houseFocus === 'wiring').emit('click');
  assert.equal(app.current.active, true);
  assert.equal(app.current.focus, 'wiring');
  assert.equal(app.current.transparent, true);
});

test('graphics recovery retains the selected package and view', () => {
  const app = interfaceHarness();
  app.enter();
  app.packageButtons[2].emit('click');
  app.focusButtons.find(button => button.dataset.houseFocus === 'wiring').emit('click');
  app.window.emit('stec:house-error');
  assert.equal(app.ids['package-transparency'].disabled, true);
  app.connect();
  assert.deepEqual(app.current.selected, [10, 'electrical']);
  assert.equal(app.current.focus, 'wiring');
  assert.equal(app.current.transparent, true);
  assert.equal(app.ids['package-transparency'].disabled, false);
});
