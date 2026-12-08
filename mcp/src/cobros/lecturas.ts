/**
 * Consultas de cobros para el MCP. Todo con la sesión del dueño (RLS de
 * admin: ve todo). Las listas y totales que pueden pasar de 1000 filas se
 * leen completas con `leerTodasLasFilas`: PostgREST corta en 1000 sin error.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { leerTodasLasFilas, encadenable, comoLote, comoConteo, type ConsultaEncadenable } from '@/lib/supabase/paginacion'

const LIMITE_MAX = 200
const limitar = (n: number | undefined, def: number) => Math.min(Math.max(1, Math.floor(n ?? def)), LIMITE_MAX)

const sinTildes = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
/** Solo letras, dígitos, espacios, guiones y puntos: nada que altere un filtro de PostgREST. */
const limpiar = (s: string) => s.replace(/[^\p{L}\p{N}\s.-]/gu, ' ').replace(/\s+/g, ' ').trim()

function aplicar(q: ConsultaEncadenable, filtros: [keyof ConsultaEncadenable, ...unknown[]][]): ConsultaEncadenable {
    return filtros.reduce((c, [m, ...a]) => (c[m] as (...x: unknown[]) => ConsultaEncadenable)(...a), q)
}

/** Todas las filas de `tabla` con esos filtros, sin el corte de 1000. */
function leerTodo<T>(
    sb: SupabaseClient, tabla: string, cols: string, filtros: [keyof ConsultaEncadenable, ...unknown[]][], etiqueta: string,
    /** Columnas del conteo: deben traer las relaciones `!inner` por las que se filtra. */
    colsConteo = 'id',
) {
    return leerTodasLasFilas<T>({
        etiqueta,
        lote: (cursor, limite) => {
            const q = aplicar(encadenable(sb.from(tabla).select(cols)), filtros)
            return comoLote<T>((cursor ? q.gt('id', cursor) : q).order('id').limit(limite))
        },
        contar: () => comoConteo(aplicar(encadenable(sb.from(tabla).select(colsConteo, { count: 'exact', head: true })), filtros)),
    })
}

// ─── CLIENTES ─────────────────────────────────────────────────

export interface ClienteEncontrado { id: string; nombre: string; apellido: string; telefono?: string; dni_ruc?: string | null; activo: boolean }

export async function buscarClientes(
    sb: SupabaseClient, a: { texto: string; incluir_inactivos?: boolean; limite?: number },
): Promise<ClienteEncontrado[]> {
    const limite = limitar(a.limite, 20)
    const digitos = a.texto.replace(/\D/g, '')
    const filtrarActivos = (l: ClienteEncontrado[]) => (a.incluir_inactivos ? l : l.filter(c => c.activo))

    if (digitos.length >= 7 && digitos.length >= a.texto.replace(/\s/g, '').length - 6) {
        const { data, error } = await sb.rpc('buscar_clientes_por_telefono', { p_telefono: a.texto })
        if (error) throw new Error(error.message)
        return filtrarActivos((data ?? []) as ClienteEncontrado[]).slice(0, limite)
    }

    const palabras = sinTildes(limpiar(a.texto)).split(' ').filter(Boolean)
    if (palabras.length === 0) return []
    const w = palabras.sort((x, y) => y.length - x.length)[0]
    let q = sb.from('clientes').select('id, nombre, apellido, telefono, dni_ruc, activo, agente_id')
        .or(`nombre.ilike.%${w}%,apellido.ilike.%${w}%,dni_ruc.ilike.%${w}%`)
    if (!a.incluir_inactivos) q = q.eq('activo', true)
    const { data, error } = await q.limit(LIMITE_MAX)
    if (error) throw new Error(error.message)

    return ((data ?? []) as ClienteEncontrado[])
        .filter(c => {
            const t = sinTildes(`${c.nombre} ${c.apellido} ${c.dni_ruc ?? ''}`)
            return palabras.every(p => t.includes(p))
        })
        .slice(0, limite)
}

export async function fichaCliente(sb: SupabaseClient, a: { cliente_id: string }) {
    const id = a.cliente_id
    const [cliente, cuentas, pagos, referencias, envios, boletos] = await Promise.all([
        sb.from('clientes').select('*, agente:profiles(id, full_name)').eq('id', id).maybeSingle(),
        sb.from('deudas').select('id, descripcion, estado, etapa, dias_atraso, fecha_corte, monto_original, saldo_pendiente, cuota_mensual, frecuencia_pago, pausado, created_at, agente:profiles(full_name)').eq('cliente_id', id),
        sb.from('pagos').select('id, deuda_id, monto, periodo, nota, created_at').eq('cliente_id', id).order('created_at', { ascending: false }).limit(20),
        sb.from('referencias_cliente').select('id, nombre, telefono, relacion, estado_contacto').eq('cliente_id', id),
        sb.from('envios_log').select('id, deuda_id, etapa, estado, enviado_por, tipo_destino, sent_at').eq('cliente_id', id).order('sent_at', { ascending: false }).limit(20),
        sb.from('tickets').select('numero_formateado, estado, emitido_at, sorteo:sorteos(nombre)').eq('cliente_id', id).order('emitido_at', { ascending: false }).limit(10),
    ])
    if (cliente.error) throw new Error(cliente.error.message)
    if (!cliente.data) return null
    return {
        cliente: cliente.data,
        cuentas: cuentas.data ?? [],
        pagos_recientes: pagos.data ?? [],
        referencias: referencias.data ?? [],
        recordatorios_recientes: envios.data ?? [],
        boletos_recientes: boletos.data ?? [],
    }
}

// ─── CUENTAS ──────────────────────────────────────────────────

export interface FiltrosCuentas {
    estado?: 'activo' | 'saldado' | 'cancelado' | 'refinanciado'
    etapa?: string
    agente_id?: string
    cliente_id?: string
    atraso_min?: number
    atraso_max?: number
    pausadas?: boolean
    limite?: number
}

type FilaCuenta = { id: string; dias_atraso: number; saldo_pendiente: number; etapa: string } & Record<string, unknown>

export async function listarCuentas(sb: SupabaseClient, f: FiltrosCuentas) {
    const filtros: [keyof ConsultaEncadenable, ...unknown[]][] = [['eq', 'estado', f.estado ?? 'activo']]
    if (f.etapa) filtros.push(['eq', 'etapa', f.etapa])
    if (f.agente_id) filtros.push(['eq', 'agente_id', f.agente_id])
    if (f.cliente_id) filtros.push(['eq', 'cliente_id', f.cliente_id])
    if (f.atraso_min !== undefined) filtros.push(['gte', 'dias_atraso', f.atraso_min])
    if (f.atraso_max !== undefined) filtros.push(['lte', 'dias_atraso', f.atraso_max])
    if (f.pausadas !== undefined) filtros.push(['eq', 'pausado', f.pausadas])

    const filas = await leerTodo<FilaCuenta>(sb, 'deudas',
        'id, cliente_id, descripcion, estado, etapa, dias_atraso, fecha_corte, saldo_pendiente, cuota_mensual, frecuencia_pago, pausado, agente_id, cliente:clientes(nombre, apellido, telefono), agente:profiles(full_name)',
        filtros, 'las cuentas')

    const porEtapa: Record<string, number> = {}
    for (const d of filas) porEtapa[d.etapa] = (porEtapa[d.etapa] ?? 0) + 1
    return {
        total: filas.length,
        saldo_total: filas.reduce((s, d) => s + Number(d.saldo_pendiente ?? 0), 0),
        por_etapa: porEtapa,
        cuentas: [...filas].sort((a, b) => b.dias_atraso - a.dias_atraso).slice(0, limitar(f.limite, 50)),
    }
}

export async function resumenCartera(sb: SupabaseClient) {
    type F = { id: string; etapa: string; agente_id: string | null; saldo_pendiente: number; dias_atraso: number; pausado: boolean }
    const [filas, perfiles] = await Promise.all([
        leerTodo<F>(sb, 'deudas', 'id, etapa, agente_id, saldo_pendiente, dias_atraso, pausado', [['eq', 'estado', 'activo']], 'las cuentas activas'),
        sb.from('profiles').select('id, full_name'),
    ])
    const nombres = new Map(((perfiles.data ?? []) as { id: string; full_name: string }[]).map(p => [p.id, p.full_name]))

    const porEtapa: Record<string, { cuentas: number; saldo: number }> = {}
    const porAgente = new Map<string, { agente: string; cuentas: number; saldo: number; en_mora: number }>()
    for (const d of filas) {
        const saldo = Number(d.saldo_pendiente ?? 0)
        const e = (porEtapa[d.etapa] ??= { cuentas: 0, saldo: 0 })
        e.cuentas++; e.saldo += saldo
        const clave = d.agente_id ?? 'sin-agente'
        const ag = porAgente.get(clave) ?? { agente: d.agente_id ? nombres.get(d.agente_id) ?? d.agente_id : 'Sin agente', cuentas: 0, saldo: 0, en_mora: 0 }
        ag.cuentas++; ag.saldo += saldo
        if (d.dias_atraso > 0) ag.en_mora++
        porAgente.set(clave, ag)
    }
    return {
        cuentas_activas: filas.length,
        saldo_total: filas.reduce((s, d) => s + Number(d.saldo_pendiente ?? 0), 0),
        en_mora: filas.filter(d => d.dias_atraso > 0).length,
        pausadas: filas.filter(d => d.pausado).length,
        por_etapa: porEtapa,
        por_agente: [...porAgente.values()].sort((a, b) => b.saldo - a.saldo),
    }
}

// ─── PAGOS Y RECORDATORIOS ────────────────────────────────────

/** Límites de un día (AAAA-MM-DD) en hora de República Dominicana (UTC-4, sin horario de verano). */
const inicioRD = (d: string) => `${d}T00:00:00-04:00`
const finRD = (d: string) => `${d}T23:59:59.999-04:00`

export async function listarPagos(sb: SupabaseClient, a: { desde: string; hasta: string; agente_id?: string; limite?: number }) {
    const filtros: [keyof ConsultaEncadenable, ...unknown[]][] = [['gte', 'created_at', inicioRD(a.desde)], ['lte', 'created_at', finRD(a.hasta)]]
    if (a.agente_id) filtros.push(['eq', 'deuda.agente_id', a.agente_id])
    type P = { id: string; monto: number; created_at: string } & Record<string, unknown>
    const filas = await leerTodo<P>(sb, 'pagos',
        `id, monto, periodo, nota, created_at, registrado_por, cliente:clientes(nombre, apellido), deuda:deudas${a.agente_id ? '!inner' : ''}(descripcion, agente_id)`,
        filtros, 'los pagos', a.agente_id ? 'id, deuda:deudas!inner(agente_id)' : 'id')
    return {
        total_pagos: filas.length,
        monto_total: filas.reduce((s, p) => s + Number(p.monto ?? 0), 0),
        pagos: [...filas].sort((x, y) => y.created_at.localeCompare(x.created_at)).slice(0, limitar(a.limite, 50)),
    }
}

export async function historialRecordatorios(
    sb: SupabaseClient, a: { cliente_id?: string; desde?: string; hasta?: string; estado?: string; limite?: number },
) {
    let q = sb.from('envios_log')
        .select('id, cliente_id, deuda_id, etapa, estado, enviado_por, tipo_destino, sent_at, respuesta_http, cliente:clientes(nombre, apellido, telefono)', { count: 'exact' })
    if (a.cliente_id) q = q.eq('cliente_id', a.cliente_id)
    if (a.estado) q = q.eq('estado', a.estado)
    if (a.desde) q = q.gte('sent_at', inicioRD(a.desde))
    if (a.hasta) q = q.lte('sent_at', finRD(a.hasta))
    const { data, error, count } = await q.order('sent_at', { ascending: false }).limit(limitar(a.limite, 50))
    if (error) throw new Error(error.message)
    return { total: count ?? null, recordatorios: data ?? [] }
}

// ─── SORTEOS, AGENTES, PLANTILLAS ─────────────────────────────

export async function listarSorteos(sb: SupabaseClient) {
    const { data, error } = await sb.from('sorteos')
        .select('id, nombre, descripcion, premio, estado, fecha_inicio, fecha_fin, prefijo, ultimo_numero').order('created_at', { ascending: false })
    if (error) throw new Error(error.message)
    return data ?? []
}

export async function listarBoletos(sb: SupabaseClient, a: { sorteo_id?: string; cliente_id?: string; estado?: string; limite?: number }) {
    let q = sb.from('tickets')
        .select('id, numero_formateado, estado, origen, emitido_at, cliente:clientes(nombre, apellido, telefono), sorteo:sorteos(nombre)', { count: 'exact' })
    if (a.sorteo_id) q = q.eq('sorteo_id', a.sorteo_id)
    if (a.cliente_id) q = q.eq('cliente_id', a.cliente_id)
    if (a.estado) q = q.eq('estado', a.estado)
    const { data, error, count } = await q.order('emitido_at', { ascending: false }).limit(limitar(a.limite, 50))
    if (error) throw new Error(error.message)
    return { total: count ?? null, boletos: data ?? [] }
}

export async function listarAgentes(sb: SupabaseClient) {
    const { data, error } = await sb.from('profiles').select('id, full_name, rol, activo').order('full_name')
    if (error) throw new Error(error.message)
    return data ?? []
}

export async function listarPlantillas(sb: SupabaseClient) {
    const { data, error } = await sb.from('plantillas_mensaje').select('id, nombre, etapa, contenido, activo').order('etapa')
    if (error) throw new Error(error.message)
    return data ?? []
}
