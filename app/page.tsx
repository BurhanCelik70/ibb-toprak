import { ArrowRight, FileText, MapPinned } from 'lucide-react';
import Link from 'next/link';
import { headers } from 'next/headers';
import { ulkeGecerli } from '@/lib/bolgeler';
import { AnaHaritaD } from '@/components/harita/dinamik';
import { GorununceYukle } from '@/components/Gorununce';
import { DilSecici } from '@/components/DilSecici';
import { EbruGiris, YuzenMenu } from '@/components/VideoGiris';
import { SiteFooter } from '@/components/site';
import { oturumKullanici } from '@/lib/supabase/server';
import { DILLER, modullerAcik } from '@/lib/dil';
import { ceviriAl } from '@/lib/dilSunucu';
import { MARKA, markaAdi } from '@/lib/marka';
import { SITE_URL } from '@/lib/site';

/** Ana sayfanın tek resmî adresi (www'li ve www'siz, parametreli adresler buna bağlanır) */
export const metadata = { alternates: { canonical: '/' } };

/** Google için yapılandırılmış veri: site adı ve logo arama sonuçlarında doğru görünsün. */
const YAPILANDIRILMIS_VERI = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebSite', '@id': `${SITE_URL}/#site`, url: SITE_URL, name: MARKA.ad, alternateName: MARKA.kisa, inLanguage: 'tr-TR', description: MARKA.aciklama },
    {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#kurum`,
      name: MARKA.ad,
      url: SITE_URL,
      logo: `${SITE_URL}/logo.png`,
      parentOrganization: { '@type': 'CollegeOrUniversity', name: MARKA.kurum },
      member: MARKA.ekip.map((ad) => ({ '@type': 'Person', name: ad })),
    },
  ],
};

const MODUL_YOLLARI = [
  { href: '/ornek', resim: '/toprak.jpg' },
  { href: '/ornek/su', resim: '/su/kapak.webp' },
  { href: '/noksanliklar', resim: '/noksanlik/misir-fe.webp' },
  { href: '/noksanliklar/teshis', resim: '/noksanlik/uzum-fe.webp' },
  { href: '/besinler', resim: '/besin/n.webp' },
];

/** Ana sayfadaki dört adım: ebru konseptli resimler (Türkçe kaynak metin; çevirisi tx ile) */
const ADIMLAR = [
  { resim: '/adimlar/ebru-1.webp', b: 'Tarlanızı işaretleyin', d: 'Uydu haritasında köşelere dokunun ya da kenarından yürüyün.' },
  { resim: '/adimlar/ebru-2.webp', b: 'Doğru yerden toprak alın', d: 'Telefon her bölgede nereden, kaç santimden alacağınızı gösterir.' },
  { resim: '/adimlar/ebru-3.webp', b: 'Laboratuvara götürün', d: 'Torbalar etiketli, istenecek analizlerin listesi hazır.' },
  { resim: '/adimlar/ebru-4.webp', b: 'Bölge bölge gübre planı', d: 'Sonucu yükleyin; nereye ne kadar, nerede kısacağınızı söyleyelim.' },
];

/** Kısa, dostça toprak öğütleri */
const OGUTLER = [
  { b: 'Toprağınızı tanımadan gübre atmayın.', d: 'Eksik olanı verin, yeterli olanı atlayın; hem cebiniz hem toprağınız kazanır.' },
  { b: 'Kumlu, tınlı ve killi toprak aynı değildir.', d: 'Suyu ve besini farklı tutarlar; gübrenin miktarı, zamanı ve kaça bölüneceği de farklı olmalı.' },
  { b: 'Her tarlaya aynı reçete masraftır.', d: 'Her tarla, hatta tarlanın her bölgesi ayrıdır; ihtiyaca göre gübreleme boşa giden parayı keser.' },
];


export default async function AnaSayfa() {
  const { dil, t, tx } = await ceviriAl();
  let girisli = false;
  try {
    girisli = !!(await oturumKullanici()).kullaniciId;
  } catch {
    // Supabase ayarlanmamışsa misafir
  }
  // Haritanın açılacağı ülke: önce bağlanılan yer (Vercel IP ülkesi), sonra tarayıcı dili (tr-TR, de-AT…), sonra site dili
  const bas = await headers();
  const dilBolgesi = (bas.get('accept-language') ?? '').match(/^[a-z]{2,3}-([A-Z]{2})/)?.[1];
  const ilkUlke =
    [bas.get('x-vercel-ip-country')?.toUpperCase(), dilBolgesi].find((u): u is string => !!u && ulkeGecerli(u)) ??
    (dil === 'de' ? 'DE' : dil === 'es' ? 'ES' : 'TR');
  /** İki başlangıç: giriş → tarla ekle → haritaya ya da analiz yüklemeye */
  const baslat = (devam: 'harita' | 'analiz') => {
    const hedef = `/tarlalar/yeni?devam=${devam}`;
    return girisli ? hedef : `/giris?sonra=${encodeURIComponent(hedef)}`;
  };
  const sh = t.sahne;
  const mn = t.menu;
  const a = t.ana;
  // Su karnesi, noksanlık ve besin rehberi henüz yalnızca Türkçe: Almancada yalnız çevrilmiş modüller gösterilir
  const MODULLER = MODUL_YOLLARI.map((y, k) => ({ ...y, ...a.moduller[k] })).filter((x) => modullerAcik(dil) || x.href === '/ornek');
  const veri = {
    ...YAPILANDIRILMIS_VERI,
    '@graph': [{ ...YAPILANDIRILMIS_VERI['@graph'][0], name: markaAdi(dil), inLanguage: DILLER[dil].locale, description: t.marka.aciklama }, YAPILANDIRILMIS_VERI['@graph'][1]],
  };
  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-[#f5f0e6] text-[#1d2a22]">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(veri) }} />
      <EbruGiris
        logoAlt={dil === 'tr' ? MARKA.logoSatirlari[1] : t.marka.logoAlt}
        markaAd={markaAdi(dil)}
        m={{ bolum: sh.bolum, baslik: sh.paneller[0].baslik, metin: sh.paneller[0].metin, asagi: sh.asagi, basla: sh.basla, ornek: sh.ornek }}
        baslaHref="/tarlalar"
        ustSag={
          <>
            <Link
              href={girisli ? '/tarlalar' : '/giris'}
              className="rounded-full border border-white/30 bg-black/15 px-4 py-2 text-sm font-semibold text-white backdrop-blur hover:bg-white/15"
            >
              {girisli ? mn.tarlalar : mn.giris}
            </Link>
            <DilSecici dil={dil} seffaf etiket={mn.dil} baslik={mn.dilSec} />
          </>
        }
      />
      <YuzenMenu
        etiket={sh.menu}
        markaAd={markaAdi(dil)}
        linkler={[
          { href: baslat('harita'), ad: tx('Tarlamdan toprak al') },
          { href: baslat('analiz'), ad: tx('Toprak analizimi yorumla') },
          ...(girisli ? [] : [{ href: '/giris', ad: mn.giris }]),
        ]}
        cta={girisli ? { href: '/tarlalar', ad: mn.tarlalar } : { href: '/tarlalar', ad: sh.basla }}
      />

      {/* Ne işe yarıyoruz: dört adım, ebru resimli */}
      <section id="icerik" className="scroll-mt-6 px-5 pt-20 sm:px-8 lg:pt-28" aria-labelledby="ne-yapariz">
        <div className="mx-auto max-w-6xl">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#a87a2a]">{tx('Ne işe yarıyoruz?')}</p>
          <h2 id="ne-yapariz" className="mt-4 max-w-3xl font-display text-4xl font-medium leading-[1.08] tracking-[-0.02em] sm:text-5xl">
            {tx('Toprağınızı tanıyalım, gübrenizi ona göre verelim.')}
          </h2>
          <ol className="mt-8 grid grid-cols-2 gap-3 sm:mt-10 sm:gap-5 lg:grid-cols-4">
            {ADIMLAR.map(({ resim, b, d }, k) => (
              <li key={b} className="isikli-kart group" style={{ animationDelay: `${-k * 1.6}s` }}>
                <span className="relative block h-full overflow-hidden rounded-[18.5px] bg-white sm:rounded-[24.5px]">
                  <span className="relative block aspect-[4/3] overflow-hidden bg-[#1c4734]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={resim} alt="" loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]" />
                    <span className="absolute left-2.5 top-2.5 grid h-8 w-8 place-items-center rounded-full bg-[#1c4734]/85 font-display text-base text-[#e2b65c] backdrop-blur sm:left-3 sm:top-3 sm:h-9 sm:w-9 sm:text-lg">{k + 1}</span>
                  </span>
                  <span className="block p-3.5 sm:p-5">
                    <span className="block font-display text-[17px] font-medium leading-snug text-[#17352a] sm:text-xl">{tx(b)}</span>
                    <span className="mt-1 block text-xs leading-5 text-[#5e6a60] sm:mt-1.5 sm:text-sm sm:leading-6">{tx(d)}</span>
                  </span>
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-8 grid gap-3 sm:flex sm:flex-wrap sm:items-center">
            <Link href={baslat('harita')} className="inline-flex items-center justify-center gap-2 rounded-full bg-[#1c4734] px-7 py-4 text-base font-bold text-white shadow-[0_14px_30px_-14px_rgba(28,71,52,.8)] hover:bg-[#245c43]">
              <MapPinned size={19} /> {tx('Tarlamdan toprak al')}
            </Link>
            <Link href={baslat('analiz')} className="inline-flex items-center justify-center gap-2 rounded-full border-2 border-[#1c4734] px-7 py-3.5 text-base font-bold text-[#1c4734] hover:bg-[#1c4734] hover:text-white">
              <FileText size={19} /> {tx('Toprak analizim var, başla')}
            </Link>
          </div>
          <ul className="mt-8 grid gap-x-8 gap-y-3 border-t border-[#1d2a22]/10 pt-6 text-sm text-[#5e6a60] md:grid-cols-3">
            {OGUTLER.map(({ b, d }) => (
              <li key={b}>
                <span className="font-semibold text-[#17352a]">{tx(b)}</span> {tx(d)}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Modüller */}
      <section id="moduller-bolum" className="scroll-mt-6 px-5 pt-20 sm:px-8 lg:pt-28" aria-labelledby="moduller">
        <div className="mx-auto max-w-6xl">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#a87a2a]">{a.modullerUst}</p>
          <h2 id="moduller" className="mt-4 max-w-2xl font-display text-4xl font-medium leading-[1.08] tracking-[-0.02em] sm:text-5xl">
            {a.modullerBaslik}
          </h2>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {MODULLER.map((m) => (
              <Link key={m.href} href={m.href} className="group flex flex-col overflow-hidden rounded-[26px] border border-[#e3dccb] bg-white transition hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-24px_rgba(18,20,16,.5)]">
                <span className="relative block aspect-[4/3] overflow-hidden bg-[#e9e3d4]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={m.resim} alt="" loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]" />
                  <span className="absolute left-3 top-3 rounded-full bg-black/55 px-3 py-1 text-xs font-semibold text-white backdrop-blur">{m.etiket}</span>
                </span>
                <span className="flex flex-1 flex-col p-5">
                  <span className="font-display text-xl font-medium text-[#17352a]">{m.baslik}</span>
                  <span className="mt-2 text-sm leading-6 text-[#5e6a60]">{m.metin}</span>
                  <span className="mt-auto inline-flex items-center gap-1 pt-4 text-sm font-bold text-[#2f7a4f]">
                    {m.link} <ArrowRight size={16} className="transition-transform group-hover:translate-x-1" />
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Tarlanızı haritada bulun */}
      <section id="harita" className="mt-20 scroll-mt-6 bg-[#121410] text-white lg:mt-28">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 lg:py-28">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#e2b65c]">{tx('Uydu haritası')}</p>
          <h2 className="mt-4 max-w-3xl font-display text-4xl font-medium leading-[1.08] tracking-[-0.02em] sm:text-5xl">
            {tx('Tarlanızı haritada bulun')}
          </h2>
          <p className="mt-5 max-w-2xl text-base leading-7 text-white/65">
            {tx('Ülkenizi seçin, köyünüzü arayın ya da tarladaysanız konumunuza gidin. Tarlanızı kaydedin; sınırını işaretleyin, numune noktalarını size gösterelim.')}
          </p>
          <div className="mt-10">
            <GorununceYukle yer="h-[calc(60vh+120px)] min-h-[460px] rounded-[24px] bg-[#1b1f1a]">
              <AnaHaritaD girisli={girisli} ilkUlke={ilkUlke} />
            </GorununceYukle>
          </div>
        </div>
      </section>

      {/* Son çağrı */}
      <section className="relative overflow-hidden bg-[#121410] text-white">
        <div className="absolute inset-0 bg-[url('/hasat.jpg')] bg-cover bg-[center_30%] opacity-70" aria-hidden />
        <div className="absolute inset-0 bg-gradient-to-r from-[#121410] via-[#121410]/70 to-transparent" aria-hidden />
        <div className="relative mx-auto max-w-6xl px-5 py-24 sm:px-8 lg:py-32">
          <h2 className="max-w-lg font-display text-4xl font-medium leading-[1.05] tracking-[-0.02em] sm:text-6xl">{a.sonBaslik}</h2>
          <p className="mt-5 max-w-md text-white/70">{a.sonMetin}</p>
          <Link
            href="/tarlalar"
            className="group mt-9 inline-flex items-center gap-2 rounded-full bg-[#f5f0e6] px-7 py-4 font-semibold text-[#121410] transition hover:bg-white"
          >
            {a.basla} <ArrowRight size={18} className="transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      </section>

      <SiteFooter />
      {/* Yüzen menü altbilgiyi örtmesin */}
      <div className="h-24 bg-[#0e100c] print:hidden" aria-hidden />
    </div>
  );
}
