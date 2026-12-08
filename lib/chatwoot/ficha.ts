/**
 * Ficha de cobros de un número de teléfono, para el panel de la
 * conversación en Chatwoot. Función pura: recibe las filas que la sesión
 * del agente pudo leer (la RLS ya decidió qué ve) y las ordena.
 */

interface ConAgente { agente?: { full_name?: string | null } | null }

export interface ClienteFila extends ConAgente {
    id: string
    nombre: string
    apellido: string
    telefono: string
    activo: boolean
}

export interface DeudaFila extends ConAgente {
    id: string
    cliente_id: string
    descripcion?: string | null
    estado: string
    etapa: string
    dias_atraso: number
    fecha_corte: string
    saldo_pendiente: number
    frecuencia_pago: string
    pausado: boolean
}

export interface PagoFila {
    id: string
    cliente_id: string
    deuda_id: string
    monto: number
    periodo: string
    created_at: string
}

export interface EnvioFila {
    id: string
    cliente_id: string
    etapa: string
    estado: string
    sent_at: string
}

export interface FichaCliente {
    id: string
    nombre: string
    telefono: string
    activo: boolean
    agente: string | null
    duplicado: boolean
    cuentas: (Omit<DeudaFila, 'agente'> & { agente: string | null })[]
    pagos: PagoFila[]
    envios: EnvioFila[]
}

const MAX_RECIENTES = 5

const recientes = <T,>(filas: T[], fecha: (f: T) => string) =>
    [...filas].sort((a, b) => fecha(b).localeCompare(fecha(a))).slice(0, MAX_RECIENTES)

export function armarFicha(
    clientes: ClienteFila[],
    deudas: DeudaFila[],
    pagos: PagoFila[],
    envios: EnvioFila[],
): FichaCliente[] {
    const duplicado = clientes.filter(c => c.activo).length > 1
    const ordenados = [...clientes].sort((a, b) => Number(b.activo) - Number(a.activo))

    return ordenados.map(c => ({
        id: c.id,
        nombre: `${c.nombre} ${c.apellido}`.trim(),
        telefono: c.telefono,
        activo: c.activo,
        agente: c.agente?.full_name ?? null,
        duplicado,
        cuentas: deudas
            .filter(d => d.cliente_id === c.id)
            .sort((a, b) => Number(b.estado === 'activo') - Number(a.estado === 'activo'))
            .map(d => ({ ...d, agente: d.agente?.full_name ?? null })),
        pagos: recientes(pagos.filter(p => p.cliente_id === c.id), p => p.created_at),
        envios: recientes(envios.filter(e => e.cliente_id === c.id), e => e.sent_at),
    }))
}
