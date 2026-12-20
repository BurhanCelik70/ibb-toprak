'use client';
/** Harita bileşenleri yalnız tarayıcıda çalışır (Leaflet, GPS, telefon hafızası); sunucuda çizilmez. */
import dynamic from 'next/dynamic';
import { Loader2 } from 'lucide-react';

const Bekle = () => (
  <div className="grid h-[60vh] place-items-center rounded-[24px] bg-[#1b1f1a] text-white/70">
    <Loader2 className="animate-spin" />
  </div>
);

export const TarlaCizimD = dynamic(() => import('./TarlaCizim').then((m) => m.TarlaCizim), { ssr: false, loading: Bekle });
export const NumuneSahaD = dynamic(() => import('./NumuneSaha').then((m) => m.NumuneSaha), { ssr: false, loading: Bekle });
export const AnaHaritaD = dynamic(() => import('./AnaHarita').then((m) => m.AnaHarita), { ssr: false, loading: Bekle });
export const TarlaPaneliD = dynamic(() => import('./TarlaPaneli').then((m) => m.TarlaPaneli), { ssr: false, loading: () => <div className="grid h-[780px] max-h-[80vh] place-items-center rounded-[32px] bg-[#0d0f0c] text-white/60"><Loader2 className="animate-spin" /></div> });
