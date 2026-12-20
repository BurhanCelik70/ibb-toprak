/**
 * POST /api/uydu  { tarlaId }
 * Tarlanın son temiz Sentinel-2 görüntüsünden bitki yeşilliği (NDVI) haritası ve bölge ortalamaları;
 * NASA POWER'dan güneş ışınımı. Anahtar gerekmez: Sentinel-2 görüntüleri Earth Search (AWS açık veri) üzerinden
 * COG olarak okunur, yalnız tarlanın kapladığı pencere indirilir.
 */
import { NextResponse } from 'next/server';
import { fromUrl } from 'geotiff';
import proj4 from 'proj4';
import { booleanPointInPolygon } from '@turf/turf';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { oturumKullanici } from '@/lib/supabase/server';
import type { Sinir, NumunePlani } from '@/lib/harita';

export const maxDuration = 60;

const STAC = 'https://earth-search.aws.element84.com/v1/search';
const KOLEKSIYONLAR = ['sentinel-2-c1-l2a', 'sentinel-2-l2a'];
/** SCL: bulut, gölge, kar, hatalı piksel sayılanlar */
const BULUTLU = new Set([0, 1, 3, 8, 9, 10, 11]);
const EN_COK_PIKSEL = 400 * 400;

type Varlik = { href: string; 'raster:bands'?: { scale?: number; offset?: number }[] };
type Sahne = { id: string; properties: Record<string, unknown>; assets: Record<string, Varlik> };

const zaman = (ms: number) => AbortSignal.timeout(ms);

function utmTanimi(p: Record<string, unknown>): string | null {
  let kod: number | null = typeof p['proj:epsg'] === 'number' ? (p['proj:epsg'] as number) : null;
  if (kod == null && typeof p['proj:code'] === 'string') {
    const m = (p['proj:code'] as string).match(/EPSG:(\d+)/);
    if (m) kod = Number(m[1]);
  }
  if (kod == null || kod < 32601 || kod > 32760 || (kod > 32660 && kod < 32701)) return null;
  const guney = kod >= 32701;
  return `+proj=utm +zone=${kod % 100}${guney ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;
}

/** Yansıma = DN × ölçek + kayma. Bilgi yoksa 2022 sonrası işleme (04.00+) için -1000 DN kayması uygulanır. */
function donusum(v: Varlik, p: Record<string, unknown>) {
  const b = v['raster:bands']?.[0];
  if (b && (b.scale != null || b.offset != null)) return { olcek: b.scale ?? 1, kayma: b.offset ?? 0 };
  const taban = Number(p['s2:processing_baseline'] ?? 0);
  return { olcek: 0.0001, kayma: taban >= 4 ? -0.1 : 0 };
}

async function sahneAra(sinir: Sinir): Promise<Sahne[]> {
  const bitis = new Date();
  const baslangic = new Date(bitis.getTime() - 75 * 864e5);
  for (const k of KOLEKSIYONLAR) {
    const govde = {
      collections: [k],
      intersects: sinir,
      datetime: `${baslangic.toISOString()}/${bitis.toISOString()}`,
      sortby: [{ field: 'properties.datetime', direction: 'desc' }],
      limit: 12,
    };
    // Önce bulut süzgeciyle; sunucu desteklemezse süzgeçsiz dene, burada süz
    for (const ek of [{ query: { 'eo:cloud_cover': { lt: 70 } } }, {}]) {
      try {
        const r = await fetch(STAC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...govde, ...ek }), signal: zaman(12000) });
        if (!r.ok) continue;
        const j = (await r.json()) as { features?: Sahne[] };
        const s = (j.features ?? [])
          .filter((f) => f.assets?.red && f.assets?.nir && f.assets?.scl && Number(f.properties['eo:cloud_cover'] ?? 0) < 70)
          .sort((a, b) => String(b.properties.datetime).localeCompare(String(a.properties.datetime)));
        if (s.length) return s;
        break;
      } catch {
        /* süzgeçsiz ya da sonraki koleksiyon */
      }
    }
  }
  return [];
}

type Pencere = { veri: ArrayLike<number>; c0: number; r0: number; w: number; h: number; ox: number; oy: number; rx: number; ry: number };

async function pencereOku(href: string, kutu: [number, number, number, number]): Promise<Pencere> {
  const tiff = await fromUrl(href, {}, zaman(20000));
  const img = await tiff.getImage();
  const [ox, oy] = img.getOrigin();
  const [rx, ry] = img.getResolution(); // ry < 0
  const W = img.getWidth();
  const H = img.getHeight();
  const c0 = Math.max(0, Math.floor((kutu[0] - ox) / rx));
  const c1 = Math.min(W, Math.ceil((kutu[2] - ox) / rx));
  const r0 = Math.max(0, Math.floor((kutu[3] - oy) / ry));
  const r1 = Math.min(H, Math.ceil((kutu[1] - oy) / ry));
  if (c1 <= c0 || r1 <= r0) throw new Error('pencere boş');
  const sonuc = await img.readRasters({ window: [c0, r0, c1, r1], samples: [0], interleave: false });
  return { veri: sonuc[0] as ArrayLike<number>, c0, r0, w: c1 - c0, h: r1 - r0, ox, oy, rx, ry };
}

const halkalar = (s: Sinir): Position[][][] => (s.type === 'Polygon' ? [s.coordinates] : s.coordinates);

function utmeCevir(s: Sinir, ileri: (p: Position) => Position): Polygon | MultiPolygon {
  const c = halkalar(s).map((poly) => poly.map((h) => h.map(ileri)));
  return c.length === 1 ? { type: 'Polygon', coordinates: c[0] } : { type: 'MultiPolygon', coordinates: c };
}

function kutuBul(g: Polygon | MultiPolygon): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  for (const p of polys) for (const [x, y] of p[0]) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  return [a, b, c, d];
}

async function gunesIsinimi(lng: number, lat: number) {
  try {
    const u = `https://power.larc.nasa.gov/api/temporal/climatology/point?parameters=ALLSKY_SFC_SW_DWN&community=RE&longitude=${lng.toFixed(3)}&latitude=${lat.toFixed(3)}&format=JSON`;
    const r = await fetch(u, { signal: zaman(9000), next: { revalidate: 60 * 60 * 24 * 30 } });
    if (!r.ok) return null;
    const j = await r.json();
    const p = j?.properties?.parameter?.ALLSKY_SFC_SW_DWN as Record<string, number> | undefined;
    if (!p) return null;
    const ay = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][new Date().getMonth()];
    const ok = (v: number | undefined) => (v != null && v > -900 ? Math.round(v * 10) / 10 : null);
    return { yillik: ok(p.ANN), buAy: ok(p[ay]) };
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  const { tarlaId } = (await req.json().catch(() => ({}))) as { tarlaId?: string };
  if (!tarlaId) return NextResponse.json({ hata: 'Tarla belirtilmedi.' }, { status: 400 });
  const { supabase, kullaniciId } = await oturumKullanici();
  if (!kullaniciId) return NextResponse.json({ hata: 'Giriş yapın.' }, { status: 401 });
  const { data: tarla } = await supabase.from('tarlalar').select('sinir, numune').eq('id', tarlaId).maybeSingle<{ sinir: Sinir | null; numune: NumunePlani | null }>();
  if (!tarla?.sinir) return NextResponse.json({ hata: 'Tarlanın sınırı çizilmemiş.' }, { status: 404 });

  const sinir = tarla.sinir;
  const [la, lb, lc, ld] = kutuBul(sinir);
  const merkez: [number, number] = [(la + lc) / 2, (lb + ld) / 2];
  const gunesP = gunesIsinimi(merkez[0], merkez[1]);

  const sahneler = await sahneAra(sinir);
  if (!sahneler.length) return NextResponse.json({ hata: 'Son 2,5 ayda bu tarla için temiz uydu görüntüsü bulunamadı.', gunes: await gunesP }, { status: 200 });

  // En yeni ve tarlası bulutsuz sahneyi seç (en çok 4 sahne denenir)
  let secim: { s: Sahne; utm: string; scl: Pencere; temiz: number } | null = null;
  for (const s of sahneler.slice(0, 4)) {
    const utm = utmTanimi(s.properties);
    if (!utm) continue;
    const ileri = (p: Position) => proj4('WGS84', utm, [p[0], p[1]]);
    const g = utmeCevir(sinir, ileri);
    const kutu = kutuBul(g);
    try {
      const scl = await pencereOku(s.assets.scl.href, kutu);
      let ic = 0, temiz = 0;
      for (let j = 0; j < scl.h; j++)
        for (let i = 0; i < scl.w; i++) {
          const x = scl.ox + (scl.c0 + i + 0.5) * scl.rx;
          const y = scl.oy + (scl.r0 + j + 0.5) * scl.ry;
          if (!booleanPointInPolygon([x, y], g)) continue;
          ic++;
          if (!BULUTLU.has(scl.veri[j * scl.w + i])) temiz++;
        }
      const oran = ic ? temiz / ic : 0;
      if (!secim || oran > secim.temiz) secim = { s, utm, scl, temiz: oran };
      if (oran >= 0.85) break;
    } catch {
      /* sonraki sahne */
    }
  }
  if (!secim || secim.temiz < 0.5)
    return NextResponse.json({ hata: 'Son görüntülerde tarlanın üstü bulutlu. Birkaç gün sonra tekrar deneyin.', gunes: await gunesP }, { status: 200 });

  const { s, utm, scl } = secim;
  const ileri = (p: Position) => proj4('WGS84', utm, [p[0], p[1]]);
  const geri = (x: number, y: number) => proj4(utm, 'WGS84', [x, y]) as [number, number];
  const g = utmeCevir(sinir, ileri);
  const kutu = kutuBul(g);
  let kirmizi: Pencere, yakinKiz: Pencere;
  try {
    [kirmizi, yakinKiz] = await Promise.all([pencereOku(s.assets.red.href, kutu), pencereOku(s.assets.nir.href, kutu)]);
  } catch {
    return NextResponse.json({ hata: 'Uydu görüntüsü şu an okunamadı. Biraz sonra tekrar deneyin.', gunes: await gunesP }, { status: 200 });
  }
  const { w, h } = kirmizi;
  if (w * h > EN_COK_PIKSEL) return NextResponse.json({ hata: 'Tarla bu tarama için çok büyük.' }, { status: 200 });
  const dk = donusum(s.assets.red, s.properties);
  const dn = donusum(s.assets.nir, s.properties);

  const bolgeler = (tarla.numune?.bolgeler ?? []).map((b) => ({ kod: b.kod, g: utmeCevir(b.sinir, ileri), t: 0, n: 0 }));
  // NDVI × 100 tamsayı; -999 = tarla dışı ya da bulutlu
  const ndvi = new Array<number>(w * h).fill(-999);
  let toplam = 0, adet = 0;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = kirmizi.ox + (kirmizi.c0 + i + 0.5) * kirmizi.rx;
      const y = kirmizi.oy + (kirmizi.r0 + j + 0.5) * kirmizi.ry;
      if (!booleanPointInPolygon([x, y], g)) continue;
      const si = Math.floor((x - scl.ox) / scl.rx) - scl.c0;
      const sj = Math.floor((y - scl.oy) / scl.ry) - scl.r0;
      if (si >= 0 && sj >= 0 && si < scl.w && sj < scl.h && BULUTLU.has(scl.veri[sj * scl.w + si])) continue;
      const k = j * w + i;
      const r = kirmizi.veri[k] * dk.olcek + dk.kayma;
      const n = yakinKiz.veri[k] * dn.olcek + dn.kayma;
      if (kirmizi.veri[k] === 0 || n + r <= 0) continue;
      const v = Math.max(-0.2, Math.min(1, (n - r) / (n + r)));
      ndvi[k] = Math.round(v * 100);
      toplam += v;
      adet++;
      for (const b of bolgeler) if (booleanPointInPolygon([x, y], b.g)) { b.t += v; b.n++; break; }
    }
  if (!adet) return NextResponse.json({ hata: 'Tarlada okunabilir piksel bulunamadı.', gunes: await gunesP }, { status: 200 });
  const ortalama = toplam / adet;
  let zayif = 0;
  for (const v of ndvi) if (v !== -999 && v / 100 < ortalama - 0.1) zayif++;

  const sol = kirmizi.ox + kirmizi.c0 * kirmizi.rx;
  const ust = kirmizi.oy + kirmizi.r0 * kirmizi.ry;
  const sag = sol + w * kirmizi.rx;
  const alt = ust + h * kirmizi.ry;

  return NextResponse.json({
    kaynak: 'Sentinel-2 L2A',
    sahne: s.id,
    tarih: String(s.properties.datetime ?? ''),
    temizOran: Math.round(secim.temiz * 100),
    w,
    h,
    koseler: [geri(sol, ust), geri(sag, ust), geri(sag, alt), geri(sol, alt)],
    ndvi,
    ortalama: Math.round(ortalama * 100) / 100,
    zayifOran: Math.round((zayif / adet) * 100),
    bolgeler: bolgeler.filter((b) => b.n).map((b) => ({ kod: b.kod, ndvi: Math.round((b.t / b.n) * 100) / 100 })),
    gunes: await gunesP,
  });
}
