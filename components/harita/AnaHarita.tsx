'use client';
/**
 * Ana sayfa uydu haritası: ülke seçilir, harita oraya gider; köy/ilçe aranır ya da konuma gidilir.
 * "Tarlamı kaydet" haritanın o anki görüşünü telefona yazar; tarla eklenince çizim haritası tam orada açılır.
 */
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type * as LT from 'leaflet';
import { ArrowRight, Crosshair, Loader2, Search } from 'lucide-react';
import { useTx } from '@/components/DilSaglayici';
import { UlkeSecenekleri } from '@/components/UlkeSecimi';
import { GORUS_ANAHTARI } from '@/lib/harita';
import { konumHatasi, konumIsareti, konumVar, leafletYukle, uyduHaritasi } from './haritaTemel';

/** Ana ülkelerin sınırları (ağa gitmeden): [güney, batı, kuzey, doğu] */
const SINIRLAR: Record<string, [number, number, number, number]> = {
  TR: [35.8, 25.6, 42.2, 44.8],
  DE: [47.2, 5.8, 55.1, 15.1],
  ES: [36.0, -9.4, 43.8, 3.4],
};

export function AnaHarita({ girisli, ilkUlke }: { girisli: boolean; ilkUlke: string }) {
  const tx = useTx();
  const kap = useRef<HTMLDivElement>(null);
  const harita = useRef<LT.Map | null>(null);
  const konum = useRef<ReturnType<typeof konumIsareti> | null>(null);
  const [ulke, setUlke] = useState(ilkUlke);
  const [arama, setArama] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const [mesaj, setMesaj] = useState<string | null>(null);
  const [kilitli, setKilitli] = useState(false);

  const kilidiAc = () => {
    harita.current?.dragging.enable();
    harita.current?.touchZoom.enable();
    harita.current?.scrollWheelZoom.enable();
    setKilitli(false);
  };

  const ulkeyeGit = async (u: string) => {
    const h = harita.current;
    if (!h) return;
    const s = SINIRLAR[u];
    if (s) return void h.flyToBounds([[s[0], s[1]], [s[2], s[3]]], { duration: 0.8 });
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=${u.toLowerCase()}&featuretype=country&q=${u}`);
      const j: { boundingbox?: string[] }[] = await r.json();
      const b = j[0]?.boundingbox?.map(Number);
      if (b && b.length === 4) h.flyToBounds([[b[0], b[2]], [b[1], b[3]]], { duration: 0.8 });
    } catch {
      // ağ yoksa harita olduğu yerde kalır
    }
  };

  useEffect(() => {
    let iptal = false;
    leafletYukle().then((L) => {
      if (iptal || !kap.current || harita.current) return;
      const h = uyduHaritasi(L, kap.current, tx);
      // Sayfa kaydırılırken harita yakalamasın: telefonda haritaya bir kez dokunulunca açılır
      h.scrollWheelZoom.disable();
      if (L.Browser.mobile) {
        h.dragging.disable();
        h.touchZoom.disable();
        setKilitli(true);
      }
      harita.current = h;
      konum.current = konumIsareti(L, h);
      const s = SINIRLAR[ilkUlke];
      if (s) h.fitBounds([[s[0], s[1]], [s[2], s[3]]]);
      else void ulkeyeGit(ilkUlke);
    });
    return () => {
      iptal = true;
      harita.current?.remove();
      harita.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ara = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = arama.trim();
    if (!q || !harita.current) return;
    setMesgul(true);
    setMesaj(null);
    try {
      const ulkeFiltre = ulke ? `&countrycodes=${ulke.toLowerCase()}` : '';
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1${ulkeFiltre}&q=${encodeURIComponent(q)}`, { headers: { 'Accept-Language': tx.dil } });
      const j: { lat: string; lon: string }[] = await r.json();
      if (j[0]) harita.current.flyTo([+j[0].lat, +j[0].lon], 15, { duration: 0.8 });
      else setMesaj(tx('Yer bulunamadı. Köy ya da ilçe adını ilin adıyla birlikte yazın.'));
    } catch {
      setMesaj(tx('Arama yapılamadı. İnternet bağlantınızı kontrol edin.'));
    } finally {
      setMesgul(false);
    }
  };

  const konumumaGit = () => {
    if (!konumVar()) return setMesaj(tx('Konum alınamadı.'));
    setMesgul(true);
    setMesaj(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setMesgul(false);
        konum.current?.guncelle(p.coords.latitude, p.coords.longitude, p.coords.accuracy);
        harita.current?.flyTo([p.coords.latitude, p.coords.longitude], 17, { duration: 0.8 });
      },
      (e) => {
        setMesgul(false);
        setMesaj(konumHatasi(e, tx));
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  /** Bakılan yeri sakla: tarla eklendikten sonra çizim haritası burada açılır */
  const gorusuSakla = () => {
    const h = harita.current;
    if (!h) return;
    const m = h.getCenter();
    try {
      localStorage.setItem(GORUS_ANAHTARI, JSON.stringify({ lat: m.lat, lng: m.lng, z: h.getZoom(), t: Date.now() }));
    } catch {
      // gizli sekme vb.
    }
  };

  const hedef = girisli ? '/tarlalar/yeni' : `/giris?sonra=${encodeURIComponent('/tarlalar/yeni')}`;

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <select
          aria-label={tx('Ülke')}
          value={ulke}
          onChange={(e) => {
            setUlke(e.target.value);
            void ulkeyeGit(e.target.value);
          }}
          className="rounded-full border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white [&>*]:text-[#1d2a22]"
        >
          <UlkeSecenekleri secili={ulke} />
        </select>
        <form onSubmit={ara} className="flex min-w-[14rem] flex-1 items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4">
          <Search size={16} className="shrink-0 text-white/60" />
          <input
            value={arama}
            onChange={(e) => setArama(e.target.value)}
            placeholder={tx('Köy, ilçe ya da il yazın')}
            className="w-full bg-transparent py-2.5 text-sm text-white placeholder:text-white/50 focus:outline-none"
          />
          {mesgul && <Loader2 size={16} className="shrink-0 animate-spin text-white/70" />}
        </form>
        <button
          type="button"
          onClick={konumumaGit}
          className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/20"
        >
          <Crosshair size={16} /> {tx('Konumuma git')}
        </button>
      </div>
      {mesaj && <p className="mt-3 text-sm text-[#e2b65c]">{mesaj}</p>}
      <div className="relative mt-4">
        <div ref={kap} onClick={() => harita.current && !harita.current.scrollWheelZoom.enabled() && !kilitli && harita.current.scrollWheelZoom.enable()} className="relative z-0 h-[60vh] min-h-[340px] overflow-hidden rounded-[24px] bg-[#1b1f1a]" />
        {kilitli && (
          <button type="button" onClick={kilidiAc} className="absolute inset-0 z-[500] grid place-items-center rounded-[24px] bg-black/25">
            <span className="rounded-full bg-black/60 px-4 py-2 text-sm font-semibold text-white">{tx('Haritayı kullanmak için dokunun')}</span>
          </button>
        )}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <Link
          href={hedef}
          onClick={gorusuSakla}
          className="inline-flex items-center gap-2 rounded-full bg-[#238f61] px-7 py-3.5 text-base font-bold text-white hover:bg-[#1d7d54]"
        >
          {tx('Tarlamı kaydet')} <ArrowRight size={18} />
        </Link>
        <span className="max-w-md text-sm text-white/60">
          {girisli
            ? tx('Tarlanızın adını yazın; ardından sınırını tam bu haritada işaretleyin.')
            : tx('Ücretsiz hesap açın, tarlanızı ekleyin; ardından sınırını tam bu haritada işaretleyin.')}
        </span>
      </div>
    </div>
  );
}
