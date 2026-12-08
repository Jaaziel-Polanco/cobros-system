/**
 * Traduce el rechazo de `trg_clientes_telefono_unico` (migración
 * 20261207_01) al texto que ve quien registra el cliente.
 *
 * El trigger impide que un teléfono quede en dos clientes activos. Va en la
 * base porque la RLS solo deja a cada agente ver sus propios clientes: desde
 * la app el agente no puede saber que el cliente ya existe con otro agente,
 * y al registrarlo de nuevo dejaba la cuenta vieja viva y cobrando aunque el
 * cliente saldara la nueva.
 *
 * El trigger lanza `unique_violation` (23505) con MESSAGE
 * 'TELEFONO_DUPLICADO' y en DETAIL un JSON con el cliente existente.
 */

export interface ClienteConEseTelefono {
    cliente_id: string | null
    nombre: string | null
    telefono: string | null
    agente: string | null
}

interface ErrorPostgrest {
    code?: string
    message?: string
    details?: string | null
}

export function leerTelefonoDuplicado(error: ErrorPostgrest | null | undefined): ClienteConEseTelefono | null {
    if (!error || error.code !== '23505' || error.message !== 'TELEFONO_DUPLICADO') return null

    let detalle: Record<string, unknown> = {}
    try {
        const leido = JSON.parse(error.details ?? '')
        if (leido && typeof leido === 'object') detalle = leido
    } catch {
        // Sin DETAIL legible sigue siendo un duplicado: se avisa sin nombre.
    }
    const texto = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : null)
    return {
        cliente_id: texto(detalle.cliente_id),
        nombre: texto(detalle.nombre),
        telefono: texto(detalle.telefono),
        agente: texto(detalle.agente),
    }
}

export function mensajeTelefonoDuplicado(c: ClienteConEseTelefono): string {
    const quien = c.nombre
        ? `${c.nombre}${c.agente ? `, cliente de ${c.agente}` : ', sin agente asignado'}`
        : 'otro cliente activo'
    const numero = c.telefono ? `El teléfono ${c.telefono}` : 'Ese teléfono'
    return `${numero} ya está registrado: ${quien}. No lo registres de nuevo; `
        + 'pide a un administrador que te reasigne ese cliente y sus cuentas activas pasarán contigo.'
}
