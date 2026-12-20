'use client';
/**
 * Leaflet haritası: Esri uydu görüntüsü + yer adları katmanı.
 * Leaflet tarayıcıda çalışır; sunucuda içe aktarılmaması için dinamik yüklenir.
 */
import type * as LT from 'leaflet';

export type L = typeof LT;

let yukleme: Promise<L> | undefined;
export const leafletYukle = () => (yukleme ??= import('leaflet').then((m) => (m.default ?? m) as L));

const TURKIYE: [number, number] = [39.0, 35.2];

export function uyduHaritasi(L: L, kap: HTMLElement, tx: (s: string) => string) {
  const harita = L.map(kap, { zoomControl: false, attributionControl: true, maxZoom: 20, tap: true } as LT.MapOptions).setView(TURKIYE, 6);
  L.control.zoom({ position: 'bottomright' }).addTo(harita);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 20,
    maxNativeZoom: 19,
    attribution: tx('Uydu görüntüsü') + ': Esri, Maxar, Earthstar Geographics',
  }).addTo(harita);
  // Köy, yol ve yer adları (tarlanın yerini bulmayı kolaylaştırır)
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 20,
    maxNativeZoom: 19,
    opacity: 0.85,
  }).addTo(harita);
  harita.attributionControl.setPrefix(false);
  return harita;
}

/** Konum noktası (mavi nokta + doğruluk dairesi) */
export function konumIsareti(L: L, harita: LT.Map) {
  // Numune noktalarının üstünde görünsün
  if (!harita.getPane('konum')) harita.createPane('konum').style.zIndex = '650';
  const daire = L.circle([0, 0], { pane: 'konum', radius: 1, color: '#3b82f6', weight: 1, fillColor: '#3b82f6', fillOpacity: 0.15, interactive: false });
  const nokta = L.circleMarker([0, 0], { pane: 'konum', radius: 9, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, interactive: false });
  let ekli = false;
  return {
    guncelle(lat: number, lng: number, dogruluk: number) {
      daire.setLatLng([lat, lng]).setRadius(Math.max(dogruluk, 3));
      nokta.setLatLng([lat, lng]);
      if (!ekli) { daire.addTo(harita); nokta.addTo(harita); ekli = true; }
    },
    kaldir() { daire.remove(); nokta.remove(); ekli = false; },
  };
}

/** Konum izni ve hata mesajları */
export function konumHatasi(e: GeolocationPositionError | Error, tx: (s: string) => string) {
  if ('code' in e) {
    if (e.code === 1) return tx('Konum izni verilmedi. Tarayıcı ayarlarından bu siteye konum izni verin.');
    if (e.code === 2) return tx('Konum bulunamadı. Açık alanda, telefonun konum servisi açıkken tekrar deneyin.');
    if (e.code === 3) return tx('Konum zamanında alınamadı. Biraz bekleyip tekrar deneyin.');
  }
  return tx('Konum alınamadı.');
}

export const konumVar = () => typeof navigator !== 'undefined' && 'geolocation' in navigator;
