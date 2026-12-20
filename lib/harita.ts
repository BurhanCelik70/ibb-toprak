/**
 * Tarla sınırı, bölgeler ve toprak numune noktaları (harita akışı).
 *
 * Sınır ve bölgeler GeoJSON geometrisi olarak saklanır: koordinatlar [boylam, enlem] (lng, lat).
 * Hesaplar Turf ile yapılır; bölge bölme ve zikzak için tarla merkezinde metre cinsinden yerel düzlem kullanılır
 * (birkaç km'lik tarlada hata binde birin altında).
 *
 * Numune kuralları (Prof. Dr. Metin Turan ile belirlenen):
 *  - Tarla bitkilerinde 0–30 cm; isteğe bağlı 30–60 cm ayrı torbaya (azot için)
 *  - Homojen tarlada her 40–50 dekara 1 bölge; her bölgede 15–20 noktadan zikzak, 1 karışık numune
 *  - Noktalar kenardan en az 15 m içeride (tarla kenarı, yol, ağaç dibi etkisi)
 */
import {
  area,
  booleanPointInPolygon,
  buffer,
  distance,
  featureCollection,
  intersect,
  kinks,
  point,
  polygon,
} from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';

export type Konum = [number, number]; // [lng, lat]
export type Sinir = Polygon | MultiPolygon;

export type NumuneNoktasi = {
  lng: number;
  lat: number;
  /** Çiftçi "Aldım" dediğinde telefonun konumu */
  alindi?: { lng: number; lat: number; t: string; dogruluk?: number };
  /** Taş, su, yol vb. yüzünden atlandı (zaman) */
  atlandi?: string;
};

export const BOLGE_ETIKETLERI = ['Erken kuruyor', 'Su tutuyor', 'Taşlı', 'Beyazlıyor (kireç/tuz)', 'Tepe', 'Çukur'] as const;

export type NumuneBolgesi = {
  kod: string; // A, B, C …
  sinir: Sinir;
  alanDa: number;
  etiketler?: string[];
  noktalar: NumuneNoktasi[];
  /** Bölgenin karışık numunesi torbalandı (zaman) */
  torbalandi?: string;
};

export type NumunePlani = {
  surum: 1;
  olusturma: string;
  bolgeler: NumuneBolgesi[];
  /** 30–60 cm numunesi de alınacak mı (azot için) */
  derin?: boolean;
  /** Bütün bölgeler bitti (zaman) */
  bitti?: string;
};

export const NOKTA_SAYISI = 15;
export const KENAR_PAYI_M = 15;
/** Her bölge en az bu kadar olmalı; daha küçüğü komşusuyla birleştirilmeli */
export const EN_KUCUK_BOLGE_DA = 15;
export const DA_BASINA_BOLGE = 45;
export const EN_COK_BOLGE = 8;

export const BOLGE_RENKLERI = ['#f2b134', '#4fb3d9', '#e86f5c', '#8bc34a', '#b07ad9', '#f28ab2', '#5ccfb0', '#d9c84f'];

export const bolgeKodu = (i: number) => String.fromCharCode(65 + i);

/* ----------------------------- temel ölçüler ----------------------------- */

export const alanDekar = (g: Sinir) => area({ type: 'Feature', properties: {}, geometry: g }) / 1000;

/** İki konum arası metre */
export const mesafeM = (a: Konum, b: Konum) => distance(point(a), point(b), { units: 'meters' });

/** a'dan b'ye pusula yönü (derece, kuzey 0, saat yönünde) */
export function yonDerece(a: Konum, b: Konum) {
  const r = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r);
  const x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

/** Köşelerden kapalı çokgen; en az 3 farklı köşe ve kendini kesmeyen sınır gerekir */
export function cokgenYap(koseler: Konum[]): { sinir?: Polygon; hata?: string } {
  const k = koseler.filter((p, i) => i === 0 || p[0] !== koseler[i - 1][0] || p[1] !== koseler[i - 1][1]);
  if (k.length < 3) return { hata: 'En az 3 köşe gerekli.' };
  const halka = [...k, k[0]];
  const p = polygon([halka]);
  if (kinks(p).features.length) return { hata: 'Sınır kendini kesiyor. Köşeleri tarlanın etrafında sırayla işaretleyin.' };
  return { sinir: p.geometry };
}

/* ------------------------- yerel metrik düzlem ------------------------- */

type Duzlem = { ileri: (k: Konum) => [number, number]; geri: (xy: [number, number]) => Konum };

function duzlem(merkez: Konum): Duzlem {
  const kx = Math.cos((merkez[1] * Math.PI) / 180) * 111320;
  const ky = 110540;
  return {
    ileri: (k) => [(k[0] - merkez[0]) * kx, (k[1] - merkez[1]) * ky],
    geri: ([x, y]) => [merkez[0] + x / kx, merkez[1] + y / ky],
  };
}

const halkalar = (g: Sinir): Konum[][] => (g.type === 'Polygon' ? g.coordinates : g.coordinates.flat()) as Konum[][];

function merkezi(g: Sinir): Konum {
  const d = halkalar(g)[0];
  const n = d.length - 1 || 1;
  let x = 0, y = 0;
  for (let i = 0; i < n; i++) { x += d[i][0]; y += d[i][1]; }
  return [x / n, y / n];
}

/** Tarlanın uzun ekseni (temel bileşen): açı radyan */
function uzunEksen(g: Sinir, d: Duzlem) {
  const pts = halkalar(g)[0].map(d.ileri);
  const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pts) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
  return 0.5 * Math.atan2(2 * sxy, sxx - syy);
}

/** Döndürülmüş eksende (u: uzun eksen, v: dik) dikdörtgeni coğrafi çokgene çevirir */
function eksenDikdortgeni(d: Duzlem, aci: number, u0: number, u1: number, v0: number, v1: number): Feature<Polygon> {
  const c = Math.cos(aci), s = Math.sin(aci);
  const k = (u: number, v: number) => d.geri([u * c - v * s, u * s + v * c]);
  return polygon([[k(u0, v0), k(u1, v0), k(u1, v1), k(u0, v1), k(u0, v0)]]);
}

function eksendeSinirlar(g: Sinir, d: Duzlem, aci: number) {
  const c = Math.cos(aci), s = Math.sin(aci);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const h of halkalar(g)) for (const k of h) {
    const [x, y] = d.ileri(k);
    const u = x * c + y * s, v = -x * s + y * c;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  return { u0, u1, v0, v1 };
}

function kes(g: Sinir, kutu: Feature<Polygon>): Sinir | undefined {
  const r = intersect(featureCollection([{ type: 'Feature', properties: {}, geometry: g } as Feature<Sinir>, kutu]));
  return r?.geometry as Sinir | undefined;
}

/* ------------------------------ bölgeleme ------------------------------ */

/** Homojen tarla için önerilen bölge sayısı: her 40–50 dekara 1 */
export function onerilenBolgeSayisi(da: number) {
  return Math.max(1, Math.min(EN_COK_BOLGE, Math.round(da / DA_BASINA_BOLGE)));
}

/**
 * Tarlayı uzun eksenine dik, eşit alanlı şeritlere böler. Kesim yerleri ikili aramayla bulunur,
 * böylece düzensiz tarlada da her şerit aynı dekara yakın olur.
 */
export function seritlereBol(g: Sinir, n: number): Sinir[] {
  if (n <= 1) return [g];
  const d = duzlem(merkezi(g));
  const aci = uzunEksen(g, d);
  const { u0, u1, v0, v1 } = eksendeSinirlar(g, d, aci);
  const pay = 5;
  const toplam = alanDekar(g);
  const soldakiAlan = (u: number) => {
    const p = kes(g, eksenDikdortgeni(d, aci, u0 - pay, u, v0 - pay, v1 + pay));
    return p ? alanDekar(p) : 0;
  };
  const kesimler: number[] = [];
  for (let i = 1; i < n; i++) {
    const hedef = (toplam * i) / n;
    let a = kesimler[i - 2] ?? u0, b = u1;
    for (let j = 0; j < 30; j++) {
      const m = (a + b) / 2;
      if (soldakiAlan(m) < hedef) a = m; else b = m;
    }
    kesimler.push((a + b) / 2);
  }
  const sinirlar = [u0 - pay, ...kesimler, u1 + pay];
  const parcalar: Sinir[] = [];
  for (let i = 0; i < n; i++) {
    const p = kes(g, eksenDikdortgeni(d, aci, sinirlar[i], sinirlar[i + 1], v0 - pay, v1 + pay));
    if (p && alanDekar(p) > 0.01) parcalar.push(p);
  }
  return parcalar.length ? parcalar : [g];
}

/**
 * Bölge içinde zikzak (W) numune noktaları. Noktalar kenardan KENAR_PAYI_M içeride;
 * bölge buna izin vermeyecek kadar darsa pay küçültülür. Sıra yürüme sırasıdır.
 */
export function numuneNoktalari(g: Sinir, adet = NOKTA_SAYISI): NumuneNoktasi[] {
  const tamAlan = alanDekar(g);
  let ic: Sinir = g;
  for (const pay of [KENAR_PAYI_M, KENAR_PAYI_M / 2, 3]) {
    const b = buffer({ type: 'Feature', properties: {}, geometry: g } as Feature<Sinir>, -pay, { units: 'meters' });
    if (b?.geometry && alanDekar(b.geometry as Sinir) >= tamAlan * 0.25) { ic = b.geometry as Sinir; break; }
  }
  const d = duzlem(merkezi(ic));
  const aci = uzunEksen(ic, d);
  const { u0, u1, v0, v1 } = eksendeSinirlar(ic, d, aci);
  const c = Math.cos(aci), s = Math.sin(aci);
  const geri = (u: number, v: number) => d.geri([u * c - v * s, u * s + v * c]);
  const icinde = (k: Konum) => booleanPointInPolygon(point(k), ic);

  // W şeklinde yol: uzun eksen boyunca 4 kol, enine %12–%88 arasında gidip gelir
  const kol = 4;
  const yol: [number, number][] = [];
  for (let i = 0; i <= kol; i++) {
    const u = u0 + ((u1 - u0) * (i + 0.5)) / (kol + 1);
    const v = i % 2 ? v0 + (v1 - v0) * 0.88 : v0 + (v1 - v0) * 0.12;
    yol.push([u, v]);
  }
  const uzunluklar = yol.slice(1).map((p, i) => Math.hypot(p[0] - yol[i][0], p[1] - yol[i][1]));
  const toplam = uzunluklar.reduce((a, b) => a + b, 0);
  const ornek = (t: number): [number, number] => {
    let kalan = t * toplam;
    for (let i = 0; i < uzunluklar.length; i++) {
      if (kalan <= uzunluklar[i] || i === uzunluklar.length - 1) {
        const f = uzunluklar[i] ? Math.min(kalan / uzunluklar[i], 1) : 0;
        return [yol[i][0] + (yol[i + 1][0] - yol[i][0]) * f, yol[i][1] + (yol[i + 1][1] - yol[i][1]) * f];
      }
      kalan -= uzunluklar[i];
    }
    return yol[yol.length - 1];
  };
  const adaylar: Konum[] = [];
  const M = adet * 6;
  for (let j = 0; j < M; j++) {
    const [u, v] = ornek(j / (M - 1));
    const k = geri(u, v);
    if (icinde(k)) adaylar.push(k);
  }
  let secilen: Konum[] = [];
  if (adaylar.length >= adet) {
    // Yol boyunca eşit aralıklı seç; W'nin dönüşlerinde iki kolun noktaları üst üste binmesin diye
    // seçilen her nokta öncekilerden en az yarım adım uzak olmalı (olmazsa koşul gevşetilir)
    const yolM = adaylar.slice(1).reduce((t, k, i) => t + mesafeM(adaylar[i], k), 0);
    for (const gevsek of [0.5, 0.3, 0]) {
      const adimM = yolM / adet;
      secilen = [adaylar[0]];
      let son = 0, birikim = 0;
      for (let i = 1; i < adaylar.length && secilen.length < adet; i++) {
        birikim += mesafeM(adaylar[i - 1], adaylar[i]);
        if (birikim - son < adimM * 0.95) continue;
        if (secilen.some((x) => mesafeM(x, adaylar[i]) < adimM * gevsek)) continue;
        secilen.push(adaylar[i]);
        son = birikim;
      }
      if (secilen.length >= adet) break;
    }
    if (secilen.length < adet) {
      secilen = [];
      for (let j = 0; j < adet; j++) secilen.push(adaylar[Math.round((j * (adaylar.length - 1)) / (adet - 1))]);
    }
  } else {
    // Çok düzensiz bölge: zikzak yetmezse ızgaradan tamamla
    secilen = [...adaylar];
    const adim = Math.max((u1 - u0) / 12, (v1 - v0) / 12, 1);
    for (let u = u0 + adim / 2; u < u1 && secilen.length < adet; u += adim)
      for (let v = v0 + adim / 2; v < v1 && secilen.length < adet; v += adim) {
        const k = geri(u, v);
        if (icinde(k) && !secilen.some((x) => mesafeM(x, k) < adim / 2)) secilen.push(k);
      }
  }
  return secilen.map(([lng, lat]) => ({ lng: +lng.toFixed(7), lat: +lat.toFixed(7) }));
}

/** Sınırdan ve bölge sayısından tam numune planı */
export function planYap(sinir: Sinir, bolgeler: Sinir[], derin = false): NumunePlani {
  return {
    surum: 1,
    olusturma: new Date().toISOString(),
    derin,
    bolgeler: bolgeler.map((g, i) => ({ kod: bolgeKodu(i), sinir: g, alanDa: +alanDekar(g).toFixed(1), noktalar: numuneNoktalari(g) })),
  };
}

/** GPS izinden sınır: çok yakın noktaları atar, en az 3 nokta */
export function izdenKoseler(iz: Konum[], enAz = 4): Konum[] {
  const sonuc: Konum[] = [];
  for (const k of iz) if (!sonuc.length || mesafeM(sonuc[sonuc.length - 1], k) >= enAz) sonuc.push(k);
  // Baştaki noktaya geri dönüldüyse kapanışı tekrarlama
  while (sonuc.length > 3 && mesafeM(sonuc[0], sonuc[sonuc.length - 1]) < enAz * 2) sonuc.pop();
  return sonuc;
}

/** Bölgenin ilerlemesi */
export function ilerleme(b: NumuneBolgesi) {
  const biten = b.noktalar.filter((n) => n.alindi || n.atlandi).length;
  return { biten, toplam: b.noktalar.length, alinan: b.noktalar.filter((n) => n.alindi).length };
}

/** Torba etiketi: "Arpa tarlası · B · 30.11.2026" */
export const torbaEtiketi = (tarlaAd: string, kod: string, tarih = new Date()) =>
  `${tarlaAd} · ${kod} · ${tarih.toLocaleDateString('tr-TR')}`;

/* ---------------- ana sayfa haritasında bakılan yer ---------------- */

/** Ana sayfada bakılan yer: tarla eklenince çizim haritası buradan başlar (telefon hafızası, 7 gün) */
export const GORUS_ANAHTARI = 'hs-harita-gorus';

export function gorusOku(): { lat: number; lng: number; z: number } | null {
  try {
    const g = JSON.parse(localStorage.getItem(GORUS_ANAHTARI) ?? 'null');
    if (g && Date.now() - g.t < 7 * 24 * 3600 * 1000 && Number.isFinite(g.lat) && Number.isFinite(g.lng) && Number.isFinite(g.z)) return g;
  } catch {
    // bozuk kayıt ya da hafıza kapalı
  }
  return null;
}

export function gorusSil() {
  try {
    localStorage.removeItem(GORUS_ANAHTARI);
  } catch {
    // yok say
  }
}
