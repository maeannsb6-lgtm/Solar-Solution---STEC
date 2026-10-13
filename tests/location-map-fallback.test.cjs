const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'app.html'), 'utf8');
const code = html.match(/<script type="text\/x-dc" data-dc-script>([\s\S]*?)<\/script>/)[1];

function locationApp() {
  const events = {};
  const windowEvents = {};
  const mapElement = {};
  const addressClasses = new Set(['pac-target-input', 'gm-err-autocomplete']);
  const addressInput = {
    disabled: true,
    placeholder: 'Oops! Something went wrong.',
    classList: {
      contains: name => addressClasses.has(name),
      remove: (...names) => names.forEach(name => addressClasses.delete(name)),
    },
    style: { removeProperty() {} },
  };
  const map = {
    setView(center, zoom) { this.center = center; this.zoom = zoom; return this; },
    on(name, handler) { events[name] = handler; return this; },
    remove() {},
  };
  const marker = {
    on(name, handler) { events['marker:' + name] = handler; return this; },
    addTo() { return this; },
    setLatLng(position) { this.position = position; return this; },
    getLatLng() { return this.position; },
  };
  const L = {
    map() { return map; },
    tileLayer() { return { addTo() {} }; },
    marker(position) { marker.position = { lat: position[0], lng: position[1] }; return marker; },
  };
  class DCLogic {
    setState(update) {
      this.state = { ...this.state, ...(typeof update === 'function' ? update(this.state) : update) };
    }
  }
  const window = { L, addEventListener(name, handler) { windowEvents[name] = handler; } };
  const document = { getElementById: id => id === 'stec-location-fallback-map' ? mapElement : id === 'stec-location-search' ? addressInput : null };
  const context = { DCLogic, L, window, document, console, setTimeout, clearTimeout };
  vm.runInNewContext(code + '\nglobalThis.App = Component;', context);
  return { app: new context.App({}), map, marker, events, window, windowEvents, addressInput };
}

test('location pin remains draggable and saves coordinates without an authorized Google map', async () => {
  const { app, map, marker, events } = locationApp();
  app.initGoogleMaps();
  await app._fallbackLoadPromise;
  await Promise.resolve();
  assert.equal(app.state.fallbackMapAvailable, true);
  app.mountFallbackLocationMap();

  events.click({ latlng: { lat: 14.581394, lng: 121.061020 } });
  assert.equal(app.state.customer.locationLat, 14.581394);
  assert.equal(app.state.customer.locationLng, 121.061020);

  marker.position = { lat: 14.582, lng: 121.062 };
  events['marker:dragend']();
  assert.equal(app.state.customer.locationLat, 14.582);
  assert.equal(app.state.customer.locationLng, 121.062);
  assert.equal(map.zoom, 11);
});

test('saved coordinates position the fallback pin on load', async () => {
  const { app, map, marker } = locationApp();
  app.state.customer.locationLat = 14.581394;
  app.state.customer.locationLng = 121.061020;
  app.initGoogleMaps();
  await app._fallbackLoadPromise;
  await Promise.resolve();
  app.mountFallbackLocationMap();
  assert.deepEqual(Array.from(map.center), [14.581394, 121.061020]);
  assert.equal(map.zoom, 18);
  assert.equal(marker.position.lat, 14.581394);
  assert.equal(marker.position.lng, 121.061020);
});

test('a Google authorization failure switches to the interactive pin', async () => {
  const { app, window, windowEvents, addressInput } = locationApp();
  window.STECMaps = { load: async () => true, hasAuthFailed: () => false };
  app.initGoogleMaps();
  await Promise.resolve();
  assert.equal(app.state.mapsAvailable, true);

  windowEvents['stec-maps-auth-failure']();
  await app._fallbackLoadPromise;
  await Promise.resolve();
  assert.equal(app.state.mapsAvailable, false);
  assert.equal(app.state.fallbackMapAvailable, true);
  assert.equal(app.state.mapsLoading, false);
  app.restoreManualLocationInput();
  assert.equal(addressInput.disabled, false);
  assert.equal(addressInput.placeholder, 'Quezon City, Philippines');
  assert.equal(addressInput.classList.contains('gm-err-autocomplete'), false);
});
