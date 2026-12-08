import { describe, it, expect, vi, beforeEach } from 'vitest'

let usuario: { id: string; activo: boolean } | null = { id: 'u-1', activo: true }
const rpc = vi.fn(async () => ({ data: usuario ? [usuario] : [], error: null }))
const generateLink = vi.fn()
vi.mock('@/lib/supabase/admin', () => ({
    crearClienteAdmin: () => ({ rpc, auth: { admin: { generateLink } } }),
}))

const sesion = { 'access-token': 'tok', client: 'cli', uid: 'ana@x.com' }
const peticion = (cuerpo: unknown) => new Request('https://cobros.test/api/chatwoot/acceso', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo),
})

beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.stubEnv('CHATWOOT_URL', 'https://chat.test/app')
    vi.stubEnv('CHATWOOT_ACCOUNT_ID', '1')
    usuario = { id: 'u-1', activo: true }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ email: 'ana@x.com', accounts: [{ id: 1 }] }))))
})

describe('POST /api/chatwoot/acceso', () => {
    it('dice si el agente tiene cuenta en cobros, sin abrir sesión', async () => {
        const { POST } = await import('./route')

        const r = await POST(peticion({ sesion }))

        expect(await r.json()).toEqual({ acceso: true })
        expect(generateLink).not.toHaveBeenCalled()
        expect(r.headers.get('access-control-allow-origin')).toBe('https://chat.test')
    })

    it('sin usuario de cobros: acceso false', async () => {
        usuario = null
        const { POST } = await import('./route')

        expect(await (await POST(peticion({ sesion }))).json()).toEqual({ acceso: false })
    })

    it('sesión de Chatwoot inválida: acceso false', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })))
        const { POST } = await import('./route')

        expect(await (await POST(peticion({ sesion }))).json()).toEqual({ acceso: false })
    })

    it('responde a la comprobación previa del navegador solo para Chatwoot', async () => {
        const { OPTIONS } = await import('./route')

        const r = await OPTIONS()

        expect(r.status).toBe(204)
        expect(r.headers.get('access-control-allow-origin')).toBe('https://chat.test')
        expect(r.headers.get('access-control-allow-methods')).toContain('POST')
    })
})

describe('límite de intentos de /acceso', () => {
    it('los fallos con un correo no le esconden el ítem a otro agente', async () => {
        const { POST } = await import('./route')
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })))
        for (let i = 0; i < 80; i++) await POST(peticion({ sesion: { ...sesion, uid: 'atacante@x.com' } }))
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ email: 'ana@x.com', accounts: [{ id: 1 }] }))))
        expect(await (await POST(peticion({ sesion }))).json()).toEqual({ acceso: true })
    })

    it('con el cupo agotado responde 429, no «sin acceso»', async () => {
        const { POST } = await import('./route')
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })))
        for (let i = 0; i < 20; i++) await POST(peticion({ sesion }))
        expect((await POST(peticion({ sesion }))).status).toBe(429)
    })
})
