'use client';
/**
 * Saha modu: çiftçiyi numune noktalarına götürür, her noktada talimat gösterir, alınanları kaydeder.
 * - Konum: telefonun GPS'i (watchPosition). Hedefe 10 m kala telefon titrer.
 * - Kayıt: her işlem önce telefona (localStorage), sonra veritabanına yazılır. İnternet yoksa
 *   telefonda bekler, bağlantı gelince gönderilir; böylece tarlada çekim olmasa da kayıt kaybolmaz.
 * - Ekran: saha modunda ekranın kapanmaması istenir (Wake Lock, destekleyen tarayıcılarda).
 */
import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type * as LT from 'leaflet';
import { ArrowUp, Check, CheckCircle2, ChevronLeft, CloudOff, Loader2, Navigation, Package, SkipForward, Undo2 } from 'lucide-react';
import { useTx } from '@/components/DilSaglayici';
import { createClient } from '@/lib/supabase/client';
import { BOLGE_RENKLERI, ilerleme, mesafeM, torbaEtiketi, yonDerece, type Konum, type NumunePlani } from '@/lib/harita';
import { konumHatasi, konumIsareti, konumVar, leafletYukle, uyduHaritasi, type L } from './haritaTemel';

type Props = { tarla: { id: string; ad: string; bitki: string | null; numune: NumunePlani } };

const YAKIN_M = 10;
const UZAK_UYARI_M = 30;

const MALZEMELER = [
  'Kürek ya da toprak burgusu',
  'Temiz plastik kova (her bölge için boşaltıp silin)',
  'Temiz naylon torbalar (her bölgeye bir torba; 30–60 cm için ayrı torba)',
  'Kalem ve etiket (torbaya bölge kodunu yazmak için)',
  'Şarjı dolu telefon',
];
const KURALLAR = [
  'Gübre çuvalı ya da gübre değmiş kap kullanmayın; numune bozulur.',
  'Toprak çok ıslak, çamurlu ya da donmuşken numune almayın.',
  'Tarla kenarı, yol kenarı, ağaç dibi, gübre ya da gübre yığını dökülmüş yer ve yakılmış alanlardan almayın; uygulama noktaları zaten kenardan içeride verir.',
  'Son gübrelemeden en az 2–3 ay sonra alın; mümkünse ekimden ve gübrelemeden önce.',
];

export function NumuneSaha({ tarla }: Props) {
  const tx = useTx();
  const anahtar = `numune-${tarla.id}`;
  const [plan, setPlan] = useState<NumunePlani>(() => {
    // Telefonda bekleyen (gönderilememiş) kayıt varsa ve daha yeniyse onu kullan
    try {
      const yerel = JSON.parse(localStorage.getItem(anahtar) ?? 'null') as { plan: NumunePlani; bekliyor: boolean } | null;
      if (yerel?.bekliyor && yerel.plan.olusturma === tarla.numune.olusturma) return yerel.plan;
    } catch {}
    return tarla.numune;
  });
  const baslamis = plan.bolgeler.some((b) => b.noktalar.some((n) => n.alindi || n.atlandi));
  const [ekran, setEkran] = useState<'hazirlik' | 'saha'>(baslamis ? 'saha' : 'hazirlik');
  const [bolgeI, setBolgeI] = useState(() => Math.max(0, plan.bolgeler.findIndex((b) => !b.torbalandi)));
  const [konum, setKonum] = useState<{ k: Konum; dogruluk: number } | null>(null);
  const [konumMesaj, setKonumMesaj] = useState<string | null>(null);
  const [kayitDurumu, setKayitDurumu] = useState<'tamam' | 'gonderiliyor' | 'bekliyor'>('tamam');
  const [talimatAcik, setTalimatAcik] = useState(true);

  const bolge = plan.bolgeler[bolgeI];
  const hedefI = bolge?.noktalar.findIndex((n) => !n.alindi && !n.atlandi) ?? -1;
  const hedef = hedefI >= 0 ? bolge.noktalar[hedefI] : undefined;
  const uzaklik = konum && hedef ? mesafeM(konum.k, [hedef.lng, hedef.lat]) : undefined;
  const yon = konum && hedef ? yonDerece(konum.k, [hedef.lng, hedef.lat]) : undefined;
  const hepsiBitti = plan.bolgeler.every((b) => b.torbalandi);

  /* ---------------- kayıt (telefon + veritabanı) ---------------- */
  const gonderZamanlayici = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gonder = useCallback(
    async (p: NumunePlani) => {
      setKayitDurumu('gonderiliyor');
      const { error } = await createClient().from('tarlalar').update({ numune: p }).eq('id', tarla.id);
      if (error) {
        setKayitDurumu('bekliyor');
        return;
      }
      localStorage.setItem(anahtar, JSON.stringify({ plan: p, bekliyor: false }));
      setKayitDurumu('tamam');
    },
    [anahtar, tarla.id],
  );
  const guncelle = useCallback(
    (f: (p: NumunePlani) => NumunePlani) => {
      setKayitDurumu('gonderiliyor');
      setPlan((eski) => {
        const yeni = f(structuredClone(eski));
        localStorage.setItem(anahtar, JSON.stringify({ plan: yeni, bekliyor: true }));
        if (gonderZamanlayici.current) clearTimeout(gonderZamanlayici.current);
        gonderZamanlayici.current = setTimeout(() => gonder(yeni), 600);
        return yeni;
      });
    },
    [anahtar, gonder],
  );
  // İnternet gelince bekleyeni gönder
  useEffect(() => {
    const tekrar = () => {
      try {
        const yerel = JSON.parse(localStorage.getItem(anahtar) ?? 'null');
        if (yerel?.bekliyor) gonder(yerel.plan);
      } catch {}
    };
    tekrar();
    addEventListener('online', tekrar);
    const t = setInterval(tekrar, 30000);
    return () => { removeEventListener('online', tekrar); clearInterval(t); };
  }, [anahtar, gonder]);

  /* ---------------- GPS ve ekranın açık kalması ---------------- */
  useEffect(() => {
    if (ekran !== 'saha') return;
    if (!konumVar()) return;
    const id = navigator.geolocation.watchPosition(
      (p) => { setKonum({ k: [p.coords.longitude, p.coords.latitude], dogruluk: p.coords.accuracy }); setKonumMesaj(null); },
      (e) => setKonumMesaj(konumHatasi(e, tx)),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 },
    );
    let kilit: { release: () => Promise<void> } | null = null;
    const kilitle = async () => {
      try {
        kilit = await (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen') ?? null;
      } catch {}
    };
    kilitle();
    const gorunur = () => { if (document.visibilityState === 'visible') kilitle(); };
    document.addEventListener('visibilitychange', gorunur);
    return () => {
      navigator.geolocation.clearWatch(id);
      document.removeEventListener('visibilitychange', gorunur);
      kilit?.release().catch(() => {});
    };
  }, [ekran, tx]);

  // Hedefe yaklaşınca bir kez titret
  const titredi = useRef<string>('');
  useEffect(() => {
    if (uzaklik == null || !hedef) return;
    const id = `${bolgeI}-${hedefI}`;
    if (uzaklik <= YAKIN_M && titredi.current !== id) {
      titredi.current = id;
      navigator.vibrate?.([200, 100, 200]);
    }
  }, [uzaklik, hedef, bolgeI, hedefI]);

  /* ---------------- harita ---------------- */
  const kap = useRef<HTMLDivElement>(null);
  const Lr = useRef<L | null>(null);
  const harita = useRef<LT.Map | null>(null);
  const katman = useRef<LT.LayerGroup | null>(null);
  const isaret = useRef<ReturnType<typeof konumIsareti> | null>(null);
  const [hazir, setHazir] = useState(false);
  const takip = useRef(true);
  const konumRef = useRef<Konum | null>(null);
  useEffect(() => { konumRef.current = konum?.k ?? null; }, [konum]);

  useEffect(() => {
    if (ekran !== 'saha') return;
    let iptal = false;
    leafletYukle().then((L) => {
      if (iptal || !kap.current || harita.current) return;
      Lr.current = L;
      const h = uyduHaritasi(L, kap.current, tx);
      harita.current = h;
      katman.current = L.layerGroup().addTo(h);
      isaret.current = konumIsareti(L, h);
      h.on('dragstart', () => { takip.current = false; });
      setHazir(true);
    });
    return () => { iptal = true; harita.current?.remove(); harita.current = null; setHazir(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ekran]);

  // Bölge değişince bölgeye yaklaş
  useEffect(() => {
    const L = Lr.current, h = harita.current;
    if (!hazir || !L || !h || !bolge) return;
    const s = L.geoJSON(bolge.sinir).getBounds();
    // Çiftçi bölgeye yakınsa (2 km) kendisi de ekranda görünsün
    if (konumRef.current && s.getCenter().distanceTo([konumRef.current[1], konumRef.current[0]]) < 2000) s.extend([konumRef.current[1], konumRef.current[0]]);
    h.fitBounds(s, { padding: [30, 30], maxZoom: 19 });
    takip.current = true;
  }, [hazir, bolgeI, bolge]);

  const ciz = useMemo(
    () => () => {
      const L = Lr.current, g = katman.current;
      if (!L || !g) return;
      g.clearLayers();
      plan.bolgeler.forEach((b, i) => {
        const renk = BOLGE_RENKLERI[i % BOLGE_RENKLERI.length];
        const aktif = i === bolgeI;
        L.geoJSON(b.sinir, {
          style: { color: renk, weight: aktif ? 3 : 1.5, fillColor: renk, fillOpacity: aktif ? 0.18 : 0.06 },
          interactive: false,
        }).addTo(g);
      });
      bolge?.noktalar.forEach((n, i) => {
        const durum = n.alindi ? 'alindi' : n.atlandi ? 'atlandi' : i === hedefI ? 'hedef' : 'bekliyor';
        const renk = { alindi: '#22c55e', atlandi: '#9ca3af', hedef: '#facc15', bekliyor: '#ffffff' }[durum];
        L.marker([n.lat, n.lng], {
          interactive: false,
          icon: L.divIcon({
            className: '',
            html: `<div style="transform:translate(-50%,-50%);width:${durum === 'hedef' ? 30 : 24}px;height:${durum === 'hedef' ? 30 : 24}px;border-radius:50%;background:${renk};border:2px solid #111;display:flex;align-items:center;justify-content:center;font:800 12px system-ui;color:#111;box-shadow:0 1px 4px rgba(0,0,0,.6)${durum === 'hedef' ? ';outline:4px solid rgba(250,204,21,.45)' : ''}">${durum === 'alindi' ? '✓' : i + 1}</div>`,
            iconSize: [0, 0],
          }),
        }).addTo(g);
      });
      if (konum && hedef) {
        L.polyline([[konum.k[1], konum.k[0]], [hedef.lat, hedef.lng]], { color: '#facc15', weight: 3, dashArray: '6 8', interactive: false }).addTo(g);
      }
    },
    [plan, bolgeI, bolge, hedefI, hedef, konum],
  );
  useEffect(() => { if (hazir) ciz(); }, [hazir, ciz]);
  useEffect(() => {
    if (!hazir || !konum) return;
    isaret.current?.guncelle(konum.k[1], konum.k[0], konum.dogruluk);
    // Kullanıcı haritayı kaydırmadıysa kendini ve hedefi ekranda tut
    const L = Lr.current, h = harita.current;
    if (takip.current && L && h && hedef) {
      const s = L.latLngBounds([[konum.k[1], konum.k[0]], [hedef.lat, hedef.lng]]);
      if (!h.getBounds().pad(-0.1).contains(s)) h.fitBounds(s, { padding: [60, 60], maxZoom: 19 });
    }
  }, [hazir, konum, hedef]);

  /* ---------------- işlemler ---------------- */
  const aldim = () => {
    if (!hedef) return;
    if (uzaklik != null && uzaklik > UZAK_UYARI_M) {
      if (!confirm(tx('Noktaya {a} m uzaktasınız. Yine de bu noktadan alındı diye kaydedilsin mi?', { a: Math.round(uzaklik) }))) return;
    }
    guncelle((p) => {
      p.bolgeler[bolgeI].noktalar[hedefI].alindi = {
        lng: konum ? +konum.k[0].toFixed(7) : hedef.lng,
        lat: konum ? +konum.k[1].toFixed(7) : hedef.lat,
        t: new Date().toISOString(),
        ...(konum ? { dogruluk: Math.round(konum.dogruluk) } : {}),
      };
      return p;
    });
    setTalimatAcik(false);
  };
  const atla = () => {
    if (!hedef) return;
    guncelle((p) => { p.bolgeler[bolgeI].noktalar[hedefI].atlandi = new Date().toISOString(); return p; });
  };
  const geriAl = () => {
    // Son işaretlenen noktayı geri al
    const n = bolge.noktalar;
    let son = -1, sonT = '';
    n.forEach((x, i) => {
      const t = x.alindi?.t ?? x.atlandi ?? '';
      if (t && (son < 0 || t >= sonT)) { son = i; sonT = t; }
    });
    if (son < 0) return;
    guncelle((p) => { const x = p.bolgeler[bolgeI].noktalar[son]; delete x.alindi; delete x.atlandi; return p; });
  };
  const torbala = () => {
    guncelle((p) => {
      p.bolgeler[bolgeI].torbalandi = new Date().toISOString();
      if (p.bolgeler.every((b) => b.torbalandi)) p.bitti = new Date().toISOString();
      return p;
    });
    const sonraki = plan.bolgeler.findIndex((b, i) => i !== bolgeI && !b.torbalandi);
    if (sonraki >= 0) setBolgeI(sonraki);
    setTalimatAcik(true);
  };

  /* ---------------- ekranlar ---------------- */
  const ust = (
    <div className="flex items-center justify-between gap-3">
      <Link href={`/tarlalar/${tarla.id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-[#476456]">
        <ChevronLeft size={16} /> {tarla.ad}
      </Link>
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6b7a70]">
        {kayitDurumu === 'bekliyor' ? (
          <><CloudOff size={14} className="text-[#b45309]" /> {tx('İnternet yok, telefonda saklanıyor')}</>
        ) : kayitDurumu === 'gonderiliyor' ? (
          <><Loader2 size={14} className="animate-spin" /> {tx('Kaydediliyor')}</>
        ) : (
          <><Check size={14} className="text-[#238f61]" /> {tx('Kaydedildi')}</>
        )}
      </span>
    </div>
  );

  if (ekran === 'hazirlik') {
    return (
      <div className="space-y-5">
        {ust}
        <div className="rounded-[24px] border border-[#e3dccb] bg-white p-6">
          <h1 className="font-display text-2xl text-[#17352a]">{tx('Numune almadan önce')}</h1>
          <p className="mt-2 text-sm leading-6 text-[#4b5a50]">
            {tx('Tarlanız {a} bölgeye ayrıldı. Her bölgede {b} noktadan toprak alıp kovada karıştıracak, her bölge için 1 torba numune hazırlayacaksınız.', {
              a: plan.bolgeler.length,
              b: plan.bolgeler[0]?.noktalar.length ?? 15,
            })}
          </p>
          <h2 className="mt-6 text-sm font-bold uppercase tracking-[0.14em] text-[#a87a2a]">{tx('Yanınıza alın')}</h2>
          <ul className="mt-2 space-y-2">
            {MALZEMELER.map((m) => (
              <li key={m} className="flex gap-2.5 text-sm leading-6 text-[#1d2a22]">
                <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[#238f61]" /> {tx(m)}
              </li>
            ))}
          </ul>
          <h2 className="mt-6 text-sm font-bold uppercase tracking-[0.14em] text-[#a87a2a]">{tx('Dikkat')}</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-6 text-[#4b5a50]">
            {KURALLAR.map((k) => <li key={k}>{tx(k)}</li>)}
          </ul>
          <button onClick={() => setEkran('saha')} className="mt-6 w-full rounded-full bg-[#238f61] py-4 text-base font-extrabold text-white">
            {tx('Tarladayım, başla')} →
          </button>
          <p className="mt-2 text-center text-xs text-[#6b7a70]">{tx('Konum izni istenecek; noktalara sizi yönlendirmek için gerekli.')}</p>
        </div>
      </div>
    );
  }

  const ib = bolge ? ilerleme(bolge) : { biten: 0, toplam: 0, alinan: 0 };
  const bolgeBitti = !!bolge && !hedef;

  return (
    <div className="space-y-3">
      {ust}
      {/* Bölge sekmeleri */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {plan.bolgeler.map((b, i) => {
          const x = ilerleme(b);
          return (
            <button
              key={b.kod}
              onClick={() => { setBolgeI(i); setTalimatAcik(true); }}
              className={`flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-bold ${i === bolgeI ? 'border-[#17352a] bg-[#17352a] text-white' : 'border-[#d9d2c1] bg-white text-[#1d2a22]'}`}
            >
              <span className="inline-block h-3 w-3 rounded-full" style={{ background: BOLGE_RENKLERI[i % BOLGE_RENKLERI.length] }} />
              {b.kod} {b.torbalandi ? '✓' : `${x.biten}/${x.toplam}`}
            </button>
          );
        })}
      </div>

      <div className="relative overflow-hidden rounded-[22px] border border-[#d9d2c1] bg-[#1b1f1a]">
        <div ref={kap} className="h-[44vh] min-h-[300px] w-full" />
        {!hazir && <div className="absolute inset-0 grid place-items-center text-white/80"><Loader2 className="animate-spin" /></div>}
        {konum && (
          <span className="absolute left-3 top-3 z-[500] rounded-full bg-black/60 px-3 py-1 text-xs font-semibold text-white">
            GPS ±{Math.round(konum.dogruluk)} m
          </span>
        )}
        <button
          onClick={() => {
            takip.current = true;
            const L = Lr.current, h = harita.current;
            if (L && h && konum) h.fitBounds(L.latLngBounds([[konum.k[1], konum.k[0]], ...(hedef ? [[hedef.lat, hedef.lng] as [number, number]] : [])]), { padding: [60, 60], maxZoom: 19 });
          }}
          className="absolute right-3 top-3 z-[500] grid h-10 w-10 place-items-center rounded-full bg-white shadow-lg"
          aria-label={tx('Konumuma git')}
        >
          <Navigation size={18} />
        </button>
      </div>

      {(konumMesaj || !konumVar()) && <p className="rounded-2xl bg-[#fff4e0] px-4 py-3 text-sm font-semibold text-[#7a4b00]">{konumMesaj ?? tx('Bu cihazda konum desteklenmiyor.')}</p>}

      {hepsiBitti ? (
        <Bitis plan={plan} tarla={tarla} />
      ) : bolgeBitti ? (
        <div className="rounded-[22px] border border-[#e3dccb] bg-white p-5">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#a87a2a]">{tx('Bölge')} {bolge.kod} {tx('tamamlandı')}</p>
          <h2 className="mt-1 font-display text-xl text-[#17352a]">{tx('Numuneyi torbalayın')}</h2>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm leading-6 text-[#1d2a22]">
            <li>{tx('Kovadaki toprağı iyice karıştırın; taş, kök ve bitki artıklarını ayıklayın.')}</li>
            <li>{tx('Yaklaşık 1 kg toprağı temiz naylon torbaya koyun, kalanını tarlaya dökün.')}</li>
            <li>
              {tx('Torbanın üstüne yazın')}: <b className="rounded bg-[#f2eee4] px-1.5 py-0.5">{torbaEtiketi(tarla.ad, bolge.kod)}</b>
            </li>
            {plan.derin && <li>{tx('30–60 cm numunesini ayrı torbaya koyun ve etikete "30–60 cm" ekleyin.')}</li>}
            <li>{tx('Kovayı boşaltıp temizleyin, sonra sıradaki bölgeye geçin.')}</li>
          </ol>
          <p className="mt-3 text-xs text-[#6b7a70]">{tx('{a} noktadan alındı', { a: ib.alinan })}{ib.biten > ib.alinan ? ` · ${ib.biten - ib.alinan} ${tx('nokta atlandı')}` : ''}</p>
          <div className="mt-4 flex gap-2">
            <button onClick={geriAl} className="inline-flex items-center gap-1.5 rounded-full border border-[#d9d2c1] px-4 py-3 text-sm font-semibold">
              <Undo2 size={16} /> {tx('Geri al')}
            </button>
            <button onClick={torbala} className="flex-1 rounded-full bg-[#238f61] py-3 text-sm font-extrabold text-white">
              <Package size={16} className="mr-1.5 inline" /> {tx('Torbaladım')}
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-[22px] border border-[#e3dccb] bg-white p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#a87a2a]">
                {tx('Bölge')} {bolge.kod} · {tx('Nokta')} {hedefI + 1}/{ib.toplam}
              </p>
              <p className="mt-1 font-display text-3xl text-[#17352a]">
                {uzaklik == null ? (
                  <span className="text-base text-[#6b7a70]">{tx('Konum bekleniyor…')}</span>
                ) : uzaklik <= YAKIN_M ? (
                  tx('Buradasınız')
                ) : (
                  <span dir="ltr">{tx(Math.round(uzaklik).toLocaleString('tr-TR'))} m</span>
                )}
              </p>
            </div>
            {yon != null && uzaklik != null && uzaklik > YAKIN_M && (
              <div className="flex flex-col items-center text-[10px] font-semibold text-[#6b7a70]">
                <div className="grid h-14 w-14 place-items-center rounded-full bg-[#17352a] text-[#facc15]" style={{ transform: `rotate(${yon}deg)` }}>
                  <ArrowUp size={28} strokeWidth={3} />
                </div>
                <span className="mt-1">{tx('Kuzey yukarıda')}</span>
              </div>
            )}
          </div>

          <button onClick={() => setTalimatAcik((a) => !a)} className="mt-3 text-sm font-bold text-[#2f7a4f]">
            {talimatAcik ? tx('Talimatı gizle') : tx('Nasıl alınır?')}
          </button>
          {talimatAcik && (
            <ol className="mt-2 list-decimal space-y-1.5 rounded-2xl bg-[#f7f4ec] p-4 pl-8 text-sm leading-6 text-[#1d2a22]">
              <li>{tx('Noktada yüzeydeki bitki artıklarını ve taşları kenara çekin.')}</li>
              <li>{tx('Kürekle 30 cm derinliğe kadar V şeklinde bir çukur açın.')}</li>
              <li>{tx('Çukurun düz duvarından yukarıdan aşağıya, 0–30 cm boyunca ince bir dilim kesin.')}</li>
              <li>{tx('Dilimin kenarlarını atın, ortasındaki şeridi kovaya koyun (yaklaşık bir avuç).')}</li>
              {tarla.bitki && <li>{tx('Tarla ekiliyse sıraların arasından alın, gübre bandından uzak durun.')}</li>}
              {plan.derin && <li>{tx('Aynı çukurdan 30–60 cm arasından da bir dilim alıp ayrı kovaya koyun.')}</li>}
              <li>{tx('Nokta taşa, suya ya da yola denk geldiyse birkaç adım kayın ya da "Atla"ya basın.')}</li>
            </ol>
          )}

          <div className="mt-4 flex gap-2">
            <button onClick={geriAl} disabled={ib.biten === 0} className="grid h-14 w-14 shrink-0 place-items-center rounded-full border border-[#d9d2c1] disabled:opacity-30" aria-label={tx('Geri al')}>
              <Undo2 size={18} />
            </button>
            <button onClick={atla} className="grid h-14 w-14 shrink-0 place-items-center rounded-full border border-[#d9d2c1]" aria-label={tx('Atla')}>
              <SkipForward size={18} />
            </button>
            <button onClick={aldim} className="flex-1 rounded-full bg-[#238f61] text-base font-extrabold text-white active:scale-[.98]">
              {tx('Aldım')} ✓
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const ANALIZLER = [
  'pH',
  'EC (tuzluluk)',
  'Kireç',
  'Organik madde',
  'Fosfor (P)',
  'Potasyum (K)',
  'Bünye (kum, kil, silt)',
  'Çinko (Zn); mümkünse demir, mangan, bakır ve bor da',
];

function Bitis({ plan, tarla }: { plan: NumunePlani; tarla: Props['tarla'] }) {
  const tx = useTx();
  return (
    <div className="rounded-[22px] border border-[#e3dccb] bg-white p-6">
      <CheckCircle2 size={36} className="text-[#238f61]" />
      <h2 className="mt-2 font-display text-2xl text-[#17352a]">{tx('Numuneler hazır')}</h2>
      <p className="mt-2 text-sm leading-6 text-[#4b5a50]">
        {tx('{a} torba numuneyi en kısa sürede (en geç 2–3 gün içinde) akredite bir toprak laboratuvarına götürün. Beklerken torbaları serin ve gölge yerde tutun.', { a: plan.bolgeler.length * (plan.derin ? 2 : 1) })}
      </p>
      <h3 className="mt-5 text-sm font-bold uppercase tracking-[0.14em] text-[#a87a2a]">{tx('Laboratuvardan isteyin')}</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-[#1d2a22]">
        {ANALIZLER.map((a) => <li key={a}>{tx(a)}</li>)}
        {plan.derin && <li>{tx('30–60 cm torbaları için: nitrat azotu (NO₃-N)')}</li>}
      </ul>
      <h3 className="mt-5 text-sm font-bold uppercase tracking-[0.14em] text-[#a87a2a]">{tx('Torbalar')}</h3>
      <ul className="mt-2 space-y-1 text-sm text-[#1d2a22]">
        {plan.bolgeler.map((b) => (
          <li key={b.kod}>
            <b>{torbaEtiketi(tarla.ad, b.kod, new Date(b.torbalandi ?? plan.bitti ?? plan.olusturma))}</b> · {tx.alan(b.alanDa)}
          </li>
        ))}
      </ul>
      <p className="mt-5 rounded-2xl bg-[#f0f7f2] p-4 text-sm leading-6 text-[#1d4d36]">
        {tx('Sonuçlar gelince her bölgenin raporunu bu tarlaya "Analiz ekle" ile yükleyin; size bölge bölge gübre planı çıkaralım.')}
      </p>
      <Link href={`/tarlalar/${tarla.id}`} className="mt-5 block rounded-full bg-[#238f61] py-3.5 text-center text-sm font-extrabold text-white">
        {tx('Tarlaya dön')}
      </Link>
    </div>
  );
}
