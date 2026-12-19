/* Oche – Kern: Dartscheibe, Kalibrierung, Treffererkennung, Spielregeln, Bots.
   Reines JavaScript ohne Browser-Abhängigkeiten, damit es auch in Node testbar ist. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DartsCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Scheibe ---------- */
  // Zahlen im Uhrzeigersinn, 20 oben
  const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  // Radien in mm (Turnierscheibe)
  const R = { bull: 6.35, outerBull: 15.9, tripleIn: 99, tripleOut: 107, doubleIn: 162, doubleOut: 170 };
  // Kalibrierpunkte: Drähte außen am Doppelring, Winkel im Uhrzeigersinn von oben
  // 20/1 (9°), 6/13 (81°), 3/19 (189°), 11/14 (279°)
  const CAL_ANGLES = [9, 81, 189, 279];

  function makeDart(mult, num) {
    if (!mult) return { mult: 0, num: 0, score: 0 };
    return { mult: mult, num: num, score: mult * num };
  }

  // Koordinaten: mm vom Zentrum, x nach rechts, y nach unten
  function scoreAt(x, y) {
    const r = Math.hypot(x, y);
    if (r > R.doubleOut) return makeDart(0, 0);
    if (r <= R.bull) return makeDart(2, 25);
    if (r <= R.outerBull) return makeDart(1, 25);
    let ang = Math.atan2(x, -y) * 180 / Math.PI;
    if (ang < 0) ang += 360;
    const idx = Math.floor(((ang + 9) % 360) / 18);
    const num = ORDER[idx];
    if (r > R.doubleIn) return makeDart(2, num);
    if (r > R.tripleIn && r <= R.tripleOut) return makeDart(3, num);
    return makeDart(1, num);
  }

  function dartLabel(d) {
    if (!d || !d.mult) return 'Daneben';
    if (d.num === 25) return d.mult === 2 ? 'Bull' : '25';
    return (d.mult === 3 ? 'T' : d.mult === 2 ? 'D' : '') + d.num;
  }

  // Zielpunkt (mm) für einen Wurf auf ein bestimmtes Feld
  function aimPoint(mult, num) {
    if (num === 25) return [0, 0];
    const a = ORDER.indexOf(num) * 18 * Math.PI / 180;
    const r = mult === 3 ? 103 : mult === 2 ? 166 : 134.5;
    return [r * Math.sin(a), -r * Math.cos(a)];
  }

  /* ---------- Homographie ---------- */
  function solveLinear(A, b) {
    const n = b.length;
    const M = A.map(function (row, i) { return row.concat([b[i]]); });
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      const t = M[c]; M[c] = M[p]; M[p] = t;
      for (let r = c + 1; r < n; r++) {
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    const x = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) {
      let s = M[r][n];
      for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
      x[r] = s / M[r][r];
    }
    return x;
  }

  // 4 Punktpaare src -> dst, Ergebnis: 3x3 (zeilenweise, 9 Werte, h33 = 1)
  function solveHomography(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const x = src[i][0], y = src[i][1], u = dst[i][0], v = dst[i][1];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const h = solveLinear(A, b);
    return h ? h.concat([1]) : null;
  }

  function applyH(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  }

  function invert3(m) {
    const a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-14) return null;
    const k = 1 / det;
    return [A * k, -(b * i - c * h) * k, (b * f - c * e) * k,
            B * k, (a * i - c * g) * k, -(a * f - c * d) * k,
            C * k, -(a * h - b * g) * k, (a * e - b * d) * k];
  }

  // imgPts: vier Bildpunkte [x,y] (Arbeitsauflösung) in der Reihenfolge von CAL_ANGLES
  function makeCalibration(imgPts) {
    if (!imgPts || imgPts.length !== 4) return null;
    const boardPts = CAL_ANGLES.map(function (a) {
      const t = a * Math.PI / 180;
      return [R.doubleOut * Math.sin(t), -R.doubleOut * Math.cos(t)];
    });
    const Hb = solveHomography(boardPts, imgPts);
    if (!Hb) return null;
    const Hi = invert3(Hb);
    if (!Hi) return null;
    // Plausibilität: Tiefe w muss auf der ganzen Scheibe positiv und ähnlich groß sein
    let wmin = Infinity, wmax = -Infinity;
    for (let k = 0; k < 24; k++) {
      const t = k * Math.PI / 12;
      const w = Hb[6] * 170 * Math.sin(t) + Hb[7] * -170 * Math.cos(t) + Hb[8];
      if (w < wmin) wmin = w;
      if (w > wmax) wmax = w;
    }
    if (!(wmin > 0) || wmax / wmin > 3) return null;
    // Richtung zur Kamera in der Scheibenebene: dort wird die Tiefe w kleiner
    const gl = Math.hypot(Hb[6], Hb[7]);
    const rel = gl * 170 / Hb[8];
    const camDir = rel > 0.04 ? [-Hb[6] / gl, -Hb[7] / gl] : null;
    return { Hb2i: Hb, Hi2b: Hi, camDir: camDir };
  }

  /* ---------- Bildverarbeitung ---------- */
  function blur3(src, dst, tmp, w, h) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      tmp[o] = src[o]; tmp[o + w - 1] = src[o + w - 1];
      for (let x = 1; x < w - 1; x++) tmp[o + x] = (src[o + x - 1] + 2 * src[o + x] + src[o + x + 1]) >> 2;
    }
    for (let x = 0; x < w; x++) { dst[x] = tmp[x]; dst[(h - 1) * w + x] = tmp[(h - 1) * w + x]; }
    for (let y = 1; y < h - 1; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) dst[o + x] = (tmp[o + x - w] + 2 * tmp[o + x] + tmp[o + x + w]) >> 2;
    }
  }

  function dilate(mask, out, tmp, w, h, r) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) {
        let v = 0;
        const x0 = x - r < 0 ? 0 : x - r, x1 = x + r >= w ? w - 1 : x + r;
        for (let k = x0; k <= x1; k++) if (mask[o + k]) { v = 1; break; }
        tmp[o + x] = v;
      }
    }
    for (let y = 0; y < h; y++) {
      const y0 = y - r < 0 ? 0 : y - r, y1 = y + r >= h ? h - 1 : y + r;
      for (let x = 0; x < w; x++) {
        let v = 0;
        for (let k = y0; k <= y1; k++) if (tmp[k * w + x]) { v = 1; break; }
        out[y * w + x] = v;
      }
    }
  }

  const DEFAULT_OPTS = {
    thr: 24,             // Helligkeitsunterschied (0..255), ab dem ein Pixel als verändert gilt
    calmFrames: 6,       // so viele ruhige Bilder in Folge, bevor ausgewertet wird
    motionFrac: 0.0007,  // Anteil bewegter Pixel, ab dem das Bild als "unruhig" gilt
    takeoutFrac: 0.004,  // Bewegung, die als Hand an der Scheibe zählt
    minArea: 70,         // Mindestgröße eines Pfeils in Pixeln
    maxFrac: 0.05,       // größere Flächen sind kein Pfeil
    bigFrac: 0.10        // so viel Veränderung = Licht/Kamera verändert
  };

  class DartDetector {
    constructor(w, h, cal, opts) {
      this.w = w; this.h = h; this.N = w * h;
      this.cal = cal;
      this.opts = Object.assign({}, DEFAULT_OPTS, opts || {});
      const N = this.N;
      this.cur = new Uint8Array(N); this.prev = new Uint8Array(N); this.ref = null;
      this.tmp = new Uint8Array(N); this.mask = new Uint8Array(N); this.dmask = new Uint8Array(N);
      this.known = new Uint8Array(N);
      this.emptyRef = null; this.captureEmpty = true;
      this.lab = new Int32Array(N); this.stack = new Int32Array(N);
      this.mode = 'ready'; this.armed = true;
      this.calm = 0; this.evaluated = false; this.takeoutSeen = false;
      this.captureNext = false; this.moving = false; this.bigChange = false;
    }
    setThreshold(t) { this.opts.thr = t; }
    arm(on) { this.armed = !!on; this.evaluated = false; }
    // isEmpty=false: Pfeile stecken noch in der Scheibe (z.B. nach manuellem Eintippen)
    captureRef(isEmpty) { this.captureNext = true; this.captureEmpty = isEmpty !== false; }
    cancelTakeout() { this.mode = 'ready'; this.takeoutSeen = false; }
    beginTakeout() { this.mode = 'takeout'; this.takeoutSeen = false; this.calm = 0; this.evaluated = true; }
    status() {
      return { mode: this.mode, armed: this.armed, moving: this.moving, takeoutSeen: this.takeoutSeen, bigChange: this.bigChange, hasRef: !!this.ref };
    }

    // gray: Uint8Array w*h (Helligkeit). Gibt eine Liste von Ereignissen zurück.
    process(gray) {
      const w = this.w, h = this.h, N = this.N, o = this.opts;
      blur3(gray, this.cur, this.tmp, w, h);
      const cur = this.cur;
      if (!this.ref || this.captureNext) {
        this.ref = new Uint8Array(cur);
        if (this.captureEmpty || !this.emptyRef) this.emptyRef = new Uint8Array(cur);
        this.prev.set(cur);
        this.known.fill(0);
        this.captureNext = false; this.mode = 'ready'; this.takeoutSeen = false;
        this.calm = 0; this.evaluated = false; this.bigChange = false;
        return [{ type: 'reference' }];
      }
      // Bewegung gegenüber dem letzten Bild
      const prev = this.prev, thr = o.thr;
      let moved = 0;
      for (let i = 0; i < N; i++) { const d = cur[i] - prev[i]; if (d > thr || d < -thr) moved++; }
      prev.set(cur);
      const frac = moved / N;
      this.moving = frac > o.motionFrac;
      if (this.moving) { this.calm = 0; this.evaluated = false; } else this.calm++;

      const events = [];
      if (this.mode === 'takeout') {
        if (frac > o.takeoutFrac) this.takeoutSeen = true;
        if (this.takeoutSeen && this.calm >= o.calmFrames) {
          this.ref.set(cur); this.known.fill(0);
          if (!this.emptyRef) this.emptyRef = new Uint8Array(cur); else this.emptyRef.set(cur);
          this.mode = 'ready'; this.evaluated = false; this.bigChange = false;
          events.push({ type: 'takeout' });
        }
        return events;
      }
      if (!this.armed || this.moving || this.calm < o.calmFrames || this.evaluated) return events;
      this.evaluated = true;
      return this._evaluate();
    }

    _evaluate() {
      const w = this.w, h = this.h, N = this.N, o = this.opts;
      const cur = this.cur, ref = this.ref, mask = this.mask, thr = o.thr;
      let sum = 0;
      for (let i = 0; i < N; i++) sum += cur[i] - ref[i];
      const off = Math.round(sum / N);
      let cnt = 0;
      for (let i = 0; i < N; i++) {
        const d = cur[i] - ref[i] - off;
        if (d > thr || d < -thr) { mask[i] = 1; cnt++; } else mask[i] = 0;
      }
      this.bigChange = false;
      if (cnt < o.minArea) return [];
      if (cnt / N > o.bigFrac) { this.bigChange = true; return [{ type: 'bigchange', frac: cnt / N }]; }

      dilate(mask, this.dmask, this.tmp, w, h, 2);
      const lab = this.lab, dmask = this.dmask, known = this.known, stack = this.stack;
      lab.fill(0);
      let id = 0, best = null;
      for (let s = 0; s < N; s++) {
        if (!dmask[s] || lab[s]) continue;
        id++;
        let sp = 0, raw = 0, dil = 0, kn = 0;
        stack[sp++] = s; lab[s] = id;
        while (sp > 0) {
          const p = stack[--sp];
          dil++; if (mask[p]) raw++; if (known[p]) kn++;
          const x = p % w;
          if (x > 0 && dmask[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
          if (x < w - 1 && dmask[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
          if (p >= w && dmask[p - w] && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
          if (p < N - w && dmask[p + w] && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
        }
        if (raw >= o.minArea && dil <= o.maxFrac * N && (!best || raw > best.raw)) best = { id: id, raw: raw, dil: dil, kn: kn };
      }
      if (!best) return [];
      const pix = [];
      for (let p = 0; p < N; p++) if (lab[p] === best.id) pix.push(p);

      let backToEmpty = false;
      if (this.emptyRef) {
        // Sieht die Stelle wieder aus wie die leere Scheibe? Dann wurde ein Pfeil entfernt.
        const er = this.emptyRef;
        let s2 = 0;
        for (let i = 0; i < N; i++) s2 += cur[i] - er[i];
        const off2 = Math.round(s2 / N);
        let acc = 0;
        for (let k = 0; k < pix.length; k++) acc += Math.abs(cur[pix[k]] - er[pix[k]] - off2);
        backToEmpty = acc / pix.length < 0.45 * thr;
      }
      if (backToEmpty || best.kn / best.dil > 0.5) {
        // Ein bekannter Pfeil wurde herausgezogen
        ref.set(cur);
        for (let k = 0; k < pix.length; k++) known[pix[k]] = 0;
        return [{ type: 'removed' }];
      }
      const rawPix = [];
      for (let k = 0; k < pix.length; k++) if (mask[pix[k]]) rawPix.push(pix[k]);
      const tip = this._findTip(rawPix);
      ref.set(cur);
      for (let k = 0; k < pix.length; k++) known[pix[k]] = 1;
      const d = scoreAt(tip.board[0], tip.board[1]);
      return [{ type: 'dart', dart: d, board: tip.board, img: tip.img, ends: tip.ends, elong: tip.elong, area: best.raw }];
    }

    _findTip(pix) {
      const w = this.w, n = pix.length;
      let mx = 0, my = 0;
      for (let k = 0; k < n; k++) { mx += pix[k] % w; my += (pix[k] / w) | 0; }
      mx /= n; my /= n;
      let sxx = 0, sxy = 0, syy = 0;
      for (let k = 0; k < n; k++) {
        const dx = (pix[k] % w) - mx, dy = ((pix[k] / w) | 0) - my;
        sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
      }
      sxx /= n; sxy /= n; syy /= n;
      const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      const ux = Math.cos(th), uy = Math.sin(th);
      const tr = sxx + syy, dt = Math.sqrt(Math.max(0, (sxx - syy) * (sxx - syy) / 4 + sxy * sxy));
      const l1 = tr / 2 + dt, l2 = Math.max(1e-6, tr / 2 - dt);
      let tmin = Infinity, tmax = -Infinity;
      const ts = new Float64Array(n);
      for (let k = 0; k < n; k++) {
        const t = ((pix[k] % w) - mx) * ux + (((pix[k] / w) | 0) - my) * uy;
        ts[k] = t;
        if (t < tmin) tmin = t;
        if (t > tmax) tmax = t;
      }
      const band = 3;
      let a = [0, 0, 0], b = [0, 0, 0];
      for (let k = 0; k < n; k++) {
        const x = pix[k] % w, y = (pix[k] / w) | 0;
        if (ts[k] <= tmin + band) { a[0] += x; a[1] += y; a[2]++; }
        if (ts[k] >= tmax - band) { b[0] += x; b[1] += y; b[2]++; }
      }
      const e1 = [a[0] / a[2], a[1] / a[2]], e2 = [b[0] / b[2], b[1] / b[2]];
      const cal = this.cal;
      const b1 = applyH(cal.Hi2b, e1[0], e1[1]), b2 = applyH(cal.Hi2b, e2[0], e2[1]);
      let pick;
      if (cal.camDir) {
        pick = (b1[0] * cal.camDir[0] + b1[1] * cal.camDir[1]) >= (b2[0] * cal.camDir[0] + b2[1] * cal.camDir[1]) ? 1 : 2;
      } else {
        const c = applyH(cal.Hb2i, 0, 0);
        pick = Math.hypot(e1[0] - c[0], e1[1] - c[1]) <= Math.hypot(e2[0] - c[0], e2[1] - c[1]) ? 1 : 2;
      }
      return { img: pick === 1 ? e1 : e2, board: pick === 1 ? b1 : b2, ends: [e1, e2], elong: Math.sqrt(l1 / l2) };
    }
  }

  /* ---------- Checkout-Vorschläge ---------- */
  const ALL_DARTS = (function () {
    const a = [];
    for (let n = 1; n <= 20; n++) for (let m = 1; m <= 3; m++) a.push(makeDart(m, n));
    a.push(makeDart(1, 25)); a.push(makeDart(2, 25));
    return a;
  })();
  const FINAL_PREF = [20, 16, 8, 10, 12, 18, 4, 6, 14, 2, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  function nfRank(d) {
    if (d.mult === 3) return 20 - d.num;
    if (d.num === 25) return d.mult === 2 ? 20 : 21;
    if (d.mult === 1) return 22 + (20 - d.num);
    return 45 + (20 - d.num);
  }
  function frank(d) { return d.num === 25 ? 4.5 : FINAL_PREF.indexOf(d.num); }
  const FINALS = ALL_DARTS.filter(function (d) { return d.mult === 2; });

  const routeCache = {};
  function checkoutRoute(rem, darts) {
    if (rem < 2 || rem > 170 || darts < 1) return null;
    const key = rem + ':' + darts;
    if (key in routeCache) return routeCache[key];
    let best = null;
    for (let n = 1; n <= darts && !best; n++) {
      let bc = Infinity;
      if (n === 1) {
        FINALS.forEach(function (f) { if (f.score === rem) { const c = frank(f); if (c < bc) { bc = c; best = [f]; } } });
      } else if (n === 2) {
        ALL_DARTS.forEach(function (a) {
          const left = rem - a.score;
          if (left < 2) return;
          FINALS.forEach(function (f) {
            if (f.score === left) { const c = nfRank(a) + 3 * frank(f); if (c < bc) { bc = c; best = [a, f]; } }
          });
        });
      } else {
        ALL_DARTS.forEach(function (a) {
          ALL_DARTS.forEach(function (b) {
            if (nfRank(a) > nfRank(b)) return;
            const left = rem - a.score - b.score;
            if (left < 2) return;
            FINALS.forEach(function (f) {
              if (f.score === left) {
                const c = nfRank(a) + nfRank(b) + 3 * frank(f);
                if (c < bc) { bc = c; best = [a, b, f]; }
              }
            });
          });
        });
      }
    }
    routeCache[key] = best;
    return best;
  }
  function routeLabel(r) { return r ? r.map(dartLabel).join(' · ') : ''; }

  /* ---------- Spiel ---------- */
  function snapshot(g) {
    const c = Object.assign({}, g); delete c.hist;
    return JSON.stringify(c);
  }

  function newGame(cfg) {
    const g = {
      cfg: { mode: cfg.mode, start: cfg.start || 501, doubleOut: cfg.doubleOut !== false },
      players: cfg.players.map(function (p) {
        return { name: p.name, type: p.type || 'human', level: p.level || 0,
          remaining: cfg.mode === 'x01' ? (cfg.start || 501) : 0, step: 0, hits: 0,
          darts: 0, points: 0, turns: 0, high: 0, n180: 0 };
      }),
      cur: 0, turnDarts: [], turnStartRem: 0, winner: null, over: false, lastTurn: null, hist: []
    };
    g.turnStartRem = g.players[0].remaining;
    return g;
  }

  function atcTarget(p) { return p.step < 20 ? p.step + 1 : 25; }

  // Wendet einen Pfeil an. opts.bot markiert Bot-Würfe (nicht per Rückgängig entfernbar).
  function applyDart(g, dart, opts) {
    if (g.over) return null;
    g.hist.push({ snap: snapshot(g), bot: !!(opts && opts.bot) });
    const p = g.players[g.cur];
    const res = { dart: dart, player: g.cur, bust: false, win: false, turnEnded: false, turnTotal: 0 };
    p.darts++;
    g.turnDarts.push(dart);
    if (g.cfg.mode === 'x01') {
      const nr = p.remaining - dart.score;
      p.points += dart.score;
      let bust = false;
      if (nr < 0) bust = true;
      else if (g.cfg.doubleOut && nr === 1) bust = true;
      else if (nr === 0 && g.cfg.doubleOut && dart.mult !== 2) bust = true;
      if (bust) {
        res.bust = true;
        p.points -= g.turnDarts.reduce(function (s, d) { return s + d.score; }, 0);
        p.remaining = g.turnStartRem;
      } else {
        p.remaining = nr;
        if (nr === 0) res.win = true;
      }
    } else {
      if (dart.mult > 0 && dart.num === atcTarget(p)) {
        p.hits++; p.step++;
        if (p.step >= 21) res.win = true;
      }
    }
    const total = g.turnDarts.reduce(function (s, d) { return s + d.score; }, 0);
    res.turnTotal = res.bust ? 0 : total;
    if (res.win) {
      g.winner = g.cur; g.over = true; res.turnEnded = true;
      p.turns++;
      g.lastTurn = { player: g.cur, darts: g.turnDarts.slice(), total: total, bust: false, win: true };
      if (g.cfg.mode === 'x01') { if (total > p.high) p.high = total; if (total === 180) p.n180++; }
      return res;
    }
    if (res.bust || g.turnDarts.length >= 3) {
      res.turnEnded = true;
      p.turns++;
      if (g.cfg.mode === 'x01' && !res.bust) { if (total > p.high) p.high = total; if (total === 180) p.n180++; }
      g.lastTurn = { player: g.cur, darts: g.turnDarts.slice(), total: res.turnTotal, bust: res.bust, win: false };
      g.cur = (g.cur + 1) % g.players.length;
      g.turnDarts = [];
      g.turnStartRem = g.players[g.cur].remaining;
    }
    return res;
  }

  function canUndo(g) { return g.hist.length > 0 && !g.hist[g.hist.length - 1].bot; }
  function undoLast(g) {
    if (!canUndo(g)) return false;
    const h = g.hist.pop();
    const s = JSON.parse(h.snap);
    const hist = g.hist;
    Object.keys(g).forEach(function (k) { delete g[k]; });
    Object.assign(g, s); g.hist = hist;
    return true;
  }
  function correctLast(g, dart) {
    if (!undoLast(g)) return null;
    return applyDart(g, dart, { bot: false });
  }
  function avgOf(p) { return p.darts ? p.points / p.darts * 3 : 0; }

  /* ---------- Bots ---------- */
  const BOT_LEVELS = [
    { name: 'Anfänger', sigma: 28 },
    { name: 'Fortgeschritten', sigma: 16 },
    { name: 'Profi', sigma: 10 }
  ];

  function gauss(rng) {
    let u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  const SETUP_TARGETS = (function () {
    const a = [];
    [20, 19, 18, 17, 16, 15].forEach(function (n) { a.push(makeDart(3, n)); });
    for (let n = 20; n >= 1; n--) a.push(makeDart(1, n));
    a.push(makeDart(2, 25));
    return a;
  })();

  function leaveDifficulty(after) {
    if (after < 2) return 999;
    const r1 = checkoutRoute(after, 1);
    if (r1) return 1 + 0.2 * frank(r1[0]);
    if (checkoutRoute(after, 2)) return 3;
    if (checkoutRoute(after, 3)) return 5;
    return 8;
  }

  function botAim(g) {
    const p = g.players[g.cur];
    if (g.cfg.mode === 'atc') {
      const t = atcTarget(p);
      return t === 25 ? makeDart(2, 25) : makeDart(1, t);
    }
    const rem = p.remaining, left = 3 - g.turnDarts.length;
    if (g.cfg.doubleOut) {
      const route = checkoutRoute(rem, left);
      if (route) return route[0];
      if (rem <= 100) {
        let bestD = null, bestC = Infinity;
        SETUP_TARGETS.forEach(function (d) {
          const c = leaveDifficulty(rem - d.score) - d.score * 0.001;
          if (c < bestC) { bestC = c; bestD = d; }
        });
        if (bestD) return bestD;
      }
    } else if (rem <= 60) {
      // Straight Out: gezielt auf das benötigte Feld
      if (rem === 50) return makeDart(2, 25);
      if (rem <= 20) return makeDart(1, rem);
      if (rem <= 40 && rem % 2 === 0) return makeDart(2, rem / 2);
      if (rem <= 60 && rem % 3 === 0 && rem / 3 <= 20) return makeDart(3, rem / 3);
      return makeDart(1, 20);
    }
    return makeDart(3, 20);
  }

  function botThrow(g, rng) {
    rng = rng || Math.random;
    const p = g.players[g.cur];
    const sigma = BOT_LEVELS[p.level] ? BOT_LEVELS[p.level].sigma : BOT_LEVELS[1].sigma;
    const aim = botAim(g);
    const ap = aimPoint(aim.mult, aim.num);
    const x = ap[0] + gauss(rng) * sigma, y = ap[1] + gauss(rng) * sigma;
    return { x: x, y: y, dart: scoreAt(x, y), aim: aim };
  }

  return {
    ORDER: ORDER, R: R, CAL_ANGLES: CAL_ANGLES,
    makeDart: makeDart, scoreAt: scoreAt, dartLabel: dartLabel, aimPoint: aimPoint,
    solveHomography: solveHomography, applyH: applyH, invert3: invert3, makeCalibration: makeCalibration,
    DartDetector: DartDetector, DEFAULT_OPTS: DEFAULT_OPTS,
    checkoutRoute: checkoutRoute, routeLabel: routeLabel,
    newGame: newGame, applyDart: applyDart, undoLast: undoLast, canUndo: canUndo, correctLast: correctLast,
    atcTarget: atcTarget, avgOf: avgOf,
    BOT_LEVELS: BOT_LEVELS, botThrow: botThrow, botAim: botAim, gauss: gauss
  };
});
