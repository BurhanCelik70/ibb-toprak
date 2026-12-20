'use client';
/**
 * Ağır parçaları (harita, video) yalnız ekrana yaklaşınca çalıştırır; sayfa açılışı hafif kalır.
 */
import { useEffect, useRef, useState } from 'react';

/** Çocuğu ekrana ~400 px kala çizer; o zamana kadar aynı boyda boş yer tutar */
export function GorununceYukle({ children, yer }: { children: React.ReactNode; yer: string }) {
  const kap = useRef<HTMLDivElement>(null);
  const [gorundu, setGorundu] = useState(false);
  useEffect(() => {
    const el = kap.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (g) => {
        if (g.some((x) => x.isIntersecting)) {
          setGorundu(true);
          io.disconnect();
        }
      },
      { rootMargin: '400px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={kap}>{gorundu ? children : <div className={yer} />}</div>;
}

/** Sessiz döngü video: ekrandayken oynar, ekrandan çıkınca durur; önceden indirilmez */
export function GorununceVideo({ src, poster, className }: { src: string; poster?: string; className?: string }) {
  const v = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = v.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (g) => {
        if (g.some((x) => x.isIntersecting)) void el.play().catch(() => {});
        else el.pause();
      },
      { threshold: 0.25 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <video ref={v} src={src} poster={poster} muted loop playsInline preload="none" aria-hidden className={className} />;
}
