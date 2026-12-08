import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { OPCIONES_COOKIE_SESION } from './opciones-cookie'

export async function updateSession(request: NextRequest) {
    let supabaseResponse = NextResponse.next({ request })

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookieOptions: OPCIONES_COOKIE_SESION,
            cookies: {
                getAll() {
                    return request.cookies.getAll()
                },
                setAll(cookiesToSet) {
                    cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
                    supabaseResponse = NextResponse.next({ request })
                    cookiesToSet.forEach(({ name, value, options }) =>
                        supabaseResponse.cookies.set(name, value, options)
                    )
                },
            },
        }
    )

    try {
        const { data: { user } } = await supabase.auth.getUser()
        return { supabaseResponse, user }
    } catch (err: unknown) {
        const error = err as Error & { cause?: unknown }
        console.error('[Middleware] supabase.auth.getUser() failed:', error.message)
        if (error.cause) {
            console.error('[Middleware] Cause:', error.cause)
        }
        return { supabaseResponse, user: null }
    }
}
