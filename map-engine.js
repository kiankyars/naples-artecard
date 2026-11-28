const assets = new URL('./', import.meta.url);
const city = { lat: 40.8405, lon: 14.245 };
const initialZoom = 12;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const finitePoint = p => Number.isFinite(p.lat) && Number.isFinite(p.lon);
let registeredProtocols;

async function read(url, signal, type) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Map resource unavailable (${response.status}): ${url}`);
  return type === 'json' ? response.json() : response.arrayBuffer();
}

async function readTile(url, signal) {
  const data = await read(url, signal);
  const bytes = new Uint8Array(data);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return data;
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

function containsTile(rect, x, y) {
  return rect && x >= rect[0] && x <= rect[2] && y >= rect[1] && y <= rect[3];
}

function installProtocols(gl) {
  if (registeredProtocols) return registeredProtocols;
  registeredProtocols = read(new URL('cartography/bounds.json', assets), undefined, 'json').then(bounds => {
    let remoteTemplate;
    const getRemoteTemplate = () => {
      if (!remoteTemplate) {
        remoteTemplate = read('https://tiles.openfreemap.org/planet', undefined, 'json')
          .then(info => info.tiles[0])
          .catch(error => { remoteTemplate = undefined; throw error; });
      }
      return remoteTemplate;
    };
    gl.addProtocol('napoli', async ({ url }, controller) => {
      const [z, x, y] = url.slice('napoli://'.length).split('/').map(Number);
      const rect = bounds[z];
      const isLocal = containsTile(rect, x, y);
      const tile = isLocal
        ? new URL(`cartography/tiles/${z}/${x}/${y}.pbf`, assets)
        : (await getRemoteTemplate()).replace('{z}', z).replace('{x}', x).replace('{y}', y);
      return { data: await readTile(tile, controller.signal) };
    });
    const glyphRanges = new Set([0, 256, 512, 768, 1024, 8192, 8448]);
    gl.addProtocol('napolifont', async ({ url }, controller) => {
      const range = url.slice(url.lastIndexOf('/') + 1);
      const start = Number(range.split('-')[0]);
      const glyph = glyphRanges.has(start)
        ? new URL(`cartography/fonts/${range}.pbf`, assets)
        : `https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/${range}.pbf`;
      return { data: await read(glyph, controller.signal) };
    });
  });
  return registeredProtocols;
}

function detailOffset(host) {
  const detail = document.getElementById('detail');
  if (!detail || detail.hidden) return [0, 0];
  const map = host.getBoundingClientRect();
  const panel = detail.getBoundingClientRect();
  const above = Math.max(0, Math.min(map.height, panel.top - map.top));
  const beside = Math.max(0, Math.min(map.width, map.right - panel.right));
  if (beside > 110 && beside / map.width > above / map.height) {
    return [(map.width - beside) / 2, 0];
  }
  return [0, (above - map.height) / 2];
}

function edgePadding(host, supplied) {
  const margin = Math.min(48, Math.max(20, Math.round(host.clientWidth / 17)));
  if (typeof supplied === 'number') return { left: supplied, right: supplied, top: supplied, bottom: supplied };
  return { left: margin, right: margin + 10, top: margin + 9, bottom: margin + 8, ...supplied };
}

function observeSize(host, resize) {
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  return () => observer.disconnect();
}

async function vectorMap(host, onMove, onMapClick, onNote) {
  const gl = window.maplibregl;
  if (!gl) throw new Error('The vector map renderer is unavailable');
  const [style] = await Promise.all([
    read(new URL('cartography/style.json', assets), undefined, 'json'),
    installProtocols(gl)
  ]);
  const map = new gl.Map({
    container: host, style, center: [city.lon, city.lat], zoom: initialZoom,
    minZoom: 3, maxZoom: 19, maxPitch: 0, dragRotate: false, pitchWithRotate: false,
    touchPitch: false, renderWorldCopies: false, attributionControl: false,
    canvasContextAttributes: { antialias: false }
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  const duration = ms => reducedMotion() ? 0 : ms;
  map.on('move', onMove);
  map.on('resize', onMove);
  map.on('click', e => onMapClick(e.lngLat.lat, e.lngLat.lng));
  let reported = false;
  map.on('error', e => {
    if (reported || e.error?.name === 'AbortError') return;
    reported = true;
    onNote('Some map detail could not be loaded. The place markers and directory are still available.');
  });
  const stopObserving = observeSize(host, () => map.resize());
  const ready = new Promise(resolve => map.once('load', resolve));
  const adapter = {
    ready,
    project(lat, lon) {
      const { x, y } = map.project([lon, lat]);
      return [x, y];
    },
    focus(lat, lon, zoom) {
      if (!finitePoint({ lat, lon })) return;
      map.easeTo({ center: [lon, lat], zoom: zoom ?? Math.max(map.getZoom(), 15), offset: detailOffset(host), duration: duration(350) });
    },
    fit(points, opts = {}) {
      const places = points.filter(finitePoint);
      if (!places.length) return;
      const bounds = new gl.LngLatBounds();
      places.forEach(p => bounds.extend([p.lon, p.lat]));
      const maxZoom = opts.maxZoom ?? (places.length === 1 ? 15 : 16);
      map.fitBounds(bounds, {
        padding: edgePadding(host, opts.padding), maxZoom, linear: true, retainPadding: false,
        duration: opts.animate === false ? 0 : duration(opts.duration ?? 360)
      });
    },
    zoomBy(delta) { map.easeTo({ zoom: map.getZoom() + delta, duration: duration(160) }); },
    getZoom() { return map.getZoom(); },
    remove() { stopObserving(); map.remove(); }
  };
  return adapter;
}

let leafletLoader;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!leafletLoader) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = new URL('vendor/leaflet/leaflet.css', assets);
    const script = document.createElement('script');
    script.src = new URL('vendor/leaflet/leaflet.js', assets);
    const loaded = el => new Promise((resolve, reject) => {
      el.onload = resolve;
      el.onerror = () => reject(new Error('Unable to load the fallback map renderer'));
      document.head.append(el);
    });
    leafletLoader = Promise.all([loaded(css), loaded(script)]).then(() => window.L);
  }
  return leafletLoader;
}

async function rasterMap(host, onMove, onMapClick, onNote) {
  const [L, coverage] = await Promise.all([
    loadLeaflet(),
    read(new URL('cartography/bounds.json', assets), undefined, 'json').catch(() => ({}))
  ]);
  host.replaceChildren();
  host.classList.remove('maplibregl-map');
  const map = L.map(host, {
    zoomControl: false, attributionControl: false, zoomAnimation: false,
    fadeAnimation: false, markerZoomAnimation: false, zoomSnap: 0,
    minZoom: 4, maxZoom: 20
  }).setView([city.lat, city.lon], initialZoom + 1);
  // Every regional image contains four of Leaflet's 256px tile quadrants.
  function overviewTile({ x, y, z }) {
    const level = z - 1;
    const column = Math.floor(x / 2);
    const row = Math.floor(y / 2);
    if (level < 5 || level > 9 || !containsTile(coverage[level], column, row)) return null;
    return new URL(`cartography/overview/${level}/${column}/${row}.webp`, assets).href;
  }
  const RegionalTiles = L.TileLayer.extend({
    getTileUrl(coords) {
      return overviewTile(coords) ?? L.TileLayer.prototype.getTileUrl.call(this, coords);
    },
    createTile(coords, done) {
      const image = L.TileLayer.prototype.createTile.call(this, coords, done);
      if (overviewTile(coords)) {
        image.classList.add('regional-overview-tile');
        image.style.mixBlendMode = 'normal';
        image.style.objectFit = 'none';
        image.style.objectPosition = `${coords.x % 2 ? '100%' : '0%'} ${coords.y % 2 ? '100%' : '0%'}`;
      }
      return image;
    },
    _initTile(image) {
      L.TileLayer.prototype._initTile.call(this, image);
      // Fractional zoom can leave a hairline between neighboring DOM images.
      if (image.classList.contains('regional-overview-tile')) {
        image.style.width = '257px';
        image.style.height = '257px';
      }
    }
  });
  const tiles = new RegionalTiles('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxNativeZoom: 19, maxZoom: 20, crossOrigin: true,
    attribution: '<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>'
  });
  // Let the directory apply its initial fit before requesting visible tiles.
  let attachTiles;
  const ready = new Promise(resolve => {
    attachTiles = requestAnimationFrame(() => { tiles.addTo(map); resolve(); });
  });
  const attribution = host.parentElement.querySelector('.attribution');
  if (attribution) attribution.innerHTML = tiles.options.attribution;
  else L.control.attribution({ prefix: false }).addTo(map);
  let reported = false;
  tiles.on('tileerror', () => {
    if (reported) return;
    reported = true;
    onNote('The street map needs an internet connection. You can still use the place markers and directory.');
  });
  map.on('move zoom resize', onMove);
  map.on('click', e => onMapClick(e.latlng.lat, e.latlng.lng));
  const stopObserving = observeSize(host, () => map.invalidateSize({ pan: false }));
  // Leaflet uses 256-pixel tiles; the vector renderer uses 512. Keep one public zoom scale.
  return {
    ready,
    project(lat, lon) {
      const { x, y } = map.latLngToContainerPoint([lat, lon]);
      return [x, y];
    },
    focus(lat, lon, zoom) {
      if (!finitePoint({ lat, lon })) return;
      const level = Math.min(20, Math.max(4, (zoom ?? Math.max(this.getZoom(), 15)) + 1));
      const point = map.project([lat, lon], level).subtract(L.point(detailOffset(host)));
      map.setView(map.unproject(point, level), level, { animate: false });
    },
    fit(points, opts = {}) {
      const places = points.filter(finitePoint);
      if (!places.length) return;
      const pad = edgePadding(host, opts.padding);
      map.fitBounds(places.map(p => [p.lat, p.lon]), {
        maxZoom: (opts.maxZoom ?? (places.length === 1 ? 15 : 16)) + 1, animate: false,
        paddingTopLeft: [pad.left, pad.top], paddingBottomRight: [pad.right, pad.bottom]
      });
    },
    zoomBy(delta) { map.setZoom(map.getZoom() + delta, { animate: false }); },
    getZoom() { return map.getZoom() - 1; },
    remove() { cancelAnimationFrame(attachTiles); stopObserving(); map.remove(); }
  };
}

export async function createMap(onMove = () => {}, onMapClick = () => {}, onNote = () => {}) {
  const host = document.getElementById('map');
  host.style.zIndex = '0';
  try {
    return await vectorMap(host, onMove, onMapClick, onNote);
  } catch {
    return rasterMap(host, onMove, onMapClick, onNote);
  }
}
