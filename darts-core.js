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

    _linkRadius() {
      const cal = this.cal, c0 = applyH(cal.Hb2i, 0, 0);
      let rb = 0;
      for (let k = 0; k < 4; k++) {
        const t = k * Math.PI / 2, p = applyH(cal.Hb2i, 170 * Math.sin(t), -170 * Math.cos(t));
        rb += Math.hypot(p[0] - c0[0], p[1] - c0[1]);
      }
      rb /= 4;
      return Math.max(3, Math.min(25, Math.round(0.12 * rb)));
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

      const lab = this.lab, dmask = this.dmask, known = this.known, stack = this.stack;
      const label = function (m, minPix) {
        // Zusammenhängende Bereiche in m (mit lab als Ergebnis); liefert Liste {id, raw, dil}
        lab.fill(0);
        const list = [];
        let id = 0;
        for (let s = 0; s < N; s++) {
          if (!m[s] || lab[s]) continue;
          id++;
          let sp = 0, raw = 0, dil = 0;
          stack[sp++] = s; lab[s] = id;
          while (sp > 0) {
            const p = stack[--sp];
            dil++; if (mask2[p]) raw++;
            const x = p % w;
            if (x > 0 && m[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
            if (x < w - 1 && m[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
            if (p >= w && m[p - w] && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
            if (p < N - w && m[p + w] && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
          }
          list.push({ id: id, raw: raw, dil: dil });
        }
        return list;
      };
      // A) feine Bereiche finden, kleine Sprenkel verwerfen
      const mask2 = this.mask2 || (this.mask2 = new Uint8Array(N));
      mask2.set(mask);
      dilate(mask, dmask, this.tmp, w, h, 2);
      const piecesA = label(dmask, 0);
      const keep = new Uint8Array(piecesA.length + 2);
      piecesA.forEach(function (p) { if (p.raw >= 12) keep[p.id] = 1; });
      const labA = new Int32Array(lab);
      let kept = 0;
      for (let i = 0; i < N; i++) { mask2[i] = mask[i] && keep[labA[i]] ? 1 : 0; kept += mask2[i]; }
      if (kept < o.minArea) return [];
      // B) Teile eines Pfeils (Barrel, Schaft, Flight) zu einem Bereich verbinden
      dilate(mask2, dmask, this.tmp, w, h, this._linkRadius());
      const pieces = label(dmask, 0);
      let best = null;
      pieces.forEach(function (p) { if (p.raw >= o.minArea && p.raw <= o.maxFrac * N * 0.5 && (!best || p.raw > best.raw)) best = p; });
      if (!best) return [];
      const rawPix = [];
      for (let p = 0; p < N; p++) if (lab[p] === best.id && mask2[p]) rawPix.push(p);

      const fill = function (pix, v) {
        for (let k = 0; k < pix.length; k++) {
          const x0 = pix[k] % w, y0 = (pix[k] / w) | 0;
          for (let yy = Math.max(0, y0 - 2); yy <= Math.min(h - 1, y0 + 2); yy++)
            for (let xx = Math.max(0, x0 - 2); xx <= Math.min(w - 1, x0 + 2); xx++) known[yy * w + xx] = v;
        }
      };
      let kn = 0;
      for (let k = 0; k < rawPix.length; k++) if (known[rawPix[k]]) kn++;
      let backToEmpty = false;
      if (this.emptyRef) {
        // Sieht die Stelle wieder aus wie die leere Scheibe? Dann wurde ein Pfeil entfernt.
        const er = this.emptyRef;
        let s2 = 0;
        for (let i = 0; i < N; i++) s2 += cur[i] - er[i];
        const off2 = Math.round(s2 / N);
        let acc = 0;
        for (let k = 0; k < rawPix.length; k++) acc += Math.abs(cur[rawPix[k]] - er[rawPix[k]] - off2);
        backToEmpty = acc / rawPix.length < 0.45 * thr;
      }
      if (backToEmpty || kn / rawPix.length > 0.5) {
        // Ein bekannter Pfeil wurde herausgezogen
        ref.set(cur);
        fill(rawPix, 0);
        return [{ type: 'removed' }];
      }
      const tip = this._findTip(rawPix);
      ref.set(cur);
      fill(rawPix, 1);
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


  /* ---------- Automatische Kalibrierung ---------- */
  // Parametrisierung: Scheibenkoordinaten (u,v) = (x,y)/170 mm  ->  Bild
  //   x = (p0*u + p1*v + p4) / (p6*u + p7*v + 1),  y = (p2*u + p3*v + p5) / (...)
  function acMap(p, u, v) {
    const d = p[6] * u + p[7] * v + 1;
    return [(p[0] * u + p[1] * v + p[4]) / d, (p[2] * u + p[3] * v + p[5]) / d];
  }
  function bilinear(m, w, h, x, y) {
    if (x < 0) x = 0; else if (x > w - 1.001) x = w - 1.001;
    if (y < 0) y = 0; else if (y > h - 1.001) y = h - 1.001;
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (m[i] * (1 - fx) + m[i + 1] * fx) * (1 - fy) + (m[i + w] * (1 - fx) + m[i + w + 1] * fx) * fy;
  }
  function boxBlur(src, w, h, r, tmp, out) {
    const d = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      const o = y * w; let s = 0;
      for (let k = -r; k <= r; k++) s += src[o + Math.min(w - 1, Math.max(0, k))];
      for (let x = 0; x < w; x++) {
        tmp[o + x] = s / d;
        s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = s / d;
        s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
  }
  // Proben auf der Scheibe: [u, v, Merkmal(0=Farbe rot/grün, 1=hell/dunkel), erwartet(+1/-1)]
  const AC_SAMPLES = (function () {
    const s = [];
    for (let a = 0; a < 180; a++) {
      const th = a * 2, even = Math.floor(((th + 9) % 360) / 18) % 2 === 0;
      const sn = Math.sin(th * Math.PI / 180), cs = -Math.cos(th * Math.PI / 180);
      [103, 166].forEach(function (r) { s.push([r / 170 * sn, r / 170 * cs, 0, even ? 1 : -1]); });
      [57, 134].forEach(function (r) { s.push([r / 170 * sn, r / 170 * cs, 1, even ? -1 : 1]); });
    }
    for (let a = 0; a < 90; a++) {
      const th = a * 4 * Math.PI / 180, sn = Math.sin(th), cs = -Math.cos(th);
      s.push([165 / 170 * sn, 165 / 170 * cs, 2, 1]);
      s.push([175 / 170 * sn, 175 / 170 * cs, 2, -1]);
    }
    for (let k = 0; k < 8; k++) { const th = k * Math.PI / 4; s.push([11 / 170 * Math.sin(th), -11 / 170 * Math.cos(th), 0, -1]); }
    s.push([0, 0, 0, 1]);
    return s;
  })();

  function acScore(p, maps, w, h) {
    const n = [0, 0, 0], se = [0, 0, 0], sf = [0, 0, 0], sff = [0, 0, 0], sef = [0, 0, 0];
    for (let i = 0; i < AC_SAMPLES.length; i++) {
      const s = AC_SAMPLES[i], u = s[0], v = s[1];
      const d = p[6] * u + p[7] * v + 1;
      if (d < 0.05) return -1;
      const f = bilinear(maps[s[2] === 2 ? 1 : s[2]], w, h, (p[0] * u + p[1] * v + p[4]) / d, (p[2] * u + p[3] * v + p[5]) / d);
      const t = s[2], e = s[3];
      n[t]++; se[t] += e; sf[t] += f; sff[t] += f * f; sef[t] += e * f;
    }
    let tot = 0;
    for (let t = 0; t < 3; t++) {
      const num = n[t] * sef[t] - se[t] * sf[t];
      const den = Math.sqrt(Math.max(1e-9, (n[t] * n[t] - se[t] * se[t]) * (n[t] * sff[t] - sf[t] * sf[t])));
      tot += num / den;
    }
    return tot / 3;
  }

  // Stützpunkte auf 0.8 Radius an den Winkeln der Kalibrierpunkte
  const AC_ANCH = CAL_ANGLES.map(function (a) { const t = a * Math.PI / 180; return [0.8 * Math.sin(t), -0.8 * Math.cos(t)]; });
  function paramsToAnchors(p) { return AC_ANCH.map(function (a) { return acMap(p, a[0], a[1]); }); }
  function anchorsToParams(q) {
    const H = solveHomography(AC_ANCH, q);
    return H ? [H[0], H[1], H[3], H[4], H[2], H[5], H[6], H[7]] : null;
  }
  function acOptimize(p, levels, w, h, rb, s0) {
    let q = paramsToAnchors(p).reduce(function (a, pt) { return a.concat(pt); }, []);
    p = anchorsToParams([[q[0], q[1]], [q[2], q[3]], [q[4], q[5]], [q[6], q[7]]]);
    let s = s0, cur = -2;
    function par(v) { return anchorsToParams([[v[0], v[1]], [v[2], v[3]], [v[4], v[5]], [v[6], v[7]]]); }
    while (s >= 0.2) {
      const L = s >= rb * 0.03 ? 0 : s >= rb * 0.0065 ? 1 : 2;
      const maps = levels[L];
      cur = acScore(p, maps, w, h);
      for (let sweep = 0; sweep < 60; sweep++) {
        let improved = false;
        for (let i = 0; i < 8; i++) {
          for (let dir = 1; dir >= -1; dir -= 2) {
            const v = q.slice(); v[i] += dir * s;
            const pp = par(v); if (!pp) continue;
            const sc = acScore(pp, maps, w, h);
            if (sc > cur + 1e-6) { cur = sc; q = v; p = pp; improved = true; break; }
          }
        }
        if (!improved) break;
      }
      s /= 2;
    }
    return { p: p, score: acScore(p, levels[2], w, h) };
  }

  function acLevels(rgba, w, h, rb) {
    const N = w * h, C = new Float32Array(N), L = new Float32Array(N);
    for (let i = 0, j = 0; i < N; i++, j += 4) { C[i] = rgba[j] - rgba[j + 1]; L[i] = (rgba[j] + rgba[j + 1] + rgba[j + 2]) / 3; }
    const tmp = new Float32Array(N), radii = [Math.max(2, Math.round(rb * 0.04)), Math.max(1, Math.round(rb * 0.02)), Math.max(1, Math.round(rb * 0.007))];
    return radii.map(function (r) {
      const c = new Float32Array(N), l = new Float32Array(N), t2 = new Float32Array(N);
      boxBlur(C, w, h, r, tmp, t2); boxBlur(t2, w, h, r, tmp, c);
      boxBlur(L, w, h, r, tmp, t2); boxBlur(t2, w, h, r, tmp, l);
      return [c, l];
    });
  }

  // Erste Schätzung aus den rot/grün gefärbten Pixeln: Mittelpunkt und Form der Scheibe
  function acInit(rgba, w, h) {
    const N = w * h, gw = Math.ceil(w / 4), gh = Math.ceil(h / 4);
    const mask = new Uint8Array(N), grid = new Uint8Array(gw * gh);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
      const red = r > 1.4 * g + 15 && r > 1.4 * b + 15;
      const green = g > r + 25 && g > b + 8;
      if (red || green) { mask[i] = 1; grid[(y >> 2) * gw + (x >> 2)] = 1; }
    }
    const dg = new Uint8Array(gw * gh), tmpg = new Uint8Array(gw * gh);
    dilate(grid, dg, tmpg, gw, gh, 4);
    const lab = new Int32Array(gw * gh), stack = new Int32Array(gw * gh);
    let id = 0;
    const comps = [];
    for (let s = 0; s < gw * gh; s++) {
      if (!dg[s] || lab[s]) continue;
      id++; let sp = 0, cnt = 0; stack[sp++] = s; lab[s] = id;
      while (sp > 0) {
        const q = stack[--sp]; if (grid[q]) cnt++;
        const x = q % gw;
        if (x > 0 && dg[q - 1] && !lab[q - 1]) { lab[q - 1] = id; stack[sp++] = q - 1; }
        if (x < gw - 1 && dg[q + 1] && !lab[q + 1]) { lab[q + 1] = id; stack[sp++] = q + 1; }
        if (q >= gw && dg[q - gw] && !lab[q - gw]) { lab[q - gw] = id; stack[sp++] = q - gw; }
        if (q < gw * (gh - 1) && dg[q + gw] && !lab[q + gw]) { lab[q + gw] = id; stack[sp++] = q + gw; }
      }
      comps.push({ id: id, cnt: cnt });
    }
    comps.sort(function (a, b) { return b.cnt - a.cnt; });
    const out = [];
    for (let ci = 0; ci < comps.length && out.length < 3; ci++) {
      const cid = comps[ci].id;
      let n = 0, mx = 0, my = 0;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++)
        if (mask[i] && lab[(y >> 2) * gw + (x >> 2)] === cid) { n++; mx += x; my += y; }
      if (n < 300) continue;
      mx /= n; my /= n;
      let sxx = 0, sxy = 0, syy = 0;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++)
        if (mask[i] && lab[(y >> 2) * gw + (x >> 2)] === cid) { const dx = x - mx, dy = y - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
      out.push({ cx: mx, cy: my, sxx: sxx / n, sxy: sxy / n, syy: syy / n, n: n });
    }
    return out;
  }

  function rot2(phi, u, v) { const c = Math.cos(phi), s = Math.sin(phi); return [u * c - v * s, u * s + v * c]; }

  // Bildpunkte der vier Kalibrierpunkte; k dreht die Zuordnung der 20 in 36°-Schritten
  function fitPoints(p, k) {
    return CAL_ANGLES.map(function (a) {
      const t = a * Math.PI / 180, r = rot2(k * 36 * Math.PI / 180, Math.sin(t), -Math.cos(t));
      return acMap(p, r[0], r[1]);
    });
  }
  function fitTopK(p) {
    // Richtung der 20 am Scheibenmittelpunkt: Jacobi-Matrix der Abbildung bei (0,0)
    const J = [p[0] - p[4] * p[6], p[1] - p[4] * p[7], p[2] - p[5] * p[6], p[3] - p[5] * p[7]];
    let best = 0, bd = -Infinity;
    for (let k = 0; k < 10; k++) {
      const r = rot2(k * 36 * Math.PI / 180, 0, -1);
      const dx = J[0] * r[0] + J[1] * r[1], dy = J[2] * r[0] + J[3] * r[1];
      const up = -dy / Math.hypot(dx, dy);      // 1 = genau nach oben im Bild
      if (up > bd) { bd = up; best = k; }
    }
    return best;
  }

  // Sucht die Scheibe im Bild. rgba: Uint8ClampedArray (w*h*4). Gibt null zurück, wenn nichts Passendes gefunden wurde.
  function autoCalibrate(rgba, w, h) {
    const inits = acInit(rgba, w, h);
    let best = null;
    for (let ii = 0; ii < inits.length; ii++) {
      const r = acFit(rgba, w, h, inits[ii]);
      if (r && (!best || r.score > best.score)) best = r;
    }
    if (!best || best.score < 0.3) return null;
    const k = fitTopK(best.p);
    const pts = fitPoints(best.p, k);
    if (!makeCalibration(pts)) return null;
    return { pts: pts, score: best.score, fit: best.p, k: k };
  }
  function acFit(rgba, w, h, init) {
    // Zweite Momente eines Rings -> Form der Ellipse
    const q = 0.3645;
    const tr = init.sxx + init.syy, dt = Math.sqrt((init.sxx - init.syy) * (init.sxx - init.syy) / 4 + init.sxy * init.sxy);
    const l1 = tr / 2 + dt, l2 = tr / 2 - dt;
    if (l2 <= 1 || l1 / l2 > 14) return null;
    const ang = 0.5 * Math.atan2(2 * init.sxy, init.sxx - init.syy);
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const e1 = Math.sqrt(l1 / q), e2 = Math.sqrt(l2 / q);
    const A0 = [ca * ca * e1 + sa * sa * e2, ca * sa * (e1 - e2), ca * sa * (e1 - e2), sa * sa * e1 + ca * ca * e2];
    const rb0 = Math.sqrt(e1 * e2);
    const levels = acLevels(rgba, w, h, rb0);
    const cands = [];
    [0.88, 1.0, 1.14].forEach(function (sc) {
      for (let d = 0; d < 36; d += 3) {
        const t = d * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
        const p = [sc * (A0[0] * c + A0[1] * s), sc * (-A0[0] * s + A0[1] * c), sc * (A0[2] * c + A0[3] * s), sc * (-A0[2] * s + A0[3] * c), init.cx, init.cy, 0, 0];
        cands.push({ p: p, score: acScore(p, levels[0], w, h), rb: rb0 * sc });
      }
    });
    cands.sort(function (a, b) { return b.score - a.score; });
    let best = null;
    for (let i = 0; i < 4 && i < cands.length; i++) {
      const r = acOptimize(cands[i].p, levels, w, h, cands[i].rb, cands[i].rb * 0.06);
      if (!best || r.score > best.score) best = r;
    }
    return best;
  }

  // Verfeinert vier ungefähr gesetzte Punkte. Gibt die Eingabe zurück, falls es nicht besser wird.
  function refineCalibration(rgba, w, h, pts) {
    const unit = CAL_ANGLES.map(function (a) { const t = a * Math.PI / 180; return [Math.sin(t), -Math.cos(t)]; });
    const H = solveHomography(unit, pts);
    if (!H) return { pts: pts, score: 0, improved: false };
    const p = [H[0], H[1], H[3], H[4], H[2], H[5], H[6], H[7]];
    let rb = 0;
    for (let i = 0; i < 4; i++) rb += Math.hypot(pts[i][0] - H[2], pts[i][1] - H[5]);
    rb /= 4;
    const levels = acLevels(rgba, w, h, rb);
    const before = acScore(p, levels[2], w, h);
    const r = acOptimize(p, levels, w, h, rb, rb * 0.05);
    if (r.score <= before + 1e-4) return { pts: pts, score: before, improved: false };
    const np = fitPoints(r.p, 0);
    if (!makeCalibration(np)) return { pts: pts, score: before, improved: false };
    return { pts: np, score: r.score, improved: true, before: before };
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
    autoCalibrate: autoCalibrate, refineCalibration: refineCalibration, fitPoints: fitPoints, acMap: acMap,
    checkoutRoute: checkoutRoute, routeLabel: routeLabel,
    newGame: newGame, applyDart: applyDart, undoLast: undoLast, canUndo: canUndo, correctLast: correctLast,
    atcTarget: atcTarget, avgOf: avgOf,
    BOT_LEVELS: BOT_LEVELS, botThrow: botThrow, botAim: botAim, gauss: gauss
  };
});
