import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { ceviriAl } from '@/lib/dilSunucu';
import { AppHeader } from '@/components/site';
import { TarlaCizimD } from '@/components/harita/dinamik';
import { oturumKullanici } from '@/lib/supabase/server';
import type { Tarla } from '@/lib/veri';

export async function generateMetadata() {
  const { tx } = await ceviriAl();
  return { title: tx('Tarlamdan toprak al') };
}

export default async function TarlaHaritaSayfasi({ params }: { params: Promise<{ id: string }> }) {
  const { tx } = await ceviriAl();
  const { id } = await params;
  const { supabase } = await oturumKullanici();
  const { data: tarla } = await supabase.from('tarlalar').select('*').eq('id', id).maybeSingle<Tarla>();
  if (!tarla) notFound();
  return (
    <div className="flex min-h-screen flex-col bg-[#f5f0e6]">
      <AppHeader aktif="tarlalar" />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:px-8 sm:py-8">
        <Link href={`/tarlalar/${tarla.id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-[#476456]">
          <ChevronLeft size={16} /> {tx(tarla.ad)}
        </Link>
        <h1 className="mb-4 mt-2 font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">{tx('Tarlamdan toprak al')}</h1>
        <TarlaCizimD tarla={{ id: tarla.id, ad: tarla.ad, il: tarla.il, ilce: tarla.ilce, sinir: tarla.sinir ?? null, numune: tarla.numune ?? null }} />
      </main>
    </div>
  );
}
