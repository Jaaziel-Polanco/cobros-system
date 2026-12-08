import { describe, it, expect, vi } from 'vitest'

const createServerClient = vi.fn(() => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
}))
vi.mock('@supabase/ssr', () => ({ createServerClient }))

describe('OPCIONES_COOKIE_SESION', () => {
    it('particiona la cookie para que la sesión viva dentro del iframe de Chatwoot', async () => {
        const { OPCIONES_COOKIE_SESION } = await import('./opciones-cookie')

        expect(OPCIONES_COOKIE_SESION).toEqual({
            name: 'sb-cobros-auth',
            path: '/',
            sameSite: 'none',
            secure: true,
            partitioned: true,
        })
    })

    it('el middleware crea el cliente con esas opciones', async () => {
        vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://x.supabase.co')
        vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon')
        const { OPCIONES_COOKIE_SESION } = await import('./opciones-cookie')
        const { updateSession } = await import('./middleware')
        const { NextRequest } = await import('next/server')

        await updateSession(new NextRequest('https://cobros.test/dashboard'))

        expect(createServerClient).toHaveBeenCalledWith(
            expect.anything(), expect.anything(),
            expect.objectContaining({ cookieOptions: OPCIONES_COOKIE_SESION }),
        )
    })
})
