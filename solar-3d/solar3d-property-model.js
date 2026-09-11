// Solar Digital Twin — shared property model (representative massing, materials, site dressing).
//
// Extracted out of solar3d-scene01.js (Scene 02 Context Card implementation) so Scene 02 can
// render the SAME representative property Scene 01 already established, instead of duplicating
// the whole builder or building an unrelated model. This file is a pure, side-effect-free
// geometry/material factory — it never reads application state, never subscribes to the state
// adapter, and never mounts itself into the DOM. Every byte of the geometry/material code below is
// unchanged from Scene 01; only its location moved and buildPropertyScene() gained one optional,
// backward-compatible `opts` parameter (see its own comment) so a second scene can reuse it
// without inheriting Scene 01's location-marker/pin concern, which is not meaningful outside the
// Client Information step.
(function () {
  'use strict';

  // Subtle canvas-noise "grain" texture — the single biggest lever against a flat/illustrative
  // look: real plaster, membrane roofing, and concrete all carry faint tonal variation that a
  // single flat MeshStandardMaterial color never will, no matter how the lighting is tuned. Cheap
  // (one small canvas, reused via one shared texture per material) — no external file loading.
  function buildGrainTexture(THREE, baseColor, grainColor, grainCount, repeatX, repeatY) {
    var size = 128;
    var c = document.createElement('canvas');
    c.width = size; c.height = size;
    var ctx = c.getContext('2d');
    ctx.fillStyle = baseColor;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = grainColor;
    for (var i = 0; i < grainCount; i++) {
      var x = Math.random() * size, y = Math.random() * size;
      var r = 0.4 + Math.random() * 0.9;
      ctx.globalAlpha = 0.05 + Math.random() * 0.12;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    return tex;
  }

  function buildGridTexture(THREE) {
    var size = 256;
    var c = document.createElement('canvas');
    c.width = size; c.height = size;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#F1EEE6';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(22,35,47,0.05)';
    ctx.lineWidth = 1;
    var step = size / 8;
    for (var i = 0; i <= size; i += step) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
    }
    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 4);
    return tex;
  }

  // Soft radial-gradient contact shadow — a hard-edged flat circle is one of the clearest
  // "illustration" tells; a falloff-edged one reads as an actual soft shadow.
  function buildSoftShadowTexture(THREE) {
    var size = 256;
    var c = document.createElement('canvas');
    c.width = size; c.height = size;
    var ctx = c.getContext('2d');
    var grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(11,27,43,0.32)');
    grad.addColorStop(0.6, 'rgba(11,27,43,0.16)');
    grad.addColorStop(1, 'rgba(11,27,43,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    return new THREE.CanvasTexture(c);
  }

  // A simple, geometrically correct gable roof: a 2D house-gable profile (two sloped planes
  // meeting at a ridge) extruded along the depth axis. This replaces a 4-sided cone, which
  // converges to a single POINT — geometrically wrong for a rectangular footprint (real hip/gable
  // roofs on a rectangular building meet at a RIDGE LINE, not a point) and one of the clearest
  // "toy/illustration" tells in the previous version.
  function buildGableRoof(THREE, mat, width, depth, overhang, pitchHeight, thickness) {
    var hw = width / 2 + overhang;
    var shape = new THREE.Shape();
    shape.moveTo(-hw, 0);
    shape.lineTo(hw, 0);
    shape.lineTo(hw - thickness * 1.4, thickness);
    shape.lineTo(0, pitchHeight - thickness * 0.4);
    shape.lineTo(-hw + thickness * 1.4, thickness);
    shape.lineTo(-hw, 0);
    var geo = new THREE.ExtrudeGeometry(shape, { depth: depth + overhang * 2, bevelEnabled: false, curveSegments: 1 });
    geo.translate(0, 0, -(depth + overhang * 2) / 2);
    return new THREE.Mesh(geo, mat);
  }

  // A mono-pitch (lean-to) roof for the secondary wing — one low edge, one high edge, with visible
  // thickness — reads as a real, slightly different roof than the main gable rather than a
  // repeated identical shape.
  function buildMonoRoof(THREE, mat, width, depth, overhang, lowH, highH, thickness) {
    var hw = width / 2 + overhang;
    var shape = new THREE.Shape();
    shape.moveTo(-hw, lowH);
    shape.lineTo(hw, highH);
    shape.lineTo(hw, highH + thickness);
    shape.lineTo(-hw, lowH + thickness);
    shape.lineTo(-hw, lowH);
    var geo = new THREE.ExtrudeGeometry(shape, { depth: depth + overhang * 2, bevelEnabled: false, curveSegments: 1 });
    geo.translate(0, 0, -(depth + overhang * 2) / 2);
    return new THREE.Mesh(geo, mat);
  }

  // Windows/doors as a recessed opening (a proud frame + a glass/door panel set slightly back),
  // not a flat decal on the wall surface — the depth is what reads as "real" rather than "drawn"
  // once the camera sweeps past dead-on. Adds a thin mullion (cross-bar) and a sill ledge below
  // each opening.
  function addWindows(THREE, group, glassMat, frameMat, faceZ, count, spanX, y, width, height) {
    var startX = -spanX / 2 + spanX / (count * 2);
    for (var i = 0; i < count; i++) {
      var cx = startX + i * (spanX / count);
      var frame = new THREE.Mesh(new THREE.BoxGeometry(width + 0.07, height + 0.07, 0.035), frameMat);
      frame.position.set(cx, y, faceZ + 0.006);
      group.add(frame);
      var glass = new THREE.Mesh(new THREE.PlaneGeometry(width, height), glassMat);
      glass.position.set(cx, y, faceZ - 0.012);
      group.add(glass);
      if (height > 0.3) {
        var mullion = new THREE.Mesh(new THREE.BoxGeometry(0.022, height, 0.02), frameMat);
        mullion.position.set(cx, y, faceZ + 0.004);
        group.add(mullion);
      }
      var sill = new THREE.Mesh(new THREE.BoxGeometry(width + 0.12, 0.03, 0.06), frameMat);
      sill.position.set(cx, y - height / 2 - 0.04, faceZ + 0.015);
      group.add(sill);
    }
  }

  function addDoor(THREE, group, doorMat, frameMat, x, faceZ, width, height, baseY) {
    var frame = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, height + 0.06, 0.05), frameMat);
    frame.position.set(x, baseY + height / 2, faceZ + 0.01);
    group.add(frame);
    var door = new THREE.Mesh(new THREE.BoxGeometry(width, height - 0.03, 0.035), doorMat);
    door.position.set(x, baseY + (height - 0.03) / 2, faceZ - 0.006);
    group.add(door);
  }

  function buildResidentialMassing(THREE, wallMat, plinthMat, roofMat, fasciaMat, glassMat, doorMat) {
    var group = new THREE.Group();

    var plinth = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.16, 2.15), plinthMat);
    plinth.position.y = 0.08;
    group.add(plinth);

    var body = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.32, 1.7), wallMat);
    body.position.y = 0.16 + 1.32 / 2;
    group.add(body);

    // Secondary volume — a lower attached wing (garage/entry), giving the massing a second read
    // instead of one plain box.
    var wing = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.98, 1.35), wallMat);
    wing.position.set(-1.35, 0.16 + 0.98 / 2, -0.05);
    group.add(wing);

    // Gable-front main roof — ridge runs along depth (Z), so the front facade (where the windows
    // and door are) shows the triangular gable end above the flat wall line, a common and
    // instantly-readable residential silhouette.
    var wallTop = 0.16 + 1.32;
    var roofPitch = 0.68, roofThickness = 0.08;
    var roof = buildGableRoof(THREE, roofMat, 2.3, 1.7, 0.24, roofPitch, roofThickness);
    roof.position.y = wallTop;
    group.add(roof);
    var fasciaLen = 1.7 + 0.48;
    var fasciaL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.07, fasciaLen), fasciaMat);
    fasciaL.position.set(-(2.3 / 2 + 0.24), wallTop + 0.035, 0);
    group.add(fasciaL);
    var fasciaR = fasciaL.clone(); fasciaR.position.x = 2.3 / 2 + 0.24; group.add(fasciaR);

    // Mono-pitch wing roof — deliberately a different, simpler roof form than the main gable.
    // Slopes across the wing's 1.05-wide face, ridge-run along its 1.35 depth, matching the
    // wing's own box footprint 1:1 (no extra rotation, which would mismatch the overhang).
    var wingTop = 0.16 + 0.98;
    var wingRoof = buildMonoRoof(THREE, roofMat, 1.05, 1.35, 0.16, 0, 0.34, 0.055);
    wingRoof.position.set(-1.35, wingTop, -0.05);
    group.add(wingRoof);

    addWindows(THREE, group, glassMat, fasciaMat, 1.7 / 2 + 0.01, 2, 2.3, 0.16 + 0.82, 0.4, 0.46);
    addDoor(THREE, group, doorMat, fasciaMat, 0.75, 1.7 / 2 + 0.01, 0.4, 0.78, 0.16);

    return { group: group, roofPeakY: wallTop + roofPitch, footprintX: 2.3, footprintZ: 1.7 };
  }

  function buildCommercialMassing(THREE, wallMat, plinthMat, roofMat, fasciaMat, glassMat, doorMat) {
    var group = new THREE.Group();

    var plinth = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.16, 2.05), plinthMat);
    plinth.position.y = 0.08;
    group.add(plinth);

    // Wide, low-rise main volume. This ONE massing stands in for the app's single "Commercial
    // and Industrial" property type — never split into separate commercial/industrial models or
    // a third property-type value; see the state.customer.propertyType check above.
    var body = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.95, 1.85), wallMat);
    body.position.y = 0.16 + 0.95 / 2;
    group.add(body);

    // Taller entry/office wing — a common low-rise commercial cue against a lower warehouse mass.
    var wing = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.25, 0.95), wallMat);
    wing.position.set(-1.55, 0.16 + 1.25 / 2, 0.35);
    group.add(wing);

    var wallTop = 0.16 + 0.95;
    // Flat/low-slope roof with a parapet rim and a lighter coping cap — a real, common detail on
    // low-rise commercial roofs, and a cheap way to avoid a single flat dark slab reading as toy.
    var roofSlab = new THREE.Mesh(new THREE.BoxGeometry(3.2 + 0.2, 0.1, 1.85 + 0.2), roofMat);
    roofSlab.position.y = wallTop + 0.05;
    group.add(roofSlab);
    var parapetH = 0.14, parapetT = 0.06;
    var pW = 3.2 + 0.2, pD = 1.85 + 0.2;
    var copingMat = new THREE.MeshStandardMaterial({ color: 0x6B7784, roughness: 0.45, metalness: 0.3 });
    function addParapetSide(sx, sz, w, d) {
      var wall = new THREE.Mesh(new THREE.BoxGeometry(w, parapetH, d), fasciaMat);
      wall.position.set(sx, wallTop + 0.1 + parapetH / 2, sz);
      group.add(wall);
      var cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, 0.025, d + 0.02), copingMat);
      cap.position.set(sx, wallTop + 0.1 + parapetH + 0.0125, sz);
      group.add(cap);
    }
    addParapetSide(0, pD / 2 - parapetT / 2, pW, parapetT);
    addParapetSide(0, -(pD / 2 - parapetT / 2), pW, parapetT);
    addParapetSide(pW / 2 - parapetT / 2, 0, parapetT, pD);
    addParapetSide(-(pW / 2 - parapetT / 2), 0, parapetT, pD);

    var wingTop = 0.16 + 1.25;
    var wingSlab = new THREE.Mesh(new THREE.BoxGeometry(0.95 + 0.16, 0.08, 0.95 + 0.16), roofMat);
    wingSlab.position.set(-1.55, wingTop + 0.04, 0.35);
    group.add(wingSlab);

    // Horizontal ribbon glazing — a commercial cue, distinct from residential punched windows.
    addWindows(THREE, group, glassMat, fasciaMat, 1.85 / 2 + 0.01, 4, 3.0, 0.16 + 0.62, 0.52, 0.28);
    addDoor(THREE, group, doorMat, fasciaMat, 0.9, 1.85 / 2 + 0.01, 0.85, 0.64, 0.16);

    // Subtle service/loading-side cue on the opposite side face from the wing — a single wide
    // panel, not a full loading-dock assembly. Keeps this ONE combined massing neutral enough to
    // read as either commercial or light-industrial, per the correction: still one property type,
    // one model, no new state.
    var serviceFrame = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.68, 1.3), fasciaMat);
    serviceFrame.position.set(3.2 / 2 + 0.02, 0.16 + 0.36, -0.25);
    group.add(serviceFrame);
    var servicePanel = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.6, 1.2), doorMat);
    servicePanel.position.set(3.2 / 2 + 0.01, 0.16 + 0.32, -0.25);
    group.add(servicePanel);

    return { group: group, roofPeakY: wallTop + 0.1 + parapetH + 0.025, footprintX: 3.4, footprintZ: 2.05 };
  }

  // Static gradient sky — a small vertical-gradient canvas applied as the scene background, instead
  // of a flat solid color, so there's atmospheric depth behind the building. No shader, no fog, no
  // animated cloud sprites — those would need a per-frame update even when the scene is otherwise
  // idle; a single static texture costs nothing extra per frame.
  function buildSkyTexture(THREE) {
    var w = 8, h = 128;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    var grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#CFE0EE');
    grad.addColorStop(0.55, '#E9EEF1');
    grad.addColorStop(1, '#FAF8F3');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    return new THREE.CanvasTexture(c);
  }

  // buildPropertyScene(THREE, propertyType, opts) — the single shared entry point.
  //
  // opts.includeMarker (default true): Scene 01 shows a small representative location-pin marker
  // near the building and reacts to it (a settle animation once locationLat/Lng become set). That
  // marker/pin concept is specific to the Client Information step's own "has a location been
  // confirmed" story; it has no meaning in Scene 02 (Energy Profile), which has no location-status
  // logic driving it. Rather than leave an inert, never-animating pin sitting in Scene 02's version
  // of the same property, Scene 02 passes { includeMarker: false } to omit it — every other site
  // element (ground, boundary line, landscape block, path) is identical in both scenes, which is
  // what actually carries the "same property" read.
  function buildPropertyScene(THREE, propertyType, opts) {
    var includeMarker = !opts || opts.includeMarker !== false;
    var sc = new THREE.Scene();
    sc.background = buildSkyTexture(THREE);

    // Three-light rig for readable light/mid/shadow sides without real shadow maps: a warm key
    // sun, a soft sky/ground hemisphere fill, and a low-intensity cool-neutral fill from the
    // opposite side so the shadow-facing wall reads as a midtone rather than going flat/black.
    sc.add(new THREE.HemisphereLight(0xFFF7E8, 0xD3CBB8, 0.5));
    var sun = new THREE.DirectionalLight(0xFFEACB, 1.55);
    sun.position.set(5, 4.5, 2.5);
    sc.add(sun);
    var fill = new THREE.DirectionalLight(0xC3D2DE, 0.22);
    fill.position.set(-5, 3, -4);
    sc.add(fill);

    var ground = new THREE.Mesh(
      new THREE.PlaneGeometry(11, 8.5),
      new THREE.MeshStandardMaterial({ color: 0xF0EDE5, roughness: 1, metalness: 0, map: buildGridTexture(THREE) })
    );
    ground.rotation.x = -Math.PI / 2;
    sc.add(ground);

    var isCommercial = propertyType === 'Commercial and Industrial';

    // Subtle grain on the two largest, flattest surfaces (walls, roof) — the single biggest
    // "stops looking hand-drawn" lever; everything else (frame/door/glass) stays a small enough
    // surface that a flat color already reads fine and doesn't need its own texture.
    var wallGrain = buildGrainTexture(THREE, '#EFEAE0', '#C9C2B0', 260, 3, 2);
    var roofGrain = buildGrainTexture(THREE, '#16232F', '#0B1520', 200, 4, 3);
    var wallMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: wallGrain, roughness: 0.86, metalness: 0.015 });
    var plinthMat = new THREE.MeshStandardMaterial({ color: 0xD9D2C2, roughness: 0.92, metalness: 0.02 });
    // Roof finish differs by variant, matching how real roofing differs: a matte residential
    // shingle/tile surface (low metalness) vs. a more reflective commercial/light-industrial
    // sheet-metal roof (higher metalness, lower roughness) — same grain texture, different finish.
    var roofMat = isCommercial
      ? new THREE.MeshStandardMaterial({ color: 0xffffff, map: roofGrain, roughness: 0.38, metalness: 0.45 })
      : new THREE.MeshStandardMaterial({ color: 0xffffff, map: roofGrain, roughness: 0.62, metalness: 0.06 });
    var fasciaMat = new THREE.MeshStandardMaterial({ color: 0x3A4756, roughness: 0.45, metalness: 0.3 });
    var glassMat = new THREE.MeshStandardMaterial({ color: 0x9FB6C7, roughness: 0.08, metalness: 0.4 });
    var doorMat = new THREE.MeshStandardMaterial({ color: 0x2C3844, roughness: 0.55, metalness: 0.15 });

    var built = isCommercial
      ? buildCommercialMassing(THREE, wallMat, plinthMat, roofMat, fasciaMat, glassMat, doorMat)
      : buildResidentialMassing(THREE, wallMat, plinthMat, roofMat, fasciaMat, glassMat, doorMat);
    var propGroup = built.group;
    sc.add(propGroup);

    // Contact shadow — a soft radial-gradient falloff matched to the footprint, not a hard-edged
    // flat circle (one of the clearest "illustration" tells at close range).
    var contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ map: buildSoftShadowTexture(THREE), transparent: true, depthWrite: false })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.scale.set(built.footprintX / 2 + 0.5, built.footprintZ / 2 + 0.5, 1);
    contactShadow.position.y = 0.004;
    sc.add(contactShadow);

    // Faint property-boundary cue — a thin rectangular outline, well outside the footprint.
    var boundaryPts = [];
    var bw = built.footprintX / 2 + 1.4, bd = built.footprintZ / 2 + 1.1;
    var corners = [[-bw, -bd], [bw, -bd], [bw, bd], [-bw, bd], [-bw, -bd]];
    for (var ci = 0; ci < corners.length; ci++) boundaryPts.push(new THREE.Vector3(corners[ci][0], 0.006, corners[ci][1]));
    var boundaryGeo = new THREE.BufferGeometry().setFromPoints(boundaryPts);
    var boundary = new THREE.Line(boundaryGeo, new THREE.LineBasicMaterial({ color: 0x16232F, transparent: true, opacity: 0.10 }));
    sc.add(boundary);

    // Two minimal abstract site elements — a low landscape/planting block and a short path —
    // deliberately understated so the site reads as architectural, not a product turntable.
    var landscapeMat = new THREE.MeshStandardMaterial({ color: 0xC9BFA8, roughness: 0.95, metalness: 0 });
    var landscape = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.4), landscapeMat);
    landscape.position.set(built.footprintX / 2 + 0.55, 0.06, built.footprintZ / 2 - 0.1);
    sc.add(landscape);

    var pathMat = new THREE.MeshStandardMaterial({ color: 0xDDD7C9, roughness: 0.95, metalness: 0 });
    var path = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 1.3), pathMat);
    path.rotation.x = -Math.PI / 2;
    path.position.set(0.6, 0.005, built.footprintZ / 2 + 0.75);
    sc.add(path);

    var marker = null;
    if (includeMarker) {
      // Property marker — a fixed, representative point near the building. Its presence/animation
      // reacts to WHETHER a location is confirmed (Scene 01 only); its position never reflects
      // real coordinates.
      marker = new THREE.Group();
      marker.position.set(built.footprintX / 2 + 0.55, 0, -(built.footprintZ / 2 - 0.15));
      var pin = new THREE.Mesh(
        new THREE.ConeGeometry(0.1, 0.3, 14),
        new THREE.MeshStandardMaterial({ color: 0xE3A73B, roughness: 0.3, metalness: 0.25 })
      );
      pin.rotation.x = Math.PI;
      pin.position.y = 0.3;
      marker.add(pin);
      var pinBase = new THREE.Mesh(
        new THREE.SphereGeometry(0.045, 14, 14),
        new THREE.MeshStandardMaterial({ color: 0xE3A73B, roughness: 0.3, metalness: 0.25 })
      );
      pinBase.position.y = 0.15;
      marker.add(pinBase);
      sc.add(marker);
    }

    var roofAnchor = new THREE.Vector3(0, built.roofPeakY, 0);
    return {
      scene: sc, propertyGroup: propGroup, markerGroup: marker, roofAnchor: roofAnchor,
      footprintX: built.footprintX, footprintZ: built.footprintZ, isCommercial: isCommercial
    };
  }

  // buildSoftShadowTexture is also exported (not just used internally) so Scene 02's own,
  // Scene-02-exclusive site props (utility pole, meter) can ground themselves with the identical
  // soft-falloff contact shadow technique the property itself uses, without duplicating the
  // canvas-gradient code or exporting anything that lets Scene 02 alter Scene 01's own geometry.
  window.Solar3DPropertyModel = { buildPropertyScene: buildPropertyScene, buildSoftShadowTexture: buildSoftShadowTexture };
})();
