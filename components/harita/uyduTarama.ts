/**
 * Tarla panelinin uydu taraması: lazer inişi (ekran katmanı) ve merkezden yayılan NDVI dalgası (haritada canvas kaynağı).
 * Veri /api/uydu'dan gelir; bu dosya yalnız çizim ve zamanlamayı yapar.
 */
import type maplibregl from 'maplibre-gl';

export type UyduSonuc = {
  kaynak: string;
  tarih: string;
  temizOran: number;
  w: number;
  h: number;
  koseler: [[number, number], [number, number], [number, number], [number, number]];
  ndvi: number[];
  ortalama: number;
  zayifOran: number;
  bolgeler: { kod: string; ndvi: number }[];
  gunes: { yillik: number | null; buAy: number | null } | null;
};
export type UyduHata = { hata: string; gunes?: UyduSonuc['gunes'] };

/** NDVI renk ölçeği (toprak kahvesinden koyu yeşile) */
export const NDVI_DURAKLAR: [number, [number, number, number]][] = [
  [0.0, [122, 92, 58]],
  [0.2, [196, 150, 82]],
  [0.35, [226, 92, 60]],
  [0.5, [239, 178, 52]],
  [0.65, [168, 214, 74]],
  [0.8, [46, 160, 70]],
];
export const NDVI_GRADYAN = `linear-gradient(90deg, ${NDVI_DURAKLAR.map(([v, c]) => `rgb(${c.join(',')}) ${(v / 0.8) * 100}%`).join(', ')})`;

export function ndviRenk(v: number): [number, number, number] {
  if (v <= NDVI_DURAKLAR[0][0]) return NDVI_DURAKLAR[0][1];
  for (let k = 1; k < NDVI_DURAKLAR.length; k++) {
    const [b, cb] = NDVI_DURAKLAR[k];
    if (v <= b) {
      const [a, ca] = NDVI_DURAKLAR[k - 1];
      const t = (v - a) / (b - a);
      return [0, 1, 2].map((i) => Math.round(ca[i] + (cb[i] - ca[i]) * t)) as [number, number, number];
    }
  }
  return NDVI_DURAKLAR[NDVI_DURAKLAR.length - 1][1];
}

/** Ortalama NDVI'nin sade karşılığı */
export function ndviSinifi(v: number): { ad: string; ton: 'bos' | 'zayif' | 'orta' | 'iyi' } {
  if (v < 0.2) return { ad: 'Bitki örtüsü yok ya da çok az', ton: 'bos' };
  if (v < 0.35) return { ad: 'Seyrek bitki örtüsü', ton: 'zayif' };
  if (v < 0.55) return { ad: 'Orta gelişme', ton: 'orta' };
  if (v < 0.7) return { ad: 'İyi gelişme', ton: 'iyi' };
  return { ad: 'Çok güçlü gelişme', ton: 'iyi' };
}

const OLCEK = 4; // her 10 m piksel 4×4 çizilir; harita yumuşak büyütür

/** NDVI görüntüsünü merkezden verilen yarıçapa kadar boyayan tuval */
export class NdviTuvali {
  tuval: HTMLCanvasElement;
  merkez: [number, number];
  enUzak: number;
  private ctx: CanvasRenderingContext2D;
  private kucuk: HTMLCanvasElement;
  private kctx: CanvasRenderingContext2D;
  private img: ImageData;
  private renk: Uint8ClampedArray;
  private uzak: Float32Array;

  constructor(public v: UyduSonuc) {
    const { w, h, ndvi } = v;
    this.kucuk = document.createElement('canvas');
    this.kucuk.width = w;
    this.kucuk.height = h;
    this.kctx = this.kucuk.getContext('2d')!;
    this.tuval = document.createElement('canvas');
    this.tuval.width = w * OLCEK;
    this.tuval.height = h * OLCEK;
    this.ctx = this.tuval.getContext('2d')!;
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';
    this.img = this.kctx.createImageData(w, h);
    this.renk = new Uint8ClampedArray(w * h * 3);
    // Geçerli piksellerin ağırlık merkezi: lazer buraya iner
    let sx = 0, sy = 0, n = 0;
    for (let k = 0; k < ndvi.length; k++) {
      if (ndvi[k] === -999) continue;
      const [r, g, b] = ndviRenk(ndvi[k] / 100);
      this.renk.set([r, g, b], k * 3);
      sx += k % w;
      sy += Math.floor(k / w);
      n++;
    }
    this.merkez = n ? [sx / n, sy / n] : [w / 2, h / 2];
    this.uzak = new Float32Array(w * h);
    let enUzak = 0;
    for (let k = 0; k < ndvi.length; k++) {
      const d = Math.hypot((k % w) - this.merkez[0], Math.floor(k / w) - this.merkez[1]);
      this.uzak[k] = d;
      if (ndvi[k] !== -999) enUzak = Math.max(enUzak, d);
    }
    this.enUzak = enUzak + 2;
  }

  /** Görüntü merkezinin coğrafi konumu (köşelerden çift doğrusal) */
  merkezKonum(): [number, number] {
    const [tl, tr, br, bl] = this.v.koseler;
    const u = (this.merkez[0] + 0.5) / this.v.w;
    const t = (this.merkez[1] + 0.5) / this.v.h;
    const ust = [tl[0] + (tr[0] - tl[0]) * u, tl[1] + (tr[1] - tl[1]) * u];
    const alt = [bl[0] + (br[0] - bl[0]) * u, bl[1] + (br[1] - bl[1]) * u];
    return [ust[0] + (alt[0] - ust[0]) * t, ust[1] + (alt[1] - ust[1]) * t];
  }

  /** R: piksel cinsinden dalga yarıçapı (Infinity = tamamı). Dalga cephesi parlak, arkası yavaşça asıl rengine oturur. */
  boya(R: number) {
    const { ndvi } = this.v;
    const d = this.img.data;
    const CEPHE = 2.2;
    for (let k = 0; k < ndvi.length; k++) {
      const o = k * 4;
      if (ndvi[k] === -999 || this.uzak[k] > R) {
        d[o + 3] = 0;
        continue;
      }
      const geri = R - this.uzak[k]; // cepheden ne kadar geride
      let r = this.renk[k * 3], g = this.renk[k * 3 + 1], b = this.renk[k * 3 + 2];
      let a = 205;
      if (Number.isFinite(R) && geri < CEPHE) {
        // cephe: açık limon-beyaz
        const t = geri / CEPHE;
        r = Math.round(242 + (r - 242) * t);
        g = Math.round(255 + (g - 255) * t);
        b = Math.round(214 + (b - 214) * t);
        a = 255;
      } else if (Number.isFinite(R) && geri < CEPHE + 6) {
        a = 205 + Math.round(50 * (1 - (geri - CEPHE) / 6));
      }
      d[o] = r;
      d[o + 1] = g;
      d[o + 2] = b;
      d[o + 3] = a;
    }
    this.kctx.putImageData(this.img, 0, 0);
    this.ctx.clearRect(0, 0, this.tuval.width, this.tuval.height);
    this.ctx.drawImage(this.kucuk, 0, 0, this.tuval.width, this.tuval.height);
  }
}

/* ---------------- lazer (ekran katmanı) ---------------- */

const ei = (t: number) => t * t * t;
const eo = (t: number) => 1 - Math.pow(1 - t, 3);
const kis = (t: number) => Math.max(0, Math.min(1, t));

type Kivilcim = { a: number; h: number; o: number };

/**
 * Hedef kilidi → ışın inişi → çarpma → veri gelince dalga. Veri gelmezse ışın beklerken nabız atar.
 * bitti(true) başarılı, bitti(false) veri yok.
 */
export function lazerOynat(o: {
  harita: maplibregl.Map;
  tuval: HTMLCanvasElement;
  hedef: [number, number];
  kutu: [[number, number], [number, number]];
  veri: Promise<NdviTuvali | null>;
  dalga: (R: number) => void;
  dalgaBasladi: (t: NdviTuvali) => void;
  bitti: (ok: boolean) => void;
  yazi: { kilit: string; aliniyor: string; taraniyor: string };
}): () => void {
  const { harita, tuval } = o;
  const ctx = tuval.getContext('2d')!;
  let hazir: NdviTuvali | null | undefined;
  let dalgaT0 = 0;
  let iptal = false;
  o.veri.then((v) => (hazir = v)).catch(() => (hazir = null));
  const kivilcim: Kivilcim[] = Array.from({ length: 16 }, (_, i) => ({ a: (i / 16) * Math.PI * 2 + Math.random() * 0.3, h: 60 + Math.random() * 90, o: 0.6 + Math.random() * 0.4 }));
  const t0 = performance.now();
  let hedef = o.hedef;

  const boyutla = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = tuval.getBoundingClientRect();
    if (tuval.width !== Math.round(r.width * dpr)) {
      tuval.width = Math.round(r.width * dpr);
      tuval.height = Math.round(r.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return r;
  };

  const kare = (now: number) => {
    if (iptal) return;
    const s = (now - t0) / 1000;
    const r = boyutla();
    ctx.clearRect(0, 0, r.width, r.height);
    const p = harita.project(hedef);
    const egim = Math.cos((harita.getPitch() * Math.PI) / 180);
    const a = harita.project(o.kutu[0]);
    const b = harita.project([o.kutu[1][0], o.kutu[0][1]]);
    const c = harita.project(o.kutu[1]);
    const d = harita.project([o.kutu[0][0], o.kutu[1][1]]);
    const xs = [a.x, b.x, c.x, d.x], ys = [a.y, b.y, c.y, d.y];
    const kx0 = Math.min(...xs), kx1 = Math.max(...xs), ky0 = Math.min(...ys), ky1 = Math.max(...ys);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 1) Hedef kilidi: köşe çerçevesi daralır, nişangâh döner
    const kilitBitis = 1.0;
    const kilitSon = dalgaT0 ? kis(1 - (now - dalgaT0) / 500) : 1;
    const kA = Math.min(kis(s / 0.35), kilitSon);
    if (kA > 0) {
      const k = 1 + 0.5 * (1 - eo(kis(s / kilitBitis)));
      const cx = (kx0 + kx1) / 2, cy = (ky0 + ky1) / 2;
      const hw = ((kx1 - kx0) / 2 + 18) * k, hh = ((ky1 - ky0) / 2 + 18) * k;
      const L = Math.min(26, hw * 0.4, hh * 0.4);
      ctx.strokeStyle = `rgba(200,241,105,${0.9 * kA})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const x = cx + sx * hw, y = cy + sy * hh;
        ctx.moveTo(x - sx * L, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y - sy * L);
      }
      ctx.stroke();
      // nişangâh
      const nr = 30 - 12 * eo(kis(s / kilitBitis));
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(1, egim);
      ctx.rotate(s * 1.6);
      ctx.setLineDash([6, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, nr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      ctx.setLineDash([]);
      ctx.beginPath();
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        ctx.moveTo(p.x + dx * (nr + 4), p.y + dy * (nr + 4) * egim);
        ctx.lineTo(p.x + dx * (nr + 14), p.y + dy * (nr + 14) * egim);
      }
      ctx.stroke();
      // etiket
      const ll = hedef;
      ctx.globalCompositeOperation = 'source-over';
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = `rgba(200,241,105,${0.95 * kA})`;
      const yazi = s < kilitBitis ? o.yazi.kilit : hazir === undefined ? o.yazi.aliniyor : o.yazi.taraniyor;
      ctx.fillText(`${yazi}`, cx - hw, cy - hh - 22);
      ctx.fillStyle = `rgba(255,255,255,${0.6 * kA})`;
      ctx.fillText(`${ll[1].toFixed(4)}°N  ${ll[0].toFixed(4)}°E  ·  SENTINEL-2 · 10 m`, cx - hw, cy - hh - 8);
      ctx.globalCompositeOperation = 'lighter';
    }

    // 2) Işın: yukarıdan, hafif açıyla, hızlanarak iner
    const inisB = 0.75, inisS = 1.3;
    const kaynak = { x: p.x + r.width * 0.08, y: -40 };
    const isinSon = dalgaT0 ? kis(1 - (now - dalgaT0) / 700) : 1;
    if (s >= inisB && isinSon > 0) {
      const t = ei(kis((s - inisB) / (inisS - inisB)));
      const ux = kaynak.x + (p.x - kaynak.x) * t, uy = kaynak.y + (p.y - kaynak.y) * t;
      const nabiz = s > inisS ? 0.75 + 0.25 * Math.sin(s * 14) : 1;
      const isik = isinSon * nabiz;
      // dış hale
      const g1 = ctx.createLinearGradient(kaynak.x, kaynak.y, ux, uy);
      g1.addColorStop(0, 'rgba(200,241,105,0)');
      g1.addColorStop(1, `rgba(200,241,105,${0.45 * isik})`);
      ctx.strokeStyle = g1;
      ctx.lineCap = 'round';
      ctx.lineWidth = 16;
      ctx.shadowColor = 'rgba(200,241,105,.9)';
      ctx.shadowBlur = 28;
      ctx.beginPath();
      ctx.moveTo(kaynak.x, kaynak.y);
      ctx.lineTo(ux, uy);
      ctx.stroke();
      // çekirdek
      const g2 = ctx.createLinearGradient(kaynak.x, kaynak.y, ux, uy);
      g2.addColorStop(0, 'rgba(255,255,255,0)');
      g2.addColorStop(1, `rgba(255,255,255,${isik})`);
      ctx.strokeStyle = g2;
      ctx.lineWidth = 2.4;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(kaynak.x, kaynak.y);
      ctx.lineTo(ux, uy);
      ctx.stroke();
      ctx.shadowBlur = 0;
      // iniş başı
      if (s < inisS) {
        const g3 = ctx.createRadialGradient(ux, uy, 0, ux, uy, 18);
        g3.addColorStop(0, 'rgba(255,255,255,1)');
        g3.addColorStop(1, 'rgba(200,241,105,0)');
        ctx.fillStyle = g3;
        ctx.beginPath();
        ctx.arc(ux, uy, 18, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // yere değen nokta: eğik elips parıltı
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(1, egim);
        const g4 = ctx.createRadialGradient(0, 0, 0, 0, 0, 34);
        g4.addColorStop(0, `rgba(255,255,255,${0.9 * isik})`);
        g4.addColorStop(0.35, `rgba(200,241,105,${0.5 * isik})`);
        g4.addColorStop(1, 'rgba(200,241,105,0)');
        ctx.fillStyle = g4;
        ctx.beginPath();
        ctx.arc(0, 0, 34, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 3) Çarpma: flaş, şok halkaları, kıvılcımlar
    if (s >= inisS) {
      const q = s - inisS;
      const f = kis(1 - q / 0.45);
      if (f > 0) {
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 90);
        g.addColorStop(0, `rgba(255,255,255,${0.85 * f})`);
        g.addColorStop(1, 'rgba(200,241,105,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 90, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const [gec, max, renk] of [[0, 190, '255,255,255'], [0.1, 150, '200,241,105'], [0.22, 240, '200,241,105']] as const) {
        const t = kis((q - gec) / 0.9);
        if (t <= 0 || t >= 1) continue;
        ctx.strokeStyle = `rgba(${renk},${0.9 * (1 - t)})`;
        ctx.lineWidth = 2.2 * (1 - t) + 0.6;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, max * eo(t), max * eo(t) * egim, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      const kt = kis(q / 0.7);
      if (kt < 1)
        for (const k of kivilcim) {
          const u = eo(kt) * k.h;
          const x = p.x + Math.cos(k.a) * u, y = p.y + Math.sin(k.a) * u * egim - 30 * Math.sin(kt * Math.PI) * k.o;
          ctx.fillStyle = `rgba(230,255,170,${(1 - kt) * k.o})`;
          ctx.beginPath();
          ctx.arc(x, y, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
    }
    ctx.restore();

    // 4) Veri geldiyse dalga
    if (s >= inisS + 0.15 && hazir !== undefined) {
      if (hazir === null) {
        if (!dalgaT0) dalgaT0 = now;
        if (now - dalgaT0 > 700) return son(false);
      } else {
        if (!dalgaT0) {
          dalgaT0 = now;
          hedef = hazir.merkezKonum();
          o.dalgaBasladi(hazir);
        }
        const q = kis((now - dalgaT0) / 2400);
        o.dalga(eo(q) * hazir.enUzak);
        if (q >= 1) return son(true);
      }
    }
    // Veri 25 sn'de gelmezse bırak
    if (s > 25) return son(false);
    requestAnimationFrame(kare);
  };

  const son = (ok: boolean) => {
    ctx.clearRect(0, 0, tuval.width, tuval.height);
    o.bitti(ok);
  };

  requestAnimationFrame(kare);
  return () => {
    iptal = true;
    ctx.clearRect(0, 0, tuval.width, tuval.height);
  };
}
