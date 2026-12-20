'use client';
/**
 * Tarla paneli: sınırı çizilmiş tarlanın 3B uydu görünümü + toprak sağlığı, bölgeler, numune durumu ve dikkat edilecek değerler.
 * Yalnız gerçek veri gösterilir: sınır, bölgeler ve noktalar tarladan; indeks ve değerler son analizden.
 * Harita MapLibre (eğik/3B görünüm), uydu görüntüsü Esri.
 */
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import maplibregl from 'maplibre-gl';
import type { Feature, FeatureCollection, Polygon, MultiPolygon, Position } from 'geojson';
import { ArrowRight, Box, Droplets, FilePlus2, Layers, LocateFixed, Pencil, Route, Satellite, Sprout, Square, Sun } from 'lucide-react';
import { useTx } from '@/components/DilSaglayici';
import { BOLGE_RENKLERI, alanDekar, bolgeKodu, ilerleme, type NumunePlani, type Sinir } from '@/lib/harita';
import { DILLER } from '@/lib/dil';
import { NDVI_GRADYAN, NdviTuvali, lazerOynat, ndviRenk, ndviSinifi, type UyduHata, type UyduSonuc } from './uyduTarama';

type UyduDurum = { durum: 'bekliyor' | 'taraniyor' | 'hazir' | 'hata'; v?: UyduSonuc; hata?: string; gunes?: UyduSonuc['gunes'] };
const ONBELLEK_SAAT = 6;

/** Aynı oturumda aynı tarla için uydu verisini bir kez çek */
function uyduGetir(id: string): Promise<UyduSonuc | UyduHata> {
  const anahtar = `hs-uydu-${id}`;
  try {
    const k = sessionStorage.getItem(anahtar);
    if (k) {
      const { t, r } = JSON.parse(k) as { t: number; r: UyduSonuc | UyduHata };
      if (Date.now() - t < ONBELLEK_SAAT * 36e5) return Promise.resolve(r);
    }
  } catch {}
  return fetch('/api/uydu', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tarlaId: id }) })
    .then(async (x) => ((await x.json().catch(() => null)) ?? { hata: 'Uydu verisi alınamadı.' }) as UyduSonuc | UyduHata)
    .catch(() => ({ hata: 'Uydu verisi alınamadı. Bağlantınızı kontrol edin.' }))
    .then((r) => {
      if ('ndvi' in r) try { sessionStorage.setItem(anahtar, JSON.stringify({ t: Date.now(), r })); } catch {}
      return r;
    });
}

export type PanelVerisi = {
  id: string;
  ad: string;
  rozetler: string[];
  alanDa: number | null;
  sinir: Sinir;
  plan: NumunePlani | null;
  indeks: number | null;
  sinifAd: string | null;
  sinifRenk: string | null;
  analizId: string | null;
  analizTarihi: string | null;
  analizSayisi: number;
  seyir: { tarih: string; indeks: number }[];
  dikkat: { ad: string; etiket: string; ton: 'sorun' | 'dikkat' }[];
};

const UYDU = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ETIKET = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
const LIME = '#c8f169';

const cam = 'rounded-[22px] border border-white/10 bg-[#141813]/80 p-5 shadow-[0_24px_60px_-30px_rgba(0,0,0,.9)] backdrop-blur-xl';

/** Tarlanın dış halkaları (maske deliği ve sınır çizgisi için) */
function disHalkalar(s: Sinir): Position[][] {
  return s.type === 'Polygon' ? [s.coordinates[0]] : s.coordinates.map((p) => p[0]);
}

function sinirKutusu(s: Sinir): [[number, number], [number, number]] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const h of disHalkalar(s)) for (const [x, y] of h) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  return [[a, b], [c, d]];
}

/** Bölgeler (plan yoksa tarlanın tamamı tek parça) */
function bolgeKatmani(v: PanelVerisi): FeatureCollection<Polygon | MultiPolygon> {
  const b = v.plan?.bolgeler ?? [];
  if (!b.length) return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { renk: LIME }, geometry: v.sinir }] };
  return {
    type: 'FeatureCollection',
    features: b.map((z, k) => ({ type: 'Feature', properties: { renk: BOLGE_RENKLERI[k % BOLGE_RENKLERI.length] }, geometry: z.sinir })),
  };
}

function noktaKatmani(v: PanelVerisi): FeatureCollection {
  const f: Feature[] = [];
  for (const z of v.plan?.bolgeler ?? [])
    for (const n of z.noktalar)
      f.push({ type: 'Feature', properties: { d: n.alindi ? 'alindi' : n.atlandi ? 'atlandi' : 'bekliyor' }, geometry: { type: 'Point', coordinates: [n.lng, n.lat] } });
  return { type: 'FeatureCollection', features: f };
}

/** Bölge etiketinin yeri: bölgedeki noktaların ortası ya da kutunun ortası */
function bolgeMerkezi(z: NumunePlani['bolgeler'][number]): [number, number] {
  if (z.noktalar.length) {
    const x = z.noktalar.reduce((t, n) => t + n.lng, 0) / z.noktalar.length;
    const y = z.noktalar.reduce((t, n) => t + n.lat, 0) / z.noktalar.length;
    return [x, y];
  }
  const [[a, b], [c, d]] = sinirKutusu(z.sinir);
  return [(a + c) / 2, (b + d) / 2];
}

export function TarlaPaneli({ v }: { v: PanelVerisi }) {
  const tx = useTx();
  const kap = useRef<HTMLDivElement>(null);
  const harita = useRef<maplibregl.Map | null>(null);
  const [ucBoyut, setUcBoyut] = useState(true);
  const [katmanAcik, setKatmanAcik] = useState(true);
  const isaretler = useRef<maplibregl.Marker[]>([]);
  const efekt = useRef<HTMLCanvasElement>(null);
  const ndviRef = useRef<NdviTuvali | null>(null);
  const iptalRef = useRef<(() => void) | null>(null);
  const [uydu, setUydu] = useState<UyduDurum>({ durum: 'bekliyor' });
  const [ndviAcik, setNdviAcik] = useState(false);
  /** Harita kurulumundan taramayı başlatmak için (her çizimde güncel işleve bakar) */
  const baslatRef = useRef<(goruldu: boolean) => void>(() => {});

  const plan = v.plan?.bolgeler?.length ? v.plan : null;
  const toplam = plan ? plan.bolgeler.reduce((t, b) => t + ilerleme(b).toplam, 0) : 0;
  const biten = plan ? plan.bolgeler.reduce((t, b) => t + ilerleme(b).biten, 0) : 0;
  const alan = v.alanDa ?? alanDekar(v.sinir);

  const dolgu = () => {
    const genis = (kap.current?.clientWidth ?? 0) >= 900;
    return genis ? { top: 110, bottom: 230, left: 400, right: 100 } : { top: 110, bottom: 30, left: 30, right: 80 };
  };

  useEffect(() => {
    if (!kap.current) return;
    const kutu = sinirKutusu(v.sinir);
    const merkez: [number, number] = [(kutu[0][0] + kutu[1][0]) / 2, (kutu[0][1] + kutu[1][1]) / 2];
    const h = new maplibregl.Map({
      container: kap.current,
      center: merkez,
      zoom: 11,
      pitch: 0,
      bearing: 0,
      maxPitch: 70,
      attributionControl: false,
      // Sayfa kaydırılırken harita yakalamasın: telefonda iki parmak, bilgisayarda Ctrl + tekerlek
      cooperativeGestures: true,
      locale: {
        'CooperativeGesturesHandler.WindowsHelpText': tx('Yakınlaştırmak için Ctrl tuşuna basılı tutup kaydırın'),
        'CooperativeGesturesHandler.MacHelpText': tx('Yakınlaştırmak için ⌘ tuşuna basılı tutup kaydırın'),
        'CooperativeGesturesHandler.MobileHelpText': tx('Haritayı oynatmak için iki parmak kullanın'),
      },
      style: {
        version: 8,
        sources: {
          uydu: { type: 'raster', tiles: [UYDU], tileSize: 256, maxzoom: 19 },
          etiket: { type: 'raster', tiles: [ETIKET], tileSize: 256, maxzoom: 19 },
        },
        layers: [
          { id: 'uydu', type: 'raster', source: 'uydu', paint: { 'raster-saturation': -0.1, 'raster-contrast': 0.08 } },
          { id: 'etiket', type: 'raster', source: 'etiket', paint: { 'raster-opacity': 0.6 } },
        ],
        sky: { 'sky-color': '#0d0f0c', 'horizon-color': '#2a3326', 'fog-color': '#0d0f0c', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.85 },
      },
    });
    harita.current = h;
    h.on('load', () => {
      // Tarlanın dışını karart: tarla öne çıksın
      const dunya: Position[] = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
      h.addSource('maske', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [dunya, ...disHalkalar(v.sinir).map((r) => [...r].reverse())] } } });
      h.addLayer({ id: 'maske', type: 'fill', source: 'maske', paint: { 'fill-color': '#070906', 'fill-opacity': 0.5 } });
      h.addSource('bolge', { type: 'geojson', data: bolgeKatmani(v) });
      h.addLayer({ id: 'bolge-dolgu', type: 'fill', source: 'bolge', paint: { 'fill-color': ['get', 'renk'], 'fill-opacity': 0.22 } });
      h.addLayer({ id: 'bolge-cizgi', type: 'line', source: 'bolge', paint: { 'line-color': ['get', 'renk'], 'line-width': 1.4, 'line-opacity': 0.9 } });
      h.addSource('sinir', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: v.sinir } });
      h.addLayer({ id: 'parilti', type: 'line', source: 'sinir', paint: { 'line-color': LIME, 'line-width': 14, 'line-blur': 10, 'line-opacity': 0.55 } });
      h.addLayer({ id: 'sinir', type: 'line', source: 'sinir', paint: { 'line-color': '#effcc9', 'line-width': 2.2 } });
      h.addSource('nokta', { type: 'geojson', data: noktaKatmani(v) });
      h.addLayer({
        id: 'nokta',
        type: 'circle',
        source: 'nokta',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 2.5, 17, 6],
          'circle-color': ['match', ['get', 'd'], 'alindi', '#4ade80', 'atlandi', '#9ca3af', '#fde047'],
          'circle-stroke-color': '#0d0f0c',
          'circle-stroke-width': 1.2,
          'circle-pitch-alignment': 'map',
        },
      });
      // Bölge harfleri
      for (const [k, z] of (plan?.bolgeler ?? []).entries()) {
        const el = document.createElement('div');
        el.className = 'grid h-8 w-8 place-items-center rounded-full border border-white/40 text-sm font-bold text-[#0d0f0c] shadow-lg';
        el.style.background = BOLGE_RENKLERI[k % BOLGE_RENKLERI.length];
        el.textContent = bolgeKodu(k);
        isaretler.current.push(new maplibregl.Marker({ element: el }).setLngLat(bolgeMerkezi(z)).addTo(h));
      }
      // Açılış: tarlaya süzülerek in ve eğ
      h.fitBounds(kutu, { padding: dolgu(), pitch: 52, bearing: -18, duration: 2600, maxZoom: 18 });
      // Süzülme bitince uydu taraması: oturumda ilk açılışta lazerle, sonra doğrudan
      h.once('moveend', () => {
        let goruldu = false;
        try { goruldu = sessionStorage.getItem(`hs-tarandi-${v.id}`) === '1'; } catch {}
        baslatRef.current(goruldu);
      });
    });
    return () => {
      iptalRef.current?.();
      h.remove();
      harita.current = null;
    };
    // Harita bir kez kurulur; veriler sayfa yenilenince yeniden gelir
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const gorunurluk = (katmanlar: string[], acik: boolean) => {
    const h = harita.current;
    if (!h?.isStyleLoaded()) return;
    for (const k of katmanlar) if (h.getLayer(k)) h.setLayoutProperty(k, 'visibility', acik ? 'visible' : 'none');
  };

  /** NDVI tuvalini haritaya koy (bölge çizgilerinin altına) */
  const ndviKoy = (t: NdviTuvali) => {
    const h = harita.current;
    if (!h) return;
    ndviRef.current = t;
    if (h.getLayer('ndvi')) h.removeLayer('ndvi');
    if (h.getSource('ndvi')) h.removeSource('ndvi');
    h.addSource('ndvi', { type: 'canvas', canvas: t.tuval, coordinates: t.v.koseler, animate: true });
    h.addLayer({ id: 'ndvi', type: 'raster', source: 'ndvi', paint: { 'raster-opacity': 0.92, 'raster-resampling': 'linear', 'raster-fade-duration': 0 } }, 'bolge-cizgi');
    if (h.getLayer('bolge-dolgu')) h.setPaintProperty('bolge-dolgu', 'fill-opacity', 0.03);
    setNdviAcik(true);
  };

  const sonucIsle = (r: UyduSonuc | UyduHata) =>
    setUydu('ndvi' in r ? { durum: 'hazir', v: r, gunes: r.gunes } : { durum: 'hata', hata: r.hata, gunes: r.gunes ?? null });

  const durdur = () => {
    const kaynak = harita.current?.getSource('ndvi') as maplibregl.CanvasSource | undefined;
    kaynak?.pause();
  };

  /** Animasyonsuz: veriyi al, haritayı tamamen boya */
  const dogrudanGoster = () => {
    setUydu((u) => ({ ...u, durum: 'taraniyor' }));
    uyduGetir(v.id).then((r) => {
      sonucIsle(r);
      if (!('ndvi' in r) || !harita.current) return;
      const t = new NdviTuvali(r);
      t.boya(Infinity);
      ndviKoy(t);
      requestAnimationFrame(durdur);
    });
  };

  /** Lazerle tarama: kilit → iniş → çarpma → merkezden yayılan NDVI dalgası */
  const tara = () => {
    const h = harita.current;
    if (!h || !efekt.current) return;
    iptalRef.current?.();
    setUydu((u) => ({ ...u, durum: 'taraniyor' }));
    const soz = uyduGetir(v.id);
    const kutu = sinirKutusu(v.sinir);
    iptalRef.current = lazerOynat({
      harita: h,
      tuval: efekt.current,
      hedef: [(kutu[0][0] + kutu[1][0]) / 2, (kutu[0][1] + kutu[1][1]) / 2],
      kutu,
      veri: soz.then((r) => ('ndvi' in r ? new NdviTuvali(r) : null)),
      dalgaBasladi: (t) => {
        t.boya(0);
        ndviKoy(t);
        h.easeTo({ bearing: h.getBearing() + 9, duration: 2600, easing: (x) => 1 - Math.pow(1 - x, 2) });
      },
      dalga: (R) => ndviRef.current?.boya(R),
      bitti: async (ok) => {
        iptalRef.current = null;
        if (ok) {
          ndviRef.current?.boya(Infinity);
          requestAnimationFrame(durdur);
          try { sessionStorage.setItem(`hs-tarandi-${v.id}`, '1'); } catch {}
        }
        sonucIsle(await soz);
      },
      yazi: { kilit: tx('HEDEF KİLİTLENİYOR'), aliniyor: tx('UYDU VERİSİ ALINIYOR'), taraniyor: tx('TARLA TARANIYOR') },
    });
  };

  useEffect(() => {
    baslatRef.current = (goruldu) => (goruldu ? dogrudanGoster() : tara());
  });

  const ndviGizle = () => {
    const h = harita.current;
    if (h?.getLayer('ndvi')) h.setLayoutProperty('ndvi', 'visibility', 'none');
    if (h?.getLayer('bolge-dolgu')) h.setPaintProperty('bolge-dolgu', 'fill-opacity', 0.22);
    setNdviAcik(false);
  };

  const ortala = (pitch = ucBoyut ? 52 : 0) =>
    harita.current?.fitBounds(sinirKutusu(v.sinir), { padding: dolgu(), pitch, bearing: pitch ? -18 : 0, duration: 1200, maxZoom: 18 });


  const islem = (k: 'uydu' | 'katman' | '3b' | 'ortala') => {
    if (k === 'uydu') {
      if (uydu.durum === 'taraniyor') return;
      if (ndviAcik) ndviGizle();
      else tara();
    } else if (k === 'katman') {
      const acik = !katmanAcik;
      setKatmanAcik(acik);
      gorunurluk(['bolge-dolgu', 'bolge-cizgi', 'nokta'], acik);
      for (const m of isaretler.current) m.getElement().style.display = acik ? '' : 'none';
    } else if (k === '3b') {
      setUcBoyut(!ucBoyut);
      ortala(ucBoyut ? 0 : 52);
    } else ortala();
  };

  /* -------- sonraki adım -------- */
  const sonraki = !plan
    ? { href: `/tarlalar/${v.id}/harita`, ad: tx('Numune planını oluştur'), d: tx('Bölgeleri ve numune noktalarını hazırlayalım.') }
    : !plan.bitti
      ? { href: `/tarlalar/${v.id}/numune`, ad: tx('Numune almaya devam'), d: tx('{a} bölge · {b}/{c} nokta tamamlandı', { a: plan.bolgeler.length, b: biten, c: toplam }) }
      : v.analizId && v.analizSayisi
        ? { href: `/tarlalar/${v.id}/analiz/${v.analizId}`, ad: tx('Analizi ve reçeteyi aç'), d: tx('Son analizin yorumu ve gübre planı hazır.') }
        : { href: `/tarlalar/${v.id}/analiz/yeni`, ad: tx('Analiz sonucunu yükle'), d: tx('Laboratuvar sonucu gelince yükleyin; gübre planını çıkaralım.') };

  /** Tek dokunuşla gidilecek yerler */
  const kisayollar = [
    { href: plan ? `/tarlalar/${v.id}/numune` : `/tarlalar/${v.id}/harita`, i: Route, ad: tx('Numune al') },
    v.analizId
      ? { href: `/tarlalar/${v.id}/analiz/${v.analizId}`, i: Sprout, ad: tx('Gübre reçetesi') }
      : { href: `/tarlalar/${v.id}/analiz/yeni`, i: FilePlus2, ad: tx('Analiz yükle') },
    { href: `/tarlalar/${v.id}/su/yeni`, i: Droplets, ad: tx('Su analizi') },
    { href: `/tarlalar/${v.id}/harita`, i: Layers, ad: tx('Sınırı düzenle') },
  ];

  return (
    <div className="relative flex flex-col overflow-hidden rounded-[32px] bg-[#0d0f0c] text-white lg:block lg:h-[780px]">
      {/* Harita */}
      <div className="relative h-[52vh] min-h-[340px] lg:absolute lg:inset-0 lg:h-auto">
        <div ref={kap} className="!absolute inset-0 h-full w-full" />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-[#0d0f0c]/90 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#0d0f0c]/90 to-transparent lg:h-52" />
        <p className="pointer-events-none absolute bottom-2 right-4 z-10 text-[10px] text-white/45 lg:bottom-1.5">{tx('Uydu görüntüsü')}: Esri, Maxar, Earthstar Geographics</p>

        <canvas ref={efekt} className="pointer-events-none absolute inset-0 z-[5] h-full w-full" aria-hidden />

        {/* Harita düğmeleri */}
        <div className="absolute right-4 top-1/2 z-10 flex -translate-y-1/2 flex-col gap-1 rounded-full border border-white/10 bg-[#141813]/80 p-1.5 backdrop-blur-xl">
          {(
            [
              { k: 'uydu', i: Satellite, ad: tx('Uydu taraması'), acik: ndviAcik },
              { k: 'katman', i: Layers, ad: tx('Bölgeler ve noktalar'), acik: katmanAcik },
              { k: '3b', i: ucBoyut ? Box : Square, ad: ucBoyut ? tx('3B görünüm') : tx('Düz görünüm'), acik: ucBoyut },
              { k: 'ortala', i: LocateFixed, ad: tx('Tarlaya dön'), acik: false },
            ] as const
          ).map(({ k, i: Ikon, ad, acik }) => (
            <button
              key={k}
              type="button"
              onClick={() => islem(k)}
              title={ad}
              aria-label={ad}
              aria-pressed={acik}
              className={`grid h-10 w-10 place-items-center rounded-full transition ${acik ? 'bg-[#c8f169] text-[#0d0f0c]' : 'text-white/80 hover:bg-white/10'}`}
            >
              <Ikon size={18} />
            </button>
          ))}
        </div>
      </div>

      {/* Üst: ad ve iki düğme */}
      <div className="absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-4 p-5 sm:p-7">
        <div className="min-w-0">
          <h1 className="truncate font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">{tx(v.ad)}</h1>
          <p className="mt-1.5 truncate text-sm text-white/65">{[...v.rozetler, tx.alan(alan)].join(' · ')}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Link href={`/tarlalar/${v.id}/duzenle`} title={tx('Düzenle')} aria-label={tx('Düzenle')} className="grid h-10 w-10 place-items-center rounded-full border border-white/15 bg-black/30 backdrop-blur hover:bg-white/10">
            <Pencil size={16} />
          </Link>
          <Link href={`/tarlalar/${v.id}/analiz/yeni`} aria-label={tx('Toprak analizi ekle')} className="inline-flex h-10 items-center gap-2 rounded-full bg-[#c8f169] px-3 text-sm font-bold text-[#0d0f0c] hover:bg-[#d8f78e] sm:px-4">
            <FilePlus2 size={16} /> <span className="hidden sm:inline">{tx('Toprak analizi ekle')}</span>
          </Link>
        </div>
      </div>

      {/* Sol: toprak sağlığı ve bölgeler */}
      <div className="relative z-10 order-2 grid gap-3 p-4 pt-0 sm:grid-cols-2 lg:absolute lg:bottom-6 lg:left-5 lg:top-[120px] lg:flex lg:w-[340px] lg:flex-col lg:overflow-y-auto lg:p-0 lg:[scrollbar-width:none]">
        <div className="hidden lg:block lg:flex-1" aria-hidden />
        <UyduKarnesi u={uydu} />
        <TopSagligi v={v} />
        {plan && <Bolgeler plan={plan} uydu={uydu.v} />}
      </div>

      {/* Sağ alt: sonraki adım ve kısayollar */}
      <div className="relative z-10 order-1 grid gap-3 p-4 sm:grid-cols-2 lg:absolute lg:bottom-6 lg:right-20 lg:w-[min(600px,calc(100%-470px))] lg:p-0">
        <div className={`${cam} flex flex-col`}>
          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-white/50">{tx('Sonraki adım')}</span>
          <span className="mt-3 block font-display text-xl font-medium">{sonraki.ad}</span>
          <span className="mt-1 block text-sm leading-6 text-white/60">{sonraki.d}</span>
          {plan && !plan.bitti && (
            <span className="mt-3 block h-1.5 overflow-hidden rounded-full bg-white/10">
              <span className="block h-full rounded-full bg-[#c8f169]" style={{ width: `${toplam ? Math.round((biten / toplam) * 100) : 0}%` }} />
            </span>
          )}
          <div className="mt-auto pt-4">
            <Link href={sonraki.href} className="inline-flex items-center gap-1.5 rounded-full bg-[#c8f169] px-4 py-2 text-sm font-bold text-[#0d0f0c] hover:bg-[#d8f78e]">
              {tx('Devam')} <ArrowRight size={15} />
            </Link>
          </div>
        </div>
        <div className={cam}>
          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-white/50">{tx('Kısayollar')}</span>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {kisayollar.map(({ href, i: Ikon, ad }) => (
              <Link key={href} href={href} className="flex items-center gap-2.5 rounded-2xl bg-white/[0.06] px-3 py-2.5 text-sm font-semibold transition hover:bg-white/[0.12]">
                <Ikon size={17} className="shrink-0 text-[#c8f169]" />
                <span className="leading-tight">{ad}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- kartlar ---------------- */

function TopSagligi({ v }: { v: PanelVerisi }) {
  const tx = useTx();
  const CIZGI = 30;
  const dolu = v.indeks == null ? 0 : Math.round((v.indeks / 100) * CIZGI);
  const renk = v.indeks != null && v.indeks < 40 && v.sinifRenk ? v.sinifRenk : LIME;
  return (
    <div className={cam}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-[0.2em] text-white/50">{tx('Toprak sağlığı')}</span>
        {v.analizTarihi && <span className="text-[11px] text-white/45">{v.analizTarihi}</span>}
      </div>
      <div className="mt-2 flex items-center gap-4">
        <svg viewBox="0 0 160 92" className="w-[120px] shrink-0" aria-hidden>
          {Array.from({ length: CIZGI }, (_, k) => {
            const a = Math.PI - (k / (CIZGI - 1)) * Math.PI;
            return (
              <line
                key={k}
                x1={80 + Math.cos(a) * 58}
                y1={84 - Math.sin(a) * 58}
                x2={80 + Math.cos(a) * 74}
                y2={84 - Math.sin(a) * 74}
                strokeWidth={3}
                strokeLinecap="round"
                stroke={k < dolu ? renk : 'rgba(255,255,255,.14)'}
              />
            );
          })}
          <text x="80" y="82" textAnchor="middle" fill="white" fontSize="26" fontWeight="600">{v.indeks == null ? '—' : v.indeks}</text>
        </svg>
        <div className="min-w-0 text-sm leading-6">
          {v.indeks == null ? (
            <span className="text-white/60">{tx('Analiz yüklenince toprak kalite indeksi burada görünecek.')}</span>
          ) : (
            <>
              <span className="block font-semibold">{v.sinifAd ? tx(v.sinifAd) : tx('Kalite indeksi')}</span>
              {v.dikkat.length === 0 ? (
                <span className="text-[#9be7a5]">{tx('Belirgin bir sorun yok.')}</span>
              ) : (
                <span className="text-white/60">
                  {tx('İlgi bekleyen:')} <span className="text-white">{v.dikkat.slice(0, 3).map((d) => d.ad).join(', ')}</span>
                </span>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Bolgeler({ plan, uydu }: { plan: NumunePlani; uydu?: UyduSonuc }) {
  const tx = useTx();
  const yesillik = new Map(uydu?.bolgeler.map((b) => [b.kod, b.ndvi]) ?? []);
  return (
    <div className={cam}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-[0.2em] text-white/50">{tx('Bölgeler')}</span>
        <span className="text-[11px] text-white/45">{plan.derin ? '0–30 · 30–60 cm' : '0–30 cm'}</span>
      </div>
      <ul className="mt-3 space-y-2.5">
        {plan.bolgeler.map((b, k) => {
          const i = ilerleme(b);
          const renk = BOLGE_RENKLERI[k % BOLGE_RENKLERI.length];
          const durum = b.torbalandi ? tx('Torbalandı') : i.biten === i.toplam ? tx('Torbalanacak') : i.biten ? `${i.biten}/${i.toplam}` : tx('Bekliyor');
          return (
            <li key={b.kod}>
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-bold text-[#0d0f0c]" style={{ background: renk }}>{b.kod}</span>
                  <span className="truncate">{tx.alan(b.alanDa)}</span>
                  <BolgeYesilligi n={yesillik.get(b.kod)} ort={uydu?.ortalama} />
                </span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${b.torbalandi ? 'bg-[#4ade80]/15 text-[#86efac]' : 'bg-white/10 text-white/70'}`}>{durum}</span>
              </div>
              <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-white/10">
                <span className="block h-full rounded-full" style={{ width: `${i.toplam ? (i.biten / i.toplam) * 100 : 0}%`, background: renk }} />
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Bölgenin uydu yeşilliği: renkli nokta + değer; ortalamanın belirgin altındaysa uyarı */
function BolgeYesilligi({ n, ort }: { n?: number; ort?: number }) {
  const tx = useTx();
  if (n == null || ort == null) return null;
  const zayif = ort >= 0.25 && n < ort - 0.08;
  const [r, g, b] = ndviRenk(n);
  return (
    <span title={tx('Uydu yeşilliği (NDVI)')} className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${zayif ? 'bg-[#e25c3c]/20 text-[#ffb4a2]' : 'bg-white/[0.07] text-white/70'}`}>
      <span className="h-2 w-2 rounded-full" style={{ background: `rgb(${r},${g},${b})` }} />
      {n.toFixed(2)}
      {zayif && <span>· {tx('zayıf')}</span>}
    </span>
  );
}

function UyduKarnesi({ u }: { u: UyduDurum }) {
  const tx = useTx();
  const locale = DILLER[tx.dil].locale;
  const sayi = (x: number, k = 1) => x.toLocaleString(locale, { minimumFractionDigits: k, maximumFractionDigits: k });
  const baslik = (
    <div className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-white/50">
        <Satellite size={14} className="text-[#c8f169]" /> {tx('Uydu karnesi')}
      </span>
      {u.v && (
        <span className="text-[11px] text-white/45">
          {new Date(u.v.tarih).toLocaleDateString(locale, { day: 'numeric', month: 'short' })} · Sentinel-2
        </span>
      )}
    </div>
  );
  const gunes = u.gunes && (u.gunes.buAy != null || u.gunes.yillik != null) && (
    <div className="mt-3 flex items-center gap-2 rounded-2xl bg-white/[0.06] px-3 py-2 text-xs text-white/70">
      <Sun size={15} className="shrink-0 text-[#f2c14e]" />
      <span>
        {tx('Güneş ışınımı')}: {u.gunes.buAy != null && <b className="text-white">{tx('bu ay {a}', { a: sayi(u.gunes.buAy) })}</b>}
        {u.gunes.buAy != null && u.gunes.yillik != null && ' · '}
        {u.gunes.yillik != null && tx('yıllık {a}', { a: sayi(u.gunes.yillik) })} kWh/m²/{tx('gün')}
      </span>
    </div>
  );

  if (u.durum === 'bekliyor' || (u.durum === 'taraniyor' && !u.v)) {
    return (
      <div className={cam}>
        {baslik}
        <p className="mt-3 text-sm text-white/60">{tx('Tarla uydudan taranıyor…')}</p>
        <span className="mt-3 block h-1 overflow-hidden rounded-full bg-white/10">
          <span className="block h-full w-1/3 animate-[tarama_1.4s_ease-in-out_infinite] rounded-full bg-[#c8f169]" />
        </span>
      </div>
    );
  }
  if (u.durum === 'hata' || !u.v) {
    return (
      <div className={cam}>
        {baslik}
        <p className="mt-3 text-sm leading-6 text-white/65">{tx(u.hata ?? 'Uydu verisi alınamadı.')}</p>
        {gunes}
      </div>
    );
  }
  const v = u.v;
  const sinif = ndviSinifi(v.ortalama);
  const konum = Math.max(0, Math.min(100, (v.ortalama / 0.8) * 100));
  const bos = sinif.ton === 'bos';
  return (
    <div className={cam}>
      {baslik}
      <div className="mt-3 flex items-end justify-between gap-3">
        <div>
          <span className="block font-display text-[2rem] font-medium leading-none">{sayi(v.ortalama, 2)}</span>
          <span className="mt-1 block text-[11px] uppercase tracking-[0.16em] text-white/45">NDVI · {tx('bitki yeşilliği')}</span>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${sinif.ton === 'iyi' ? 'bg-[#4ade80]/15 text-[#86efac]' : sinif.ton === 'orta' ? 'bg-[#f2c14e]/15 text-[#f7d98b]' : sinif.ton === 'zayif' ? 'bg-[#e25c3c]/20 text-[#ffb4a2]' : 'bg-white/10 text-white/70'}`}>
          {tx(sinif.ad)}
        </span>
      </div>
      <div className="relative mt-3 h-2 rounded-full" style={{ background: NDVI_GRADYAN }}>
        <span className="absolute top-1/2 h-4 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_2px_rgba(13,15,12,.8)]" style={{ left: `${konum}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-white/40">
        <span>{tx('Çıplak toprak')}</span>
        <span>{tx('Gür bitki')}</span>
      </div>
      <p className="mt-3 text-sm leading-6 text-white/70">
        {bos
          ? tx('Tarla şu an boş ya da bitki yeni çıkıyor. Bitki 3–4 haftalık olunca harita zayıf yerleri göstermeye başlar.')
          : v.zayifOran >= 5
            ? tx('Tarlanın %{a} kadarı ortalamanın belirgin altında. Bu yerler azot eksikliği, susuzluk ya da sıkışma olabilir; gidip bakın.', { a: v.zayifOran })
            : tx('Gelişme tarlaya dengeli dağılmış; belirgin zayıf bir yer yok.')}
      </p>
      {gunes}
    </div>
  );
}
