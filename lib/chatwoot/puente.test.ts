import { describe, it, expect, vi, afterEach } from 'vitest'
import { destinoSeguro, entrarConChatwoot, pedirSesionChatwoot } from './puente'

describe('destinoSeguro', () => {
    it('deja pasar rutas internas', () => {
        expect(destinoSeguro('/clientes/abc?x=1')).toBe('/clientes/abc?x=1')
    })

    it.each(['//evil.com', 'https://evil.com', 'javascript:alert(1)', '/\\evil.com', '', null, undefined, 'clientes',
        '/\t/evil.com', '/\n/evil.com', '/\r/evil.com', '/\t\\evil.com'])(
        'manda al dashboard cualquier otra cosa: %s',
        (d) => { expect(destinoSeguro(d)).toBe('/dashboard') },
    )
})

const CHATWOOT = 'https://chat.test'
const sesion = { 'access-token': 'tok', client: 'cli', uid: 'ana@x.com' }

/** Una ventana con un padre que recibe mensajes y a la que se le pueden "enviar" mensajes. */
function ventanaFalsa() {
    const oyentes: ((e: MessageEvent) => void)[] = []
    const enviados: { data: unknown; origen: string }[] = []
    const ventana = {
        parent: { postMessage: (data: unknown, origen: string) => { enviados.push({ data, origen }) } },
        addEventListener: (_: string, fn: (e: MessageEvent) => void) => { oyentes.push(fn) },
        removeEventListener: (_: string, fn: (e: MessageEvent) => void) => {
            const i = oyentes.indexOf(fn); if (i >= 0) oyentes.splice(i, 1)
        },
    }
    const llega = (origin: string, data: unknown) => oyentes.slice().forEach(fn => fn({ origin, data } as MessageEvent))
    return { ventana: ventana as unknown as Window, enviados, llega }
}

afterEach(() => { vi.useRealTimers() })

describe('pedirSesionChatwoot', () => {
    it('saluda solo al origen de Chatwoot', async () => {
        const v = ventanaFalsa()
        const p = pedirSesionChatwoot(CHATWOOT, v.ventana, 1000)
        v.llega(CHATWOOT, { tipo: 'cobros:puente', sesion })
        await p

        expect(v.enviados).toEqual([{ data: { tipo: 'cobros:hola' }, origen: CHATWOOT }])
    })

    it('resuelve con la sesión que manda Chatwoot', async () => {
        const v = ventanaFalsa()
        const p = pedirSesionChatwoot(CHATWOOT, v.ventana, 1000)
        v.llega(CHATWOOT, { tipo: 'cobros:puente', sesion })

        expect(await p).toEqual(sesion)
    })

    it('ignora mensajes de otro origen y de otro tipo', async () => {
        vi.useFakeTimers()
        const v = ventanaFalsa()
        const p = pedirSesionChatwoot(CHATWOOT, v.ventana, 1000)
        v.llega('https://evil.com', { tipo: 'cobros:puente', sesion })
        v.llega(CHATWOOT, { tipo: 'otra-cosa', sesion })
        v.llega(CHATWOOT, { tipo: 'cobros:puente', sesion: { uid: 'x' } })
        vi.advanceTimersByTime(1001)

        expect(await p).toBeNull()
    })

    it('fuera de Chatwoot nadie responde: null al vencer el plazo', async () => {
        vi.useFakeTimers()
        const v = ventanaFalsa()
        const p = pedirSesionChatwoot(CHATWOOT, v.ventana, 1000)
        vi.advanceTimersByTime(1001)

        expect(await p).toBeNull()
    })
})

describe('entrarConChatwoot', () => {
    /** Ventana cuyo padre (Chatwoot) contesta al saludo con la sesión del agente actual. */
    function chatwootCon(uid: string) {
        const v = ventanaFalsa()
        const ventana = Object.assign(v.ventana, {
            parent: { postMessage: () => { queueMicrotask(() => v.llega(CHATWOOT, { tipo: 'cobros:puente', sesion: { ...sesion, uid } })) } },
        })
        return ventana as Window
    }
    function servidor(sesionCobros: string | null) {
        const llamadas: string[] = []
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            llamadas.push(url)
            if (url === '/api/chatwoot/sesion') {
                return sesionCobros
                    ? new Response(JSON.stringify({ usuario: { id: 'u', email: sesionCobros } }))
                    : new Response(JSON.stringify({ usuario: null }), { status: 401 })
            }
            return new Response(JSON.stringify({ ok: true }))
        }))
        return llamadas
    }
    afterEach(() => { vi.unstubAllGlobals() })

    it('si la sesión de cobros es del mismo agente, no vuelve a entrar', async () => {
        const llamadas = servidor('Ana@X.com')
        expect(await entrarConChatwoot(CHATWOOT, chatwootCon('ana@x.com'))).toBe('ok')
        expect(llamadas).not.toContain('/api/chatwoot/sso')
    })

    it('si la sesión de cobros que quedó es de otro agente, entra con la del agente actual', async () => {
        const llamadas = servidor('ana@x.com')
        expect(await entrarConChatwoot(CHATWOOT, chatwootCon('beto@x.com'))).toBe('ok')
        expect(llamadas).toContain('/api/chatwoot/sso')
    })

    it('sin respuesta de Chatwoot no se usa la sesión que haya quedado', async () => {
        vi.useFakeTimers()
        servidor('ana@x.com')
        const p = entrarConChatwoot(CHATWOOT, ventanaFalsa().ventana)
        await vi.advanceTimersByTimeAsync(5000)
        expect(await p).toBe('sin_chatwoot')
    })
})
