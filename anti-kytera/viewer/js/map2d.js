// The 2D map (OpenLayers), as in v1s -- same view carry-over to and from the
// globe -- but the picture is not OpenStreetMap: it is the same display the
// globe shows (標準 photo or an Anti-KyTerra stage), drawn per pixel in Web
// Mercator by a callback, so 2D and 3D show the same conditions.
// The square Web Mercator world reaches |lat| 85.05; the centre may go up to
// its edge (constrainOnlyCenter), and beyond it the shader paints black. The
// map wraps sideways for ever (the shader takes longitude modulo 360) and
// never repeats vertically.
const HALF = 20037508.342789244;
const MAX_PIXELS = 4.2e6;   // cap on one rendered frame (a Pixel 7a screen at ratio 2 is ~3.9e6)

export function initMap2D(targetId, draw) {
  const source = new ol.source.ImageCanvas({
    ratio: 1,
    canvasFunction: (extent, resolution, pixelRatio, size) => {
      let [w, h] = size.map(Math.round);
      const k = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
      w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
      return draw(extent, w, h);
    },
  });
  const graticuleSource = new ol.source.Vector();
  const graticuleLayer = new ol.layer.Vector({ source: graticuleSource });
  const map = new ol.Map({
    target: targetId,
    layers: [new ol.layer.Image({ source }), graticuleLayer],
    view: new ol.View({ center: [0, 0], zoom: 2, minZoom: 0.5, maxZoom: 11,
      extent: [-1e12, -HALF, 1e12, HALF], constrainOnlyCenter: true, smoothExtentConstraint: false }),
    controls: ol.control.defaults.defaults({ rotate: false, attribution: false }),
  });
  // Keep the centre's x near the first world copy after long sideways drags
  // (the picture is identical one world width away, so nothing visibly moves).
  map.on("moveend", () => {
    const v = map.getView(), c = v.getCenter();
    if (c && Math.abs(c[0]) > 3 * HALF) v.setCenter([((c[0] + HALF) % (2 * HALF) + 2 * HALF) % (2 * HALF) - HALF, c[1]]);
  });

  function getView() {
    const view = map.getView();
    const [lng, lat] = ol.proj.toLonLat(view.getCenter());
    return { lng: ((lng + 540) % 360) - 180, lat, zoom: view.getZoom() };
  }
  function setView({ lng, lat, zoom }) {
    const view = map.getView();
    view.setCenter(ol.proj.fromLonLat([lng, Math.max(-85.0511, Math.min(85.0511, lat))]));
    view.setZoom(zoom);
  }

  // Graticule: the same four states and colours as the globe's.
  let gMode = "off", gColor = "#000000", gStep = 0;
  function buildGraticule() {
    graticuleSource.clear();
    if (gMode === "off") return;
    const step = map.getView().getZoom() >= 4 ? 10 : 30;
    gStep = step;
    const feats = [];
    if (gMode === "parallels" || gMode === "both") {
      for (let lat = -90 + step; lat < 90; lat += step) {
        if (Math.abs(lat) > 85) continue;
        feats.push(new ol.Feature(new ol.geom.LineString([[-540, lat], [540, lat]].map((p) => ol.proj.fromLonLat(p)))));
      }
    }
    if (gMode === "meridians" || gMode === "both") {
      for (let lng = -540; lng <= 540; lng += step) {
        feats.push(new ol.Feature(new ol.geom.LineString([[lng, -85], [lng, 85]].map((p) => ol.proj.fromLonLat(p)))));
      }
    }
    graticuleSource.addFeatures(feats);
  }
  function applyGraticuleStyle() {
    const rgb = gColor === "#ffffff" ? "255,255,255" : "0,0,0";
    graticuleLayer.setStyle(new ol.style.Style({ stroke: new ol.style.Stroke({ color: `rgba(${rgb},0.55)`, width: 1 }) }));
  }
  applyGraticuleStyle();
  map.getView().on("change:resolution", () => {
    if (gMode !== "off" && (map.getView().getZoom() >= 4 ? 10 : 30) !== gStep) buildGraticule();
  });
  function setGraticule(mode) { gMode = mode; buildGraticule(); }
  function setGraticuleColor(hex) { gColor = hex; applyGraticuleStyle(); }

  // For the scale bar: the centre and OpenLayers' units per pixel there.
  function getScaleInfo() {
    const view = map.getView();
    const [lng, lat] = ol.proj.toLonLat(view.getCenter());
    return { lng: ((lng + 540) % 360) - 180, lat, resolution: view.getResolution() };
  }

  return { map, getView, setView, getScaleInfo, refresh: () => source.changed(), setGraticule, setGraticuleColor };
}
