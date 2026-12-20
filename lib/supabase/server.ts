import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

/** Sunucu bileşenleri, server action'lar ve API route'ları için. Her istekte yeniden oluşturun. */
export async function createClient() {
  const cookieStore = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Server Component içinden çağrıldıysa yok sayılır; oturumu proxy yeniler.
        }
      },
    },
  });
}

/** Giriş yapmış kullanıcının kimliği (yoksa null). Yetki kararları için getClaims kullanılır. */
export async function oturumKullanici() {
  const supabase = await createClient();
  // Supabase takılırsa sayfa sonsuza dek beklemesin
  const sonuc = await Promise.race([
    supabase.auth.getClaims().catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), 4000)),
  ]);
  const id = sonuc?.data?.claims?.sub as string | undefined;
  return { supabase, kullaniciId: id ?? null };
}
