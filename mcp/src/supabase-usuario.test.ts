import { describe, it, expect, vi } from 'vitest'
import { crearAlmacen } from './almacen'
import { descifrar } from './cifrado'
import { crearSesiones } from './supabase-usuario'

const SECRETO = 'secreto-de-prueba-largo-1234567890'
type Perfil = { rol: string; activo: boolean }
let supabaseCaido = false

/** Doble mínimo de supabase-js: inicia sesión escribiendo en el storage que se le da. */
function fabrica(perfil: Perfil, email = 'dueno@x.com') {
    const signIn = vi.fn()
    const crear = vi.fn((_u: string, _k: string, opts: { auth: { storage: { setItem(k: string, v: string): unknown; getItem(k: string): unknown }; storageKey: string } }) => {
        const st = opts.auth.storage
        return {
            auth: {
                async signInWithPassword({ password }: { email: string; password: string }) {
                    signIn()
                    if (password !== 'bien') return { data: { session: null, user: null }, error: { message: 'Invalid login credentials' } }
                    const session = { access_token: 'a', refresh_token: 'r-secreto', user: { id: 'u1', email } }
                    await st.setItem(opts.auth.storageKey, JSON.stringify(session))
                    return { data: { session, user: session.user }, error: null }
                },
                async getUser() {
                    if (supabaseCaido) return { data: { user: null }, error: { name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 } }
                    const s = await st.getItem(opts.auth.storageKey)
                    return s ? { data: { user: { id: 'u1', email } }, error: null }
                        : { data: { user: null }, error: { name: 'AuthSessionMissingError', message: 'Auth session missing!', status: 400 } }
                },
                async getSession() {
                    const s = await st.getItem(opts.auth.storageKey)
                    return { data: { session: s ? JSON.parse(s as string) : null }, error: null }
                },
            },
            from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: perfil, error: null }) }) }) }),
        }
    })
    return { crear, signIn }
}

function montar(perfil: Perfil = { rol: 'admin', activo: true }, permitidos = ['dueno@x.com']) {
    const almacen = crearAlmacen(':memory:')
    const f = fabrica(perfil)
    const sesiones = crearSesiones({
        almacen, secreto: SECRETO, supabaseUrl: 'https://x.supabase.co', supabaseAnon: 'anon',
        correosPermitidos: new Set(permitidos), crear: f.crear as never,
    })
    return { almacen, sesiones, ...f }
}

describe('iniciarSesion', () => {
    it('admin activo en la lista: entra y su sesión queda cifrada en el almacén', async () => {
        const { sesiones, almacen } = montar()

        const r = await sesiones.iniciarSesion('dueno@x.com', 'bien')

        expect(r).toEqual({ ok: true, usuarioId: 'u1' })
        const guardado = almacen.leerValor('u1', 'sesion')!
        expect(guardado).not.toContain('r-secreto')
        expect(descifrar(guardado, SECRETO)).toContain('r-secreto')
    })

    it('correo fuera de la lista: ni siquiera intenta iniciar sesión', async () => {
        const { sesiones, signIn } = montar(undefined, ['otro@x.com'])

        expect(await sesiones.iniciarSesion('dueno@x.com', 'bien')).toMatchObject({ ok: false })
        expect(signIn).not.toHaveBeenCalled()
    })

    it('contraseña incorrecta', async () => {
        const { sesiones } = montar()
        expect(await sesiones.iniciarSesion('dueno@x.com', 'mal')).toEqual({ ok: false, motivo: 'Correo o contraseña incorrectos.' })
    })

    it.each([{ rol: 'agente', activo: true }, { rol: 'admin', activo: false }])('perfil %j: rechazado y sin sesión guardada', async (perfil) => {
        const { sesiones, almacen } = montar(perfil)

        expect(await sesiones.iniciarSesion('dueno@x.com', 'bien')).toMatchObject({ ok: false })
        expect(almacen.leerValor('u1', 'sesion')).toBeNull()
    })
})

describe('comprobarUsuario', () => {
    it('true para el admin conectado', async () => {
        const { sesiones } = montar()
        await sesiones.iniciarSesion('dueno@x.com', 'bien')
        expect(await sesiones.comprobarUsuario('u1')).toBe(true)
    })

    it('false si no hay sesión guardada', async () => {
        const { sesiones } = montar()
        expect(await sesiones.comprobarUsuario('u1')).toBe(false)
    })

    it('false si su correo salió de la lista', async () => {
        const almacen = crearAlmacen(':memory:')
        const f = fabrica({ rol: 'admin', activo: true })
        const base = { almacen, secreto: SECRETO, supabaseUrl: 'u', supabaseAnon: 'k', crear: f.crear as never }
        await crearSesiones({ ...base, correosPermitidos: new Set(['dueno@x.com']) }).iniciarSesion('dueno@x.com', 'bien')

        expect(await crearSesiones({ ...base, correosPermitidos: new Set() }).comprobarUsuario('u1')).toBe(false)
    })
})

describe('comprobarUsuario con Supabase caído', () => {
    it('lanza en vez de decir que no tiene acceso (no se borra nada)', async () => {
        const { sesiones, almacen } = montar()
        await sesiones.iniciarSesion('dueno@x.com', 'bien')
        supabaseCaido = true
        try {
            await expect(sesiones.comprobarUsuario('u1')).rejects.toThrow()
        } finally { supabaseCaido = false }
        expect(almacen.leerValor('u1', 'sesion')).not.toBeNull()
        expect(await sesiones.comprobarUsuario('u1')).toBe(true)
    })
})
