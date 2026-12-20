-- =============================================================================
-- Harita ve toprak numunesi (Kasım 2026)
-- Supabase panelinde: SQL Editor → New query → bu dosyanın tamamını yapıştır → Run
-- Tekrar çalıştırılabilir. Mevcut tarlalara dokunmaz; yalnız iki boş sütun ekler.
-- =============================================================================

-- Tarlanın sınırı (GeoJSON Polygon / MultiPolygon, koordinatlar [boylam, enlem])
alter table public.tarlalar add column if not exists sinir jsonb;

-- Numune planı: bölgeler, numune noktaları ve sahada alınanlar (lib/harita.ts → NumunePlani)
alter table public.tarlalar add column if not exists numune jsonb;
