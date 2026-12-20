import { notFound, redirect } from 'next/navigation';
import { ceviriAl } from '@/lib/dilSunucu';
import { AppHeader } from '@/components/site';
import { NumuneSahaD } from '@/components/harita/dinamik';
import { oturumKullanici } from '@/lib/supabase/server';
import type { Tarla } from '@/lib/veri';

export async function generateMetadata() {
  const { tx } = await ceviriAl();
  return { title: tx('Numune alma') };
}

export default async function NumuneSayfasi({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await oturumKullanici();
  const { data: tarla } = await supabase.from('tarlalar').select('*').eq('id', id).maybeSingle<Tarla>();
  if (!tarla) notFound();
  // Plan yoksa önce tarlayı işaretlet
  if (!tarla.numune?.bolgeler?.length) redirect(`/tarlalar/${id}/harita`);
  return (
    <div className="flex min-h-screen flex-col bg-[#f5f0e6]">
      <AppHeader aktif="tarlalar" />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-5 sm:px-8 sm:py-8">
        <NumuneSahaD tarla={{ id: tarla.id, ad: tarla.ad, bitki: tarla.bitki, numune: tarla.numune }} />
      </main>
    </div>
  );
}
