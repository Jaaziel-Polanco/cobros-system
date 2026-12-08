import { createBrowserClient } from '@supabase/ssr'
import { OPCIONES_COOKIE_SESION } from './opciones-cookie'

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookieOptions: OPCIONES_COOKIE_SESION }
  )
}
