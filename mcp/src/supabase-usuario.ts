import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Almacen } from './almacen.js'
import { cifrar, descifrar } from './cifrado.js'
import type { ResultadoInicio } from './oauth.js'

/**
 * El MCP habla con Supabase COMO el dueño: con su propia sesión, no con
 * service_role. Así aplica la RLS, `auth.uid()` es él (p. ej. en
 * `registrado_por` de los pagos) y corren los mismos triggers que en la app.
 *
 * La contraseña solo se usa para iniciar sesión. Lo que queda guardado es
 * la sesión de Supabase (con su token de refresco), cifrada en el almacén;
 * supabase-js la refresca y guarda la versión rotada por el mismo storage.
 */
const CLAVE = 'sesion'
const NO_ACCESO = 'Este usuario no tiene acceso al MCP.'

type Crear = typeof createClient

export interface OpcionesSesiones {
    almacen: Almacen
    secreto: string
    supabaseUrl: string
    supabaseAnon: string
    correosPermitidos: Set<string>
    crear?: Crear
}

export function crearSesiones(o: OpcionesSesiones) {
    const crear = o.crear ?? createClient
    const clientes = new Map<string, SupabaseClient>()

    const nuevoCliente = (storage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }) =>
        crear(o.supabaseUrl, o.supabaseAnon, {
            auth: { storage, storageKey: CLAVE, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false },
        })

    const storageDe = (usuarioId: string) => ({
        getItem: (k: string) => {
            const v = o.almacen.leerValor(usuarioId, k)
            if (!v) return null
            try { return descifrar(v, o.secreto) } catch { return null }
        },
        setItem: (k: string, v: string) => o.almacen.guardarValor(usuarioId, k, cifrar(v, o.secreto)),
        removeItem: (k: string) => o.almacen.borrarValor(usuarioId, k),
    })

    async function perfilValido(cliente: SupabaseClient, usuarioId: string): Promise<boolean> {
        const { data, error } = await cliente.from('profiles').select('rol, activo').eq('id', usuarioId).single()
        // Sin fila (PGRST116) = sin acceso; cualquier otro error no permite saberlo.
        if (error && (error as { code?: string }).code !== 'PGRST116') throw new Error(`perfil: ${error.message}`)
        const p = data as { rol?: string; activo?: boolean } | null
        return p?.rol === 'admin' && p.activo === true
    }

    /** Cliente de Supabase con la sesión del usuario (uno por usuario, para no refrescar dos veces a la vez). */
    function clientePara(usuarioId: string): SupabaseClient {
        let c = clientes.get(usuarioId)
        if (!c) {
            c = nuevoCliente(storageDe(usuarioId))
            clientes.set(usuarioId, c)
        }
        return c
    }

    return {
        clientePara,

        async iniciarSesion(email: string, clave: string): Promise<ResultadoInicio> {
            if (!o.correosPermitidos.has(email)) return { ok: false, motivo: NO_ACCESO }
            const memoria = new Map<string, string>()
            const temporal = nuevoCliente({
                getItem: k => memoria.get(k) ?? null,
                setItem: (k, v) => { memoria.set(k, v) },
                removeItem: k => { memoria.delete(k) },
            })
            const { data, error } = await temporal.auth.signInWithPassword({ email, password: clave })
            if (error || !data.user) return { ok: false, motivo: 'Correo o contraseña incorrectos.' }
            if (!(await perfilValido(temporal, data.user.id))) return { ok: false, motivo: NO_ACCESO }

            const sesion = memoria.get(CLAVE)
            if (!sesion) return { ok: false, motivo: 'No se pudo guardar la sesión.' }
            o.almacen.guardarValor(data.user.id, CLAVE, cifrar(sesion, o.secreto))
            clientes.delete(data.user.id)
            return { ok: true, usuarioId: data.user.id }
        },

        /**
         * ¿Sigue pudiendo usar el MCP? Se llama en cada refresco del token OAuth.
         * Solo responde «no» cuando es seguro (sesión revocada o inexistente,
         * fuera de la lista, no admin o inactivo); si Supabase no responde,
         * lanza, para no desconectar al dueño por un fallo pasajero.
         */
        async comprobarUsuario(usuarioId: string): Promise<boolean> {
            const c = clientePara(usuarioId)
            const { data, error } = await c.auth.getUser()
            if (error) {
                if (esErrorDefinitivo(error)) return false
                throw new Error(`Supabase Auth: ${error.message}`)
            }
            const email = data.user?.email?.toLowerCase()
            if (!email || !o.correosPermitidos.has(email)) return false
            return await perfilValido(c, usuarioId)
        },

        olvidar(usuarioId: string) {
            clientes.delete(usuarioId)
        },
    }
}

/**
 * Error de Supabase Auth que significa «esta sesión ya no vale» (y no «no
 * pude preguntar»): sesión inexistente o un 4xx de la API de Auth.
 */
export function esErrorDefinitivo(e: { name?: string; status?: number }): boolean {
    if (e.name === 'AuthSessionMissingError') return true
    if (e.name === 'AuthRetryableFetchError') return false
    return typeof e.status === 'number' && e.status >= 400 && e.status < 500
}

export type Sesiones = ReturnType<typeof crearSesiones>
