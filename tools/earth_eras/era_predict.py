"""The Anti-KyTerra seven stages for any Earth terrain, trained once.

Same models, features and settings as anti-kytera/stat/predict_planet.py
(that file is not changed): HistGradientBoosting rules trained on the
present Earth (GEBCO_2026 sub-ice bedrock -> Berkeley Earth temperature,
ERA5 humidity, GPCP precipitation, GEBCO grounded ice, Ramankutty & Foley
potential vegetation), then applied to another 2048x1024 south-first
terrain. Training takes minutes, so it happens once per build and every era
reuses the fitted rules. Earth's present obliquity (23.44), rotation sense
and radius are used for every era: past and future orbital and solar
changes are out of scope (stated in each era's notes).

No era name, longitude, age or scenario is ever a feature: the only input
is the terrain.
"""
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "anti-kytera/stat"))
import predict_planet as PP  # noqa: E402  (sets sys.path for data/grid/features/fit_veg)
from predict_planet import FE, VEG, data, regrid_conservative, LatLonGrid, load_teacher  # noqa: E402

OBLIQUITY, ROTATION, RADIUS = 23.44, 1, 6371000.0


class EraPredictor:
    def __init__(self):
        meta, earth = PP.earth_fields()
        self.meta = meta
        self.g, self.gi = LatLonGrid(2, 2), LatLonGrid(.5, .5)
        g, gi = self.g, self.gi
        ebed = data.bed_2048().astype(float)
        ef2 = FE.build(ebed, 0, g.ny, g.nx)
        self.names = names = [k for k in ef2 if not k.startswith("_")]
        xe = np.stack([ef2[k].ravel() for k in names], 1)
        w2 = g.area.ravel() / g.area.mean()
        self.mT = PP.reg([FE.MONOTONE.get(k, 0) for k in names]).fit(xe, earth["T_teacher"].ravel(), sample_weight=w2)
        xeE = np.column_stack([xe, earth["T_fit"].ravel()])
        self.mE = PP.reg().fit(xeE, np.log(np.maximum(earth["E_teacher"].ravel(), .01)), sample_weight=w2)
        xeP = np.column_stack([xeE, np.log(np.maximum(earth["E_fit"].ravel(), .01))])
        self.mP = PP.reg().fit(xeP, np.log(np.maximum(earth["P_teacher"].ravel(), 10)), sample_weight=w2)

        efi = FE.build(ebed, 0, gi.ny, gi.nx)
        xei = np.stack([efi[k].ravel() for k in names], 1)
        up = self.up
        xei = np.column_stack([xei, up(earth["T_fit"]), up(np.log(np.maximum(earth["E_fit"], .01))),
                                up(np.log(np.maximum(earth["P_fit"], 10)))])
        y = earth["H_teacher"].ravel()
        wi = gi.area.ravel() / gi.area.mean()
        self.mHp = PP.classifier().fit(xei, y > 100, sample_weight=wi)
        on = y > 100
        self.mHt = PP.reg().fit(xei[on], y[on], sample_weight=wi[on])

        eh = dict(np.load(ROOT / "anti-kytera/handoff/interface_v3.npz"))
        yf = load_teacher().ravel().astype(int)
        ve = FE.build(eh["bed_m"].astype(float), 0, VEG.NY, VEG.NX)
        ze2 = FE.build(eh["bed_m"].astype(float), 0, 90, 180)["elev_land"]
        ce = VEG.climate_features(eh, "fit", ve["elev_land"], VEG.bilinear_2deg(ze2))
        self.tn = tn = [k for k in ve if not k.startswith("_")]
        xv = np.stack([ve[k].ravel() for k in tn] + [ce[k].ravel() for k in ce], 1)
        lab = (yf > 0) & (ve["land_frac"].ravel() >= .5)
        self.mV = PP.classifier(400, 30).fit(xv[lab], yf[lab], sample_weight=VEG.area_weights().ravel()[lab])

    @staticmethod
    def up(a):
        return np.repeat(np.repeat(np.asarray(a).reshape(90, 180), 4, 0), 4, 1).ravel()

    def predict(self, planet):
        """planet: 2048x1024 south-first metres. Returns (stage arrays, vegetation u8 360x720)."""
        if planet.shape != (1024, 2048) or not np.isfinite(planet).all():
            raise ValueError("terrain must be a finite 1024x2048 south-first grid")
        planet = planet.astype(float)
        g, gi, names = self.g, self.gi, self.names
        pf2 = FE.build(planet, 0, g.ny, g.nx, OBLIQUITY, ROTATION, RADIUS)
        xp = np.stack([pf2[k].ravel() for k in names], 1)
        T = self.mT.predict(xp)
        xpE = np.column_stack([xp, T])
        E = np.exp(self.mE.predict(xpE))
        P = np.exp(self.mP.predict(np.column_stack([xpE, np.log(E)])))
        pfi = FE.build(planet, 0, gi.ny, gi.nx, OBLIQUITY, ROTATION, RADIUS)
        xpi = np.stack([pfi[k].ravel() for k in names], 1)
        xpi = np.column_stack([xpi, self.up(T), self.up(np.log(E)), self.up(np.log(P))])
        present = self.mHp.predict_proba(xpi)[:, 1]
        H = np.where(present > .5, np.maximum(self.mHt.predict(xpi), 0), 0)
        vp = FE.build(planet, 0, VEG.NY, VEG.NX, OBLIQUITY, ROTATION, RADIUS)
        ph = {"t2m_c_fit": T.reshape(90, 180), "precip_mm_yr_fit": P.reshape(90, 180),
              "vapour_pressure_hpa_fit": E.reshape(90, 180)}
        cp = VEG.climate_features(ph, "fit", vp["elev_land"], VEG.bilinear_2deg(pf2["elev_land"]))
        xpv = np.stack([vp[k].ravel() for k in self.tn] + [cp[k].ravel() for k in cp], 1)
        veg = (self.mV.predict(xpv).reshape(360, 720) + 10).astype(np.uint8)
        bed = regrid_conservative(planet, np.linspace(-90, 90, 1025), np.linspace(-180, 180, 2049),
                                  np.linspace(-90, 90, 721), np.linspace(-180, 180, 1441))
        stage = {"bed": np.rint(bed).astype(np.int16),
                 "T_fit": T.reshape(90, 180).astype(np.float32),
                 "E_fit": E.reshape(90, 180).astype(np.float32),
                 "P_fit": P.reshape(90, 180).astype(np.float32),
                 "H_fit": H.reshape(360, 720).astype(np.float32)}
        return stage, veg
