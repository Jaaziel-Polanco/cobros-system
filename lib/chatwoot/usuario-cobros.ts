/**
 * Del correo verificado en Chatwoot al usuario de cobros.
 *
 * Se busca con `usuario_cobros_por_correo` (solo service_role) y no con
 * `auth.admin.generateLink` directamente: generar el enlace no debe ser la
 * forma de averiguar si el usuario existe.
 */

interface ClienteAdmin {
    rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>
    auth: {
        admin: {
            generateLink(p: { type: 'magiclink'; email: string }): Promise<{
                data: { properties?: { hashed_token?: string } | null } | null
                error: { message: string } | null
            }>
        }
    }
}

/** El usuario activo de cobros con ese correo, o null. */
export async function buscarUsuarioCobros(admin: ClienteAdmin, email: string): Promise<{ id: string } | null> {
    const { data, error } = await admin.rpc('usuario_cobros_por_correo', { p_email: email })
    if (error) throw new Error(`usuario_cobros_por_correo: ${error.message}`)
    const fila = (Array.isArray(data) ? data[0] : data) as { id?: string; activo?: boolean } | undefined
    if (!fila?.id || fila.activo !== true) return null
    return { id: fila.id }
}

/** `token_hash` de un enlace mágico para abrir la sesión en el servidor. */
export async function enlaceDeSesion(admin: ClienteAdmin, email: string): Promise<string> {
    const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
    const hash = data?.properties?.hashed_token
    if (error || !hash) throw new Error(`generateLink: ${error?.message ?? 'sin token'}`)
    return hash
}
