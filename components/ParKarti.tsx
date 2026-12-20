'use client';
/**
 * Tarlanın güneş ışığı kartı: ilin ortalama PAR'ı (fotosentetik aktif ışınım), çiftçinin anlayacağı dille.
 * Üstte tek bakışta karar (ışık göstergesi + "ne anlama geliyor"), altta aylar; teknik değerler açılır kutuda.
 */
import { useTx } from '@/components/DilSaglayici';
import { ChevronDown, Sun } from 'lucide-react';
import { DILLER } from '@/lib/dil';
import { AY_KISA, PAR_KAYNAK, PAR_KAYNAK_DE, PAR_KAYNAK_DUNYA, PAR_KAYNAK_ES, dli, isikSinifi, parOzeti } from '@/lib/par';
import { ilGoster } from '@/lib/dunya';

const f1 = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const f0 = (n: number) => Math.round(n).toLocaleString('tr-TR');

/** Işık sınıfına göre çiftçiye tek cümlelik yorum */
const YORUM: Record<string, string> = {
  Düşük: 'Işık sınırlı. Bitkiyi çok sık ekmeyin, gölgelenmeyi azaltın; verim beklentinizi buna göre tutun.',
  Orta: 'Işık yeterli ama bol değil. Bitki sıklığını abartmayın; besini ve suyu zamanında verin.',
  İyi: 'Işık verimi kısıtlamıyor. Bu tarlada verimi su ve besin belirler; gübre ve sulamayı aksatmayın.',
  'Çok yüksek': 'Işık çok bol; bitki de çok su harcar. Sıcak günlerde susuz bırakmayın, gübreyi suyla birlikte planlayın.',
};

/** Yarım daire ışık göstergesi: DLI 0–50 mol/m²·gün, sınıf sınırları 15 / 25 / 40 */
function IsikGostergesi({ d, renk }: { d: number; renk: string }) {
  const R = 80;
  const nokta = (v: number) => {
    const a = Math.PI * (1 - Math.min(50, Math.max(0, v)) / 50);
    return [100 + R * Math.cos(a), 100 - R * Math.sin(a)];
  };
  const yay = (a: number, b: number) => {
    const [x1, y1] = nokta(a);
    const [x2, y2] = nokta(b);
    return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${R} ${R} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  };
  const [ix, iy] = nokta(d);
  return (
    <svg viewBox="0 0 200 112" className="h-auto w-full max-w-[220px]" aria-hidden>
      {[
        [0, 15, '#d9c28a'],
        [15, 25, '#e9c64a'],
        [25, 40, '#8cc04f'],
        [40, 50, '#2f9a55'],
      ].map(([a, b, c]) => (
        <path key={String(a)} d={yay(Number(a) + 0.4, Number(b) - 0.4)} stroke={String(c)} strokeWidth="16" fill="none" strokeLinecap="butt" />
      ))}
      <line x1="100" y1="100" x2={ix} y2={iy} stroke="#17352a" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="100" cy="100" r="7" fill="#17352a" />
      <circle cx={ix} cy={iy} r="6" fill="#fff" stroke={renk} strokeWidth="3" />
    </svg>
  );
}

export function ParKarti({ il, bitki, className = '' }: { il?: string | null; bitki?: string | null; className?: string }) {
  const tx = useTx();
  const p = parOzeti(il, bitki);
  if (!p) return null;
  const yer = ilGoster(p.il, tx.dil);
  const enCok = Math.max(...p.aylik);
  const ay = (i: number) => new Date(2000, i, 1).toLocaleDateString(DILLER[tx.dil].locale, { month: 'long' });
  const sezonEtiket = p.sezon && (tx.dil !== 'tr' ? `${ay(p.sezon.aylar[0])}–${ay(p.sezon.aylar[p.sezon.aylar.length - 1])}` : p.sezon.etiket);
  // Karar: bitki sezonu varsa onun ışığı, yoksa yıllık ortalama
  const deger = p.sezon ? p.sezon.ortalama : p.yillik;
  const sinif = isikSinifi(dli(deger));
  const kaynak = p.ulke === 'DE' ? PAR_KAYNAK_DE : p.ulke === 'ES' ? PAR_KAYNAK_ES : p.ulke === 'DUNYA' ? PAR_KAYNAK_DUNYA : PAR_KAYNAK;

  return (
    <section className={`overflow-hidden rounded-[26px] border border-[#ecdcae] bg-gradient-to-br from-[#fffaf0] to-[#fdf3dc] ${className}`} aria-labelledby="par-baslik">
      <div className="p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#a87a2a]">
          {tx('Güneş ışığı')} · {tx(yer)}
        </p>
        <h2 id="par-baslik" className="mt-1 flex items-center gap-2 font-display text-2xl font-medium text-[#17352a] sm:text-[1.7rem]">
          <Sun size={24} className="shrink-0 text-[#e0a21b]" /> {tx('Tarlanız ne kadar güneş alıyor?')}
        </h2>
        <p className="mt-1.5 max-w-2xl text-sm leading-6 text-[#5a4a2a]">
          {tx('Bitki, güneş ışığının bir kısmını (PAR) kullanarak şeker ve nişasta üretir; tanenin ve meyvenin hammaddesi budur. Işık ne kadar bolsa verim tavanı o kadar yüksektir.')}
        </p>

        {/* Karar: gösterge + ne anlama geliyor */}
        <div className="mt-6 grid items-center gap-5 md:grid-cols-[240px_1fr]">
          <div className="flex flex-col items-center rounded-3xl bg-white px-4 pb-4 pt-5 ring-1 ring-[#ecdcae]">
            <IsikGostergesi d={dli(deger)} renk={sinif.renk} />
            <p className="-mt-1 font-display text-3xl font-medium" style={{ color: sinif.renk }}>
              {tx(sinif.ad)}
            </p>
            <p className="mt-0.5 text-center text-xs text-[#8a7a55]">
              {p.sezon ? tx('Bitki tarladayken: {a}', { a: sezonEtiket ?? '' }) : tx('Yıl boyu ortalama')}
            </p>
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#a87a2a]">{tx('Ne anlama geliyor?')}</p>
            <p className="mt-2 text-lg leading-8 text-[#17352a]">{tx(YORUM[sinif.ad] ?? '')}</p>
            {p.ulke !== 'DUNYA' && (
              <p className="mt-4 inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-full bg-white px-4 py-2 text-sm text-[#5a4a2a] ring-1 ring-[#ecdcae]">
                <Sun size={15} className="text-[#e0a21b]" />
                {p.ulke === 'DE' ? tx('Almanya ortalamasının') : p.ulke === 'ES' ? tx('İspanya ortalamasının') : tx('Türkiye ortalamasının')}{' '}
                <b className="text-[#17352a]">{p.farkYuzde >= 0 ? tx('%{a} üstünde', { a: p.farkYuzde }) : tx('%{a} altında', { a: -p.farkYuzde })}</b>
                <span className="text-[#b9a77a]">·</span>
                {p.ulke === 'DE' ? tx('16 eyalet içinde') : p.ulke === 'ES' ? tx('50 il içinde') : tx('81 il içinde')}{' '}
                <b className="text-[#17352a]">{p.sira}.</b>
              </p>
            )}
          </div>
        </div>

        {/* Aylar */}
        <p className="mt-8 text-xs font-bold uppercase tracking-[0.16em] text-[#a87a2a]">{tx('Ay ay güneş')}</p>
        <div className="mt-3 grid grid-cols-12 items-end gap-1 sm:gap-2" style={{ height: 110 }} role="img" aria-label={tx('{a} aylık ortalama PAR', { a: yer })}>
          {p.aylik.map((v, i) => {
            const sezonda = p.sezon?.aylar.includes(i);
            return (
              <div key={i} className="flex h-full flex-col items-center justify-end gap-1">
                {sezonda && <Sun size={12} className="text-[#e0a21b]" aria-hidden />}
                <div
                  className="w-full rounded-t-lg"
                  style={{
                    height: `${(v / enCok) * 78}%`,
                    background: sezonda ? 'linear-gradient(180deg,#f2c14e,#e0a21b)' : '#ecdfbd',
                  }}
                  title={tx('{a}: {b} MJ/m²·gün', { a: tx(AY_KISA[i]), b: f1(v) })}
                />
              </div>
            );
          })}
        </div>
        <div className="mt-1 grid grid-cols-12 gap-1 text-center text-[10px] text-[#8a7a55] sm:gap-2 sm:text-[11px]">
          {AY_KISA.map((a) => (
            <span key={a}>{tx(a)}</span>
          ))}
        </div>
        {p.sezon && (
          <p className="mt-3 flex items-center gap-2 text-xs text-[#5a4a2a]">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#e0a21b]" /> {tx('Bitkinizin tarlada olduğu aylar')}
          </p>
        )}
      </div>

      {/* Teknik ayrıntı: isteyene */}
      <details className="group border-t border-[#ecdcae] bg-white/50">
        <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3.5 text-sm font-semibold text-[#5a4a2a] hover:bg-white/70 sm:px-7">
          {tx('Teknik ayrıntı')}
          <ChevronDown size={17} className="transition-transform group-open:rotate-180" />
        </summary>
        <div className="px-5 pb-5 sm:px-7">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl bg-white px-4 py-3 ring-1 ring-[#ecdcae]">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#8a7a55]">{tx('Yıllık ortalama')}</p>
              <p className="mt-0.5 font-display text-2xl tabular-nums text-[#17352a]">
                {f1(p.yillik)} <span className="text-sm text-[#8a7a55]">MJ/m²·{tx('gün')}</span>
              </p>
              <p className="text-xs text-[#8a7a55]">≈ {f0(dli(p.yillik))} mol/m²·{tx('gün')} (DLI) · {tx(isikSinifi(dli(p.yillik)).ad)}</p>
            </div>
            {p.sezon && (
              <div className="rounded-2xl bg-white px-4 py-3 ring-1 ring-[#ecdcae]">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#8a7a55]">{tx('Büyüme sezonu')} · {sezonEtiket}</p>
                <p className="mt-0.5 font-display text-2xl tabular-nums text-[#17352a]">
                  {f1(p.sezon.ortalama)} <span className="text-sm text-[#8a7a55]">MJ/m²·{tx('gün')}</span>
                </p>
                <p className="text-xs text-[#8a7a55]">≈ {f0(dli(p.sezon.ortalama))} mol/m²·{tx('gün')} (DLI) · {tx(sinif.ad)}</p>
              </div>
            )}
          </div>
          <ul className="mt-3 space-y-1.5 text-xs leading-5 text-[#5a4a2a]">
            <li>
              <b className="text-[#17352a]">PAR:</b>{' '}
              {tx('Güneş ışığının bitkinin fotosentezde kullanabildiği kısmı (400–700 nm). Fotosentez intensitesini, yani bitkinin birim sürede ürettiği şeker miktarını belirleyen ana etkendir.')}
            </li>
            <li>
              <b className="text-[#17352a]">{tx('Işık ve su birlikte:')}</b>{' '}
              {tx('fotosentez için gözenekler açılır, CO₂ girer, su terlenir (transpirasyon). Susuz kalan bitki gözeneğini kapatır, ışık bol olsa da fotosentez düşer.')}
            </li>
            <li>
              <b className="text-[#17352a]">{tx('DLI (günlük ışık integrali):')}</b>{' '}
              {tx('bir günde yaprağa düşen toplam fotosentetik ışık, mol/m²·gün. 1 MJ PAR ≈ 4,57 mol foton.')}
            </li>
          </ul>
          <p className="mt-3 text-[11px] leading-4 text-[#8a7a55]">
            {tx(kaynak)}
            {p.ulke === 'DE'
              ? tx(', eyaletin temsilci istasyonları için. Tarlanın yönü, eğimi ve gölgelenme bu değeri değiştirebilir.')
              : p.ulke === 'DUNYA'
                ? tx(', bölge merkezi için (yaklaşık). Tarlanın yönü, eğimi ve gölgelenme bu değeri değiştirebilir.')
                : tx(', il merkezi için. Tarlanın yönü, eğimi ve gölgelenme bu değeri değiştirebilir.')}
          </p>
        </div>
      </details>
    </section>
  );
}
