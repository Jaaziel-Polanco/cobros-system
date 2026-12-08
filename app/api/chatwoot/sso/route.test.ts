/**
 * Entrada a cobros con la sesión de Chatwoot (`POST /api/chatwoot/sso`).
 * Chatwoot, Supabase Auth y las cookies van con dobles: lo que se prueba es
 * a quién se le abre sesión y a quién no.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const verifyOtp = vi.fn(async () => ({ error: null }))
const signOut = vi.fn(async () => ({ error: null }))
const generateLink = vi.fn(async () => ({ data: { properties: { hashed_token: 'hash-1' } }, error: null }))
let usuario: { id: string; activo: boolean } | null = { id: 'u-1', activo: true }
const rpc = vi.fn(async () => ({ data: usuario ? [usuario] : [], error: null }))

vi.mock('@/lib/supabase/admin', () => ({
    crearClienteAdmin: () => ({ rpc, auth: { admin: { generateLink } } }),
}))
vi.mock('@/lib/supabase/server', () => ({
    createClient: async () => ({ auth: { verifyOtp, signOut } }),
}))

let perfil: { status: number; cuerpo?: unknown } = { status: 200, cuerpo: { email: 'Ana@X.com', accounts: [{ id: 1 }] } }

const sesion = { 'access-token': 'tok', client: 'cli', uid: 'ana@x.com' }

function peticion(cuerpo: unknown) {
    return new Request('https://cobros.test/api/chatwoot/sso', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(cuerpo),
    })
}

beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.stubEnv('CHATWOOT_URL', 'https://chat.test')
    vi.stubEnv('CHATWOOT_ACCOUNT_ID', '1')
    usuario = { id: 'u-1', activo: true }
    perfil = { status: 200, cuerpo: { email: 'Ana@X.com', accounts: [{ id: 1 }] } }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(perfil.cuerpo ?? {}), { status: perfil.status })))
})

describe('POST /api/chatwoot/sso', () => {
    it('abre la sesión de cobros del agente con su correo de Chatwoot', async () => {
        const { POST } = await import('./route')

        const r = await POST(peticion({ sesion }))

        expect(r.status).toBe(200)
        expect(rpc).toHaveBeenCalledWith('usuario_cobros_por_correo', { p_email: 'ana@x.com' })
        expect(generateLink).toHaveBeenCalledWith({ type: 'magiclink', email: 'ana@x.com' })
        expect(verifyOtp).toHaveBeenCalledWith({ type: 'magiclink', token_hash: 'hash-1' })
    })

    it('sin usuario de cobros con ese correo: 403 y ninguna sesión', async () => {
        usuario = null
        const { POST } = await import('./route')

        const r = await POST(peticion({ sesion }))

        expect(r.status).toBe(403)
        expect(await r.json()).toEqual({ ok: false, motivo: 'sin_acceso' })
        expect(generateLink).not.toHaveBeenCalled()
        expect(verifyOtp).not.toHaveBeenCalled()
    })

    it('usuario de cobros desactivado: 403', async () => {
        usuario = { id: 'u-1', activo: false }
        const { POST } = await import('./route')

        expect((await POST(peticion({ sesion }))).status).toBe(403)
        expect(verifyOtp).not.toHaveBeenCalled()
    })

    it('sesión de Chatwoot falsa o caducada: 401', async () => {
        perfil = { status: 401 }
        const { POST } = await import('./route')

        expect((await POST(peticion({ sesion }))).status).toBe(401)
        expect(rpc).not.toHaveBeenCalled()
    })

    it('cuerpo sin sesión: 400', async () => {
        const { POST } = await import('./route')

        expect((await POST(peticion({}))).status).toBe(400)
    })

    it('sin CHATWOOT_URL configurada: 503', async () => {
        vi.stubEnv('CHATWOOT_URL', '')
        const { POST } = await import('./route')

        expect((await POST(peticion({ sesion }))).status).toBe(503)
    })
})

describe('sesión que quedó de otro agente y límite de intentos', () => {
    it('si se le niega la entrada, se cierra la sesión de cobros que hubiera en el iframe', async () => {
        usuario = null
        const { POST } = await import('./route')
        expect((await POST(peticion({ sesion }))).status).toBe(403)
        expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
    })

    it('una sesión de Chatwoot falsa también cierra la sesión que hubiera', async () => {
        perfil = { status: 401 }
        const { POST } = await import('./route')
        expect((await POST(peticion({ sesion }))).status).toBe(401)
        expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
    })

    it('las entradas buenas no gastan cupo (todo el equipo entra a la vez)', async () => {
        const { POST } = await import('./route')
        for (let i = 0; i < 30; i++) expect((await POST(peticion({ sesion }))).status).toBe(200)
    })

    it('los intentos fallidos con un correo no bloquean a los demás agentes', async () => {
        const { POST } = await import('./route')
        perfil = { status: 401 }
        for (let i = 0; i < 30; i++) await POST(peticion({ sesion: { ...sesion, uid: 'atacante@x.com' } }))
        perfil = { status: 200, cuerpo: { email: 'ana@x.com', accounts: [{ id: 1 }] } }
        expect((await POST(peticion({ sesion }))).status).toBe(200)
    })

    it('demasiados fallos con el mismo correo: 429', async () => {
        const { POST } = await import('./route')
        perfil = { status: 401 }
        for (let i = 0; i < 20; i++) await POST(peticion({ sesion }))
        expect((await POST(peticion({ sesion }))).status).toBe(429)
    })
})
