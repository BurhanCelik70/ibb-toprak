'use client';
/**
 * Tarla sınırını işaretleme ve bölgelere ayırma.
 * 1) Sınır: uydu haritasında köşelere dokunarak ya da tarlanın kenarında yürüyerek (GPS)
 * 2) Bölgeler: tarla dekarına göre önerilen sayıda eşit alanlı şerit; çiftçi sayıyı değiştirebilir
 * 3) Kayıt: sınır + numune planı tarlaya yazılır, saha moduna geçilir
 */
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type * as LT from 'leaflet';
import { Footprints, Loader2, LocateFixed, Minus, Plus, Search, Trash2, Undo2 } from 'lucide-react';
import { useTx } from '@/components/DilSaglayici';
import { createClient } from '@/lib/supabase/client';
import {
  BOLGE_ETIKETLERI,
  BOLGE_RENKLERI,
  EN_COK_BOLGE,
  EN_KUCUK_BOLGE_DA,
  alanDekar,
  bolgeKodu,
  cokgenYap,
  gorusOku,
  gorusSil,
  izdenKoseler,
  onerilenBolgeSayisi,
  planYap,
  seritlereBol,
  type Konum,
  type NumunePlani,
  type Sinir,
} from '@/lib/harita';
import { pointOnFeature, polygon, simplify } from '@turf/turf';
import { konumHatasi, konumIsareti, konumVar, leafletYukle, uyduHaritasi, type L } from './haritaTemel';

type Props = {
  tarla: { id: string; ad: string; il: string | null; ilce: string | null; sinir?: Sinir | null; numune?: NumunePlani | null };
};

const ilkKoseler = (g?: Sinir | null): Konum[] => {
  if (!g) return [];
  const h = (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0]) as Konum[];
  return h.slice(0, -1);
};

export function TarlaCizim({ tarla }: Props) {
  const tx = useTx();
  const router = useRouter();
  const kap = useRef<HTMLDivElement>(null);
  const Lr = useRef<L | null>(null);
  const harita = useRef<LT.Map | null>(null);
  const katman = useRef<LT.LayerGroup | null>(null);
  const konum = useRef<ReturnType<typeof konumIsareti> | null>(null);
  const izId = useRef<number | null>(null);

  const [adim, setAdim] = useState<'ciz' | 'bolge'>('ciz');
  const [koseler, setKoseler] = useState<Konum[]>(() => ilkKoseler(tarla.sinir));
  const [iz, setIz] = useState<Konum[] | null>(null); // yürüme modunda kaydedilen GPS izi
  const [hazir, setHazir] = useState(false);
  const [mesaj, setMesaj] = useState<string | null>(null);
  const [konumAraniyor, setKonumAraniyor] = useState(false);
  const [bolgeSayisi, setBolgeSayisi] = useState<number | null>(null);
  const [etiketler, setEtiketler] = useState<Record<string, string[]>>({});
  const [derin, setDerin] = useState(!!tarla.numune?.derin);
  const [kaydediliyor, setKaydediliyor] = useState(false);
  const [arama, setArama] = useState('');
  const [araniyor, setAraniyor] = useState(false);

  const cokgen = cokgenYap(koseler);
  const dekar = cokgen.sinir ? alanDekar(cokgen.sinir) : 0;
  const sayi = bolgeSayisi ?? onerilenBolgeSayisi(dekar);
  const bolgeler = adim === 'bolge' && cokgen.sinir ? seritlereBol(cokgen.sinir, sayi) : [];
  const ilerlemeVar = !!tarla.numune?.bolgeler.some((b) => b.noktalar.some((n) => n.alindi || n.atlandi));

  /* ---------------- harita kurulumu ---------------- */
  useEffect(() => {
    let iptal = false;
    leafletYukle().then((L) => {
      if (iptal || !kap.current || harita.current) return;
      Lr.current = L;
      const h = uyduHaritasi(L, kap.current, tx);
      harita.current = h;
      katman.current = L.layerGroup().addTo(h);
      konum.current = konumIsareti(L, h);
      const k = ilkKoseler(tarla.sinir);
      if (k.length >= 3) h.fitBounds(L.latLngBounds(k.map(([x, y]) => [y, x] as [number, number])), { padding: [40, 40] });
      else {
        // Ana sayfa haritasında bakılan yerden başla
        const g = gorusOku();
        if (g) h.setView([g.lat, g.lng], Math.max(g.z, 14));
      }
      setHazir(true);
    });
    return () => {
      iptal = true;
      if (izId.current != null) navigator.geolocation.clearWatch(izId.current);
      harita.current?.remove();
      harita.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- dokunarak köşe ekleme ---------------- */
  useEffect(() => {
    const h = harita.current;
    if (!h || !hazir) return;
    const tikla = (e: LT.LeafletMouseEvent) => {
      if (adim !== 'ciz' || iz) return;
      setKoseler((k) => [...k, [+e.latlng.lng.toFixed(7), +e.latlng.lat.toFixed(7)]]);
    };
    h.on('click', tikla);
    return () => { h.off('click', tikla); };
  }, [hazir, adim, iz]);

  /* ---------------- çizim ---------------- */
  useEffect(() => {
    const L = Lr.current, g = katman.current;
    if (!hazir || !L || !g) return;
    const cokgen = cokgenYap(koseler);
    const bolgeler = adim === 'bolge' && cokgen.sinir ? seritlereBol(cokgen.sinir, sayi) : [];
    g.clearLayers();
    const ll = (k: Konum) => [k[1], k[0]] as [number, number];
    if (adim === 'ciz') {
      if (iz && iz.length) L.polyline(iz.map(ll), { color: '#facc15', weight: 4, dashArray: '6 6' }).addTo(g);
      if (koseler.length >= 2) {
        L.polygon(koseler.map(ll), {
          color: cokgen.hata && koseler.length >= 3 ? '#ef4444' : '#facc15',
          weight: 3,
          fillColor: '#facc15',
          fillOpacity: 0.18,
          interactive: false,
        }).addTo(g);
      }
      koseler.forEach((k, i) => {
        const m = L.marker(ll(k), {
          draggable: true,
          icon: L.divIcon({
            className: '',
            html: `<div style="width:22px;height:22px;border-radius:50%;background:${i === 0 ? '#facc15' : '#fff'};border:3px solid #1f2937;box-shadow:0 1px 4px rgba(0,0,0,.5)"></div>`,
            iconSize: [22, 22],
            iconAnchor: [11, 11],
          }),
        }).addTo(g);
        m.on('dragend', () => {
          const p = m.getLatLng();
          setKoseler((ks) => ks.map((x, j) => (j === i ? [+p.lng.toFixed(7), +p.lat.toFixed(7)] : x)));
        });
      });
    } else if (cokgen.sinir) {
      L.geoJSON(cokgen.sinir, { style: { color: '#fff', weight: 3, fill: false }, interactive: false }).addTo(g);
      bolgeler.forEach((b, i) => {
        const renk = BOLGE_RENKLERI[i % BOLGE_RENKLERI.length];
        L.geoJSON(b, { style: { color: renk, weight: 2, fillColor: renk, fillOpacity: 0.35 }, interactive: false }).addTo(g);
        // Etiket bölgenin içinde kalan bir noktaya (eğik şeritlerde kutu merkezi komşu bölgeye düşebilir)
        const [mx, my] = pointOnFeature({ type: 'Feature', properties: {}, geometry: b }).geometry.coordinates;
        const merkez: [number, number] = [my, mx];
        L.marker(merkez, {
          interactive: false,
          icon: L.divIcon({
            className: '',
            html: `<div style="transform:translate(-50%,-50%);display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:34px;padding:0 8px;border-radius:17px;background:${renk};color:#111;font:800 16px system-ui;border:2px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.5);white-space:nowrap">${bolgeKodu(i)} · ${tx.alan(alanDekar(b))}</div>`,
            iconSize: [0, 0],
          }),
        }).addTo(g);
      });
    }
  }, [hazir, adim, koseler, iz, sayi, tx]);


  /* ---------------- konum ---------------- */
  const konumumaGit = () => {
    if (!konumVar()) return setMesaj(tx('Bu cihazda konum desteklenmiyor.'));
    setKonumAraniyor(true);
    setMesaj(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setKonumAraniyor(false);
        konum.current?.guncelle(p.coords.latitude, p.coords.longitude, p.coords.accuracy);
        harita.current?.setView([p.coords.latitude, p.coords.longitude], 17);
      },
      (e) => { setKonumAraniyor(false); setMesaj(konumHatasi(e, tx)); },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 },
    );
  };

  const yurumeBasla = () => {
    if (!konumVar()) return setMesaj(tx('Bu cihazda konum desteklenmiyor.'));
    setMesaj(null);
    setKoseler([]);
    setIz([]);
    izId.current = navigator.geolocation.watchPosition(
      (p) => {
        konum.current?.guncelle(p.coords.latitude, p.coords.longitude, p.coords.accuracy);
        // Doğruluğu kötü okumaları (30 m'den kötü) atla
        if (p.coords.accuracy > 30) return;
        const k: Konum = [+p.coords.longitude.toFixed(7), +p.coords.latitude.toFixed(7)];
        setIz((z) => {
          const yeni = [...(z ?? []), k];
          if (yeni.length === 1) harita.current?.setView([k[1], k[0]], 18);
          return yeni;
        });
      },
      (e) => setMesaj(konumHatasi(e, tx)),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 },
    );
  };

  const yurumeBitir = () => {
    if (izId.current != null) navigator.geolocation.clearWatch(izId.current);
    izId.current = null;
    const ham = izdenKoseler(iz ?? []);
    setIz(null);
    if (ham.length < 3) return setMesaj(tx('Yeterli konum kaydedilmedi. Tarlanın kenarında biraz daha yürüyüp tekrar deneyin.'));
    // GPS titremesini sadeleştir (≈5 m), köşeleri düzenlenebilir bırak
    const s = simplify(polygon([[...ham, ham[0]]]), { tolerance: 0.00005, highQuality: true });
    setKoseler((s.geometry.coordinates[0] as Konum[]).slice(0, -1));
    setMesaj(tx('Sınır çıkarıldı. Köşeleri sürükleyerek düzeltebilirsiniz.'));
  };

  /* ---------------- yer arama (köy, ilçe) ---------------- */
  const ara = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = arama.trim();
    if (!q) return;
    setAraniyor(true);
    setMesaj(null);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`;
      const r = await fetch(url, { headers: { 'Accept-Language': tx.dil } });
      const j: { lat: string; lon: string }[] = await r.json();
      if (j[0]) harita.current?.setView([+j[0].lat, +j[0].lon], 15);
      else setMesaj(tx('Yer bulunamadı. Köy ya da ilçe adını ilin adıyla birlikte yazın.'));
    } catch {
      setMesaj(tx('Arama yapılamadı. İnternet bağlantınızı kontrol edin.'));
    } finally {
      setAraniyor(false);
    }
  };

  /* ---------------- kayıt ---------------- */
  const kaydet = async () => {
    if (!cokgen.sinir) return;
    if (ilerlemeVar && !confirm(tx('Bu tarlada sahada alınmış numune kayıtları var. Yeni plan oluşturulursa eski noktalar silinir. Devam edilsin mi?')))
      return;
    setKaydediliyor(true);
    setMesaj(null);
    const plan = planYap(cokgen.sinir, bolgeler, derin);
    plan.bolgeler.forEach((b) => { if (etiketler[b.kod]?.length) b.etiketler = etiketler[b.kod]; });
    const { error } = await createClient()
      .from('tarlalar')
      .update({ sinir: cokgen.sinir, numune: plan, alan_dekar: Math.round(dekar * 10) / 10 })
      .eq('id', tarla.id);
    setKaydediliyor(false);
    if (error) {
      setMesaj(
        /sinir|numune|column/i.test(error.message)
          ? tx('Veritabanı güncellemesi eksik: Supabase panelinde guncelleme-harita.sql dosyasını çalıştırın.')
          : tx('Kaydedilemedi') + ': ' + error.message,
      );
      return;
    }
    localStorage.removeItem(`numune-${tarla.id}`);
    gorusSil();
    router.push(`/tarlalar/${tarla.id}/numune`);
    router.refresh();
  };

  const kucukBolge = bolgeler.some((b) => alanDekar(b) < EN_KUCUK_BOLGE_DA) && bolgeler.length > 1;

  return (
    <div className="flex flex-col gap-4">
      <div className="relative overflow-hidden rounded-[24px] border border-[#d9d2c1] bg-[#1b1f1a]">
        <div ref={kap} className="h-[62vh] min-h-[380px] w-full touch-none" />
        {!hazir && (
          <div className="absolute inset-0 grid place-items-center text-white/80">
            <Loader2 className="animate-spin" />
          </div>
        )}
        {/* Üstte: arama ve alan */}
        <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start justify-between gap-2">
          {adim === 'ciz' && !iz && (
            <form onSubmit={ara} className="pointer-events-auto flex min-w-0 flex-1 items-center gap-2 rounded-full bg-white/95 py-1.5 pl-4 pr-1.5 shadow-lg sm:max-w-sm">
              <input
                value={arama}
                onChange={(e) => setArama(e.target.value)}
                placeholder={tx('Köy, ilçe ara…')}
                className="min-w-0 flex-1 bg-transparent text-sm text-[#1d2a22] outline-none"
              />
              <button className="grid h-8 w-8 place-items-center rounded-full bg-[#238f61] text-white" aria-label={tx('Ara')}>
                {araniyor ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
              </button>
            </form>
          )}
          {dekar > 0 && (
            <div className="pointer-events-auto rounded-full bg-[#121410]/85 px-4 py-2 text-sm font-bold text-white shadow-lg backdrop-blur">
              ≈ {tx.alan(dekar)}
            </div>
          )}
        </div>
        {/* Altta: konum düğmesi */}
        {adim === 'ciz' && !iz && (
          <button
            onClick={konumumaGit}
            className="absolute bottom-24 right-3 z-[500] flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm font-bold text-[#1d2a22] shadow-lg"
          >
            {konumAraniyor ? <Loader2 size={17} className="animate-spin" /> : <LocateFixed size={17} />} {tx('Konumuma git')}
          </button>
        )}
        {iz && (
          <div className="absolute inset-x-3 bottom-3 z-[500] rounded-2xl bg-[#121410]/90 p-4 text-white shadow-xl backdrop-blur">
            <p className="text-sm font-bold">{tx('Tarlanın kenarından bir tur yürüyün')}</p>
            <p className="mt-1 text-xs text-white/75">
              {tx('Telefon yürüdüğünüz yolu kaydediyor. Başladığınız yere dönünce "Bitir"e basın.')} ({iz.length} {tx('nokta')})
            </p>
            <button onClick={yurumeBitir} className="mt-3 w-full rounded-full bg-[#facc15] py-3 text-sm font-extrabold text-[#121410]">
              {tx('Bitir')}
            </button>
          </div>
        )}
      </div>

      {mesaj && <p className="rounded-2xl bg-[#fff4e0] px-4 py-3 text-sm font-semibold text-[#7a4b00]">{mesaj}</p>}

      {adim === 'ciz' ? (
        <div className="rounded-[24px] border border-[#e3dccb] bg-white p-5">
          <h2 className="font-display text-xl text-[#17352a]">{tx('1. Tarlanızın sınırını işaretleyin')}</h2>
          <ul className="mt-2 space-y-1.5 text-sm leading-6 text-[#4b5a50]">
            <li>{tx('Tarladaysanız "Konumuma git"e basın; değilseniz köyün adını arayın.')}</li>
            <li>{tx('Uydu görüntüsünde tarlanızı bulun ve köşelerine sırayla dokunun. Köşeleri sürükleyerek düzeltebilirsiniz.')}</li>
            <li>{tx('Ya da tarlanın kenarından yürüyün; telefon sınırı GPS ile kendisi çıkarır.')}</li>
          </ul>
          {cokgen.hata && koseler.length >= 3 && <p className="mt-3 text-sm font-semibold text-[#b3261e]">{tx(cokgen.hata)}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              onClick={() => setKoseler((k) => k.slice(0, -1))}
              disabled={!koseler.length || !!iz}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#d9d2c1] px-4 py-2.5 text-sm font-semibold disabled:opacity-40"
            >
              <Undo2 size={16} /> {tx('Geri al')}
            </button>
            <button
              onClick={() => setKoseler([])}
              disabled={!koseler.length || !!iz}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#d9d2c1] px-4 py-2.5 text-sm font-semibold disabled:opacity-40"
            >
              <Trash2 size={16} /> {tx('Temizle')}
            </button>
            <button
              onClick={yurumeBasla}
              disabled={!!iz}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#d9d2c1] px-4 py-2.5 text-sm font-semibold disabled:opacity-40"
            >
              <Footprints size={16} /> {tx('Sınırda yürüyerek çiz')}
            </button>
            <button
              onClick={() => { setAdim('bolge'); setMesaj(null); }}
              disabled={!cokgen.sinir || !!iz}
              className="ml-auto rounded-full bg-[#238f61] px-6 py-2.5 text-sm font-bold text-white disabled:opacity-40"
            >
              {tx('Devam')} →
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-[24px] border border-[#e3dccb] bg-white p-5">
          <h2 className="font-display text-xl text-[#17352a]">{tx('2. Numune bölgeleri')}</h2>
          <p className="mt-2 text-sm leading-6 text-[#4b5a50]">
            {tx('Her bölgeden ayrı bir karışık numune alınır. Tarlanız tek düze ise her 4–5 hektara bir bölge yeterli; tepe, çukur, kuruyan ya da taşlı yer varsa bölge sayısını artırın.')}
          </p>
          <div className="mt-4 flex items-center gap-3">
            <span className="text-sm font-semibold text-[#1d2a22]">{tx('Bölge sayısı')}</span>
            <button
              onClick={() => setBolgeSayisi(Math.max(1, sayi - 1))}
              className="grid h-10 w-10 place-items-center rounded-full border border-[#d9d2c1]"
              aria-label={tx('Azalt')}
            >
              <Minus size={16} />
            </button>
            <span className="w-8 text-center text-2xl font-extrabold text-[#17352a]">{sayi}</span>
            <button
              onClick={() => setBolgeSayisi(Math.min(EN_COK_BOLGE, sayi + 1))}
              className="grid h-10 w-10 place-items-center rounded-full border border-[#d9d2c1]"
              aria-label={tx('Artır')}
            >
              <Plus size={16} />
            </button>
            <span className="text-xs text-[#6b7a70]">{tx('Önerilen')}: {onerilenBolgeSayisi(dekar)}</span>
          </div>
          {kucukBolge && (
            <p className="mt-3 text-sm font-semibold text-[#a25a00]">
              {tx('Bazı bölgeler 1,5 hektardan küçük. Bölge sayısını azaltmanız önerilir.')}
            </p>
          )}
          <div className="mt-5 space-y-3">
            {bolgeler.map((b, i) => {
              const kod = bolgeKodu(i);
              return (
                <div key={kod} className="rounded-2xl border border-[#ece6d8] p-3">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#17352a]">
                    <span className="inline-block h-3.5 w-3.5 rounded-full" style={{ background: BOLGE_RENKLERI[i % BOLGE_RENKLERI.length] }} />
                    {tx('Bölge')} {kod} · {tx.alan(alanDekar(b))}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {BOLGE_ETIKETLERI.map((e) => {
                      const secili = etiketler[kod]?.includes(e);
                      return (
                        <button
                          key={e}
                          onClick={() =>
                            setEtiketler((s) => ({ ...s, [kod]: secili ? (s[kod] ?? []).filter((x) => x !== e) : [...(s[kod] ?? []), e] }))
                          }
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${secili ? 'bg-[#17352a] text-white' : 'bg-[#f2eee4] text-[#4b5a50]'}`}
                        >
                          {tx(e)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          <label className="mt-5 flex items-start gap-3 text-sm leading-6 text-[#4b5a50]">
            <input type="checkbox" checked={derin} onChange={(e) => setDerin(e.target.checked)} className="mt-1 h-4 w-4 accent-[#238f61]" />
            <span>{tx('30–60 cm derinlikten de ayrı numune alacağım (azot planı için, isteğe bağlı)')}</span>
          </label>
          <div className="mt-5 flex flex-wrap gap-2">
            <button onClick={() => setAdim('ciz')} className="rounded-full border border-[#d9d2c1] px-5 py-2.5 text-sm font-semibold">
              ← {tx('Sınırı düzenle')}
            </button>
            <button
              onClick={kaydet}
              disabled={kaydediliyor}
              className="ml-auto inline-flex items-center gap-2 rounded-full bg-[#238f61] px-6 py-2.5 text-sm font-bold text-white disabled:opacity-50"
            >
              {kaydediliyor && <Loader2 size={16} className="animate-spin" />} {tx('Numune planını oluştur')} →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
