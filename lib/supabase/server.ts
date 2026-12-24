import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { fetchRetryingFreshToken } from "@/lib/supabase/fetch";

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: fetchRetryingFreshToken },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Server Components cannot write cookies; proxy.ts handles
            // session refresh and cookie writes on every request.
          }
        },
      },
    },
  );
}
