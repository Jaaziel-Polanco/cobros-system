import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { normalizarTelefono } from '@/lib/utils/cobranza-engine'
import { armarFicha, type ClienteFila, type DeudaFila, type EnvioFila, type PagoFila } from '@/lib/chatwoot/ficha'

/** Tope de filas recientes que se piden; la ficha muestra 5 por cliente. */
const RECIENTES = 50

/**
 * Ficha de cobros del número de la conversación abierta en Chatwoot.
 * Todo se lee con la sesión del agente: la RLS decide qué ve.
 */
export async function GET(req: Request) {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'sin_sesion' }, { status: 401 })

    const telefono = new URL(req.url).searchParams.get('telefono') ?? ''
    if (!normalizarTelefono(telefono)) return NextResponse.json({ clientes: [], motivo: 'sin_telefono' })

    const { data: filas, error } = await supabase.rpc('buscar_clientes_por_telefono', { p_telefono: telefono })
    if (error) {
        console.error('[CHATWOOT_FICHA] buscar:', error.message)
        return NextResponse.json({ error: 'error' }, { status: 500 })
    }
    const clientes = (filas ?? []) as (Omit<ClienteFila, 'agente'> & { agente_id?: string | null })[]
    if (clientes.length === 0) return NextResponse.json({ clientes: [] })

    const ids = clientes.map(c => c.id)
    const agentes = [...new Set(clientes.map(c => c.agente_id).filter((x): x is string => !!x))]

    const [perfiles, deudas, pagos, envios] = await Promise.all([
        supabase.from('profiles').select('id, full_name').in('id', agentes),
        supabase.from('deudas')
            .select('id, cliente_id, descripcion, estado, etapa, dias_atraso, fecha_corte, saldo_pendiente, frecuencia_pago, pausado, agente:profiles(id, full_name)')
            .in('cliente_id', ids),
        supabase.from('pagos').select('id, cliente_id, deuda_id, monto, periodo, created_at')
            .in('cliente_id', ids).order('created_at', { ascending: false }).limit(RECIENTES),
        supabase.from('envios_log').select('id, cliente_id, etapa, estado, sent_at')
            .in('cliente_id', ids).eq('tipo_destino', 'cliente').order('sent_at', { ascending: false }).limit(RECIENTES),
    ])

    const nombres = new Map(((perfiles.data ?? []) as { id: string; full_name: string }[]).map(p => [p.id, p.full_name]))
    const conAgente: ClienteFila[] = clientes.map(c => ({
        ...c,
        agente: c.agente_id ? { full_name: nombres.get(c.agente_id) ?? null } : null,
    }))

    return NextResponse.json({
        clientes: armarFicha(
            conAgente,
            (deudas.data ?? []) as unknown as DeudaFila[],
            (pagos.data ?? []) as PagoFila[],
            (envios.data ?? []) as EnvioFila[],
        ),
    })
}
