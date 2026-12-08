/**
 * Cambios en cobros desde el MCP, con la misma lógica que la app
 * (lib/actions): mismos esquemas Zod, mismo RPC de pagos, mismas reglas.
 * Corren con la sesión del dueño, así que la RLS y los triggers aplican.
 *
 * Diferencias deliberadas con la app:
 * - Crear una cuenta NO dispara el aviso inmediato por WhatsApp: ningún
 *   mensaje sale sin que el dueño lo confirme (para eso están las
 *   herramientas de envío).
 * - Un pago igual al de hace unos minutos se rechaza salvo confirmación: un
 *   cliente MCP que reintenta no debe adelantar dos períodos.
 *
 * Nada se borra: desactivar es `activo = false`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ClienteSchema, DeudaSchema, type DeudaFormData } from '@/lib/validations/schemas'
import { separarDeudaYConfig } from '@/lib/utils/deuda-form'
import { calcularDiasAtraso, getEtapaCobranza } from '@/lib/utils/cobranza-engine'
import { hoyRD } from '@/lib/utils/fecha-rd'
import { leerTelefonoDuplicado, mensajeTelefonoDuplicado } from '@/lib/utils/telefono-duplicado'

export type Resultado<T extends object = object> = ({ ok: true } & T) | { ok: false; motivo: string }

const NOTA_MCP = 'vía Claude'
const VENTANA_REPETIDO_MS = 10 * 60_000

/** Por su forma: los esquemas de lib/ usan la copia de zod de la raíz. */
const motivoZod = (e: { issues: { path: PropertyKey[]; message: string }[] }) => {
    const i = e.issues[0]
    return i ? `${i.path.map(String).join('.') || 'datos'}: ${i.message}` : 'Datos inválidos'
}
const vacio = (v: unknown) => (v === undefined || v === null ? '' : String(v))

function falla(error: { message: string } | null): never {
    throw new Error(error?.message ?? 'Error de base de datos')
}

// ─── PAGOS ────────────────────────────────────────────────────

async function hayPagoRepetido(sb: SupabaseClient, usuarioId: string, deudaId: string, monto: number): Promise<boolean> {
    const desde = new Date(Date.now() - VENTANA_REPETIDO_MS).toISOString()
    const { data, error } = await sb.from('pagos').select('id')
        .eq('deuda_id', deudaId).eq('registrado_por', usuarioId).eq('monto', monto).gte('created_at', desde).limit(1)
    if (error) falla(error)
    return (data ?? []).length > 0
}

type RespuestaPago = { ok?: boolean; error?: string; pago_id?: string; cliente_id?: string }

async function llamarPago(sb: SupabaseClient, args: Record<string, unknown>): Promise<Resultado<{ pago_id?: string; cliente_id?: string }>> {
    const { data, error } = await sb.rpc('registrar_pago_atomico', args)
    if (error) return { ok: false, motivo: error.message }
    const r = data as RespuestaPago | null
    if (!r?.ok) return { ok: false, motivo: r?.error ?? 'No se pudo registrar el pago' }
    return { ok: true, pago_id: r.pago_id, cliente_id: r.cliente_id }
}

const nota = (extra?: string) => (extra?.trim() ? `${NOTA_MCP} · ${extra.trim()}` : NOTA_MCP)

export async function registrarPago(
    sb: SupabaseClient, usuarioId: string,
    a: { deuda_id: string; monto: number; nota?: string; confirmar_repetido?: boolean },
) {
    if (!(a.monto > 0)) return { ok: false as const, motivo: 'El monto debe ser mayor que 0.' }
    if (!a.confirmar_repetido && await hayPagoRepetido(sb, usuarioId, a.deuda_id, a.monto)) {
        return { ok: false as const, motivo: 'Ya registraste un pago igual en esta cuenta hace menos de 10 minutos. Si de verdad es otro pago, repite con confirmar_repetido = true.' }
    }
    return llamarPago(sb, {
        p_deuda_id: a.deuda_id, p_monto_pago: a.monto, p_periodo: hoyRD(),
        p_nota: nota(a.nota), p_registrado_por: usuarioId,
    })
}

export async function marcarPeriodoPagado(
    sb: SupabaseClient, usuarioId: string,
    a: { deuda_id: string; periodo: string; nota?: string; confirmar_repetido?: boolean },
) {
    const { data: deuda, error } = await sb.from('deudas').select('cuota_mensual').eq('id', a.deuda_id).single()
    if (error || !deuda) return { ok: false as const, motivo: 'Cuenta no encontrada.' }
    const monto = Number((deuda as { cuota_mensual: number | null }).cuota_mensual ?? 0)
    if (!a.confirmar_repetido && monto > 0 && await hayPagoRepetido(sb, usuarioId, a.deuda_id, monto)) {
        return { ok: false as const, motivo: 'Ya registraste un pago igual en esta cuenta hace menos de 10 minutos. Si de verdad es otro período, repite con confirmar_repetido = true.' }
    }
    return llamarPago(sb, {
        p_deuda_id: a.deuda_id, p_monto_pago: monto, p_periodo: a.periodo,
        p_nota: nota(a.nota), p_registrado_por: usuarioId, p_avanzar_sin_monto: true,
    })
}

// ─── ESTADO DE CUENTAS ────────────────────────────────────────

export type AccionCuenta = 'saldar' | 'cancelar' | 'reactivar' | 'pausar' | 'reanudar'

export async function cambiarEstadoCuenta(sb: SupabaseClient, a: { deuda_id: string; accion: AccionCuenta }): Promise<Resultado> {
    const cambios: Record<AccionCuenta, Record<string, unknown>> = {
        saldar: { estado: 'saldado', etapa: 'saldado' },
        cancelar: { estado: 'cancelado' },
        reactivar: { estado: 'activo' },
        pausar: { pausado: true },
        reanudar: { pausado: false },
    }
    const { data, error } = await sb.from('deudas').update(cambios[a.accion]).eq('id', a.deuda_id).select('id').maybeSingle()
    if (error) return { ok: false, motivo: error.message }
    if (!data) return { ok: false, motivo: 'Cuenta no encontrada o sin permiso.' }
    return { ok: true }
}

// ─── CLIENTES ─────────────────────────────────────────────────

export interface DatosCliente {
    nombre: string
    apellido: string
    telefono: string
    dni_ruc?: string
    email?: string
    direccion?: string
    notas?: string
    agente_id?: string
}

function payloadCliente(datos: unknown): Resultado<{ payload: Record<string, unknown> }> {
    const v = ClienteSchema.safeParse(datos)
    if (!v.success) return { ok: false, motivo: motivoZod(v.error) }
    const d = v.data
    return {
        ok: true,
        payload: {
            ...d,
            agente_id: d.agente_id || null, dni_ruc: d.dni_ruc || null, email: d.email || null,
            direccion: d.direccion || null, notas: d.notas || null,
        },
    }
}

async function guardarCliente(consulta: PromiseLike<{ data: unknown; error: unknown }>): Promise<Resultado<{ cliente_id: string }>> {
    const { data, error } = await consulta
    const duplicado = leerTelefonoDuplicado(error as Parameters<typeof leerTelefonoDuplicado>[0])
    if (duplicado) return { ok: false, motivo: mensajeTelefonoDuplicado(duplicado) }
    if (error) return { ok: false, motivo: (error as { message: string }).message }
    if (!data) return { ok: false, motivo: 'Cliente no encontrado o sin permiso.' }
    return { ok: true, cliente_id: (data as { id: string }).id }
}

export async function crearCliente(sb: SupabaseClient, datos: DatosCliente): Promise<Resultado<{ cliente_id: string }>> {
    const p = payloadCliente(datos)
    if (!p.ok) return p
    return guardarCliente(sb.from('clientes').insert(p.payload).select('id').single())
}

export async function editarCliente(
    sb: SupabaseClient, a: { cliente_id: string; cambios: Partial<DatosCliente> },
): Promise<Resultado<{ cliente_id: string }>> {
    const { data: actual, error } = await sb.from('clientes')
        .select('nombre, apellido, telefono, dni_ruc, email, direccion, notas, agente_id').eq('id', a.cliente_id).single()
    if (error || !actual) return { ok: false, motivo: 'Cliente no encontrado.' }
    const base = Object.fromEntries(Object.entries(actual as Record<string, unknown>).map(([k, v]) => [k, vacio(v)]))
    const p = payloadCliente({ ...base, ...a.cambios })
    if (!p.ok) return p
    return guardarCliente(sb.from('clientes').update(p.payload).eq('id', a.cliente_id).select('id').maybeSingle())
}

export async function desactivarCliente(sb: SupabaseClient, a: { cliente_id: string }): Promise<Resultado> {
    const { data: activas, error } = await sb.from('deudas').select('id, saldo_pendiente')
        .eq('cliente_id', a.cliente_id).eq('estado', 'activo')
    if (error) return { ok: false, motivo: error.message }
    if ((activas ?? []).length > 0) {
        return { ok: false, motivo: `El cliente tiene ${(activas ?? []).length} cuenta(s) activa(s). Sáldalas o cancélalas antes de desactivarlo.` }
    }
    const { data, error: e2 } = await sb.from('clientes').update({ activo: false }).eq('id', a.cliente_id).select('id').maybeSingle()
    if (e2) return { ok: false, motivo: e2.message }
    if (!data) return { ok: false, motivo: 'Cliente no encontrado o sin permiso.' }
    return { ok: true }
}

export async function reasignarCliente(sb: SupabaseClient, a: { cliente_id: string; agente_id: string }): Promise<Resultado> {
    const { data, error } = await sb.from('clientes').update({ agente_id: a.agente_id }).eq('id', a.cliente_id).select('id').maybeSingle()
    if (error) return { ok: false, motivo: error.message }
    if (!data) return { ok: false, motivo: 'Cliente no encontrado o sin permiso.' }
    return { ok: true }
}

// ─── CUENTAS ──────────────────────────────────────────────────

/** Campos de una cuenta que el MCP acepta (los montos en 0 o ausentes = cuenta sin montos). */
export interface DatosCuenta {
    cliente_id: string
    fecha_corte: string
    frecuencia_pago: 'mensual' | 'quincenal' | 'semanal'
    descripcion?: string
    monto_original?: number
    saldo_pendiente?: number
    cuota_mensual?: number
    tasa_interes?: number
    dia_corte_2?: number
    es_deuda_existente?: boolean
    fecha_deuda_origen?: string
    agente_id?: string
    dias_antes_vencimiento?: number
    frecuencia_mora_h?: number
    frecuencia_recuperacion_h?: number
}

/** Mismos valores por defecto que el formulario de la app (components/cuentas/deuda-form.tsx). */
function formulario(d: DatosCuenta): DeudaFormData | { error: string } {
    const montos = (d.monto_original ?? 0) > 0
    const v = DeudaSchema.safeParse({
        cliente_id: d.cliente_id,
        descripcion: d.descripcion ?? '',
        montos_activos: montos,
        monto_original: d.monto_original ?? 0,
        saldo_pendiente: d.saldo_pendiente ?? (montos ? d.monto_original : 0),
        cuota_mensual: d.cuota_mensual,
        tasa_interes: d.tasa_interes ?? 0,
        frecuencia_pago: d.frecuencia_pago,
        dia_corte_2: d.dia_corte_2 ?? (d.frecuencia_pago === 'quincenal' ? undefined : 30),
        fecha_corte: d.fecha_corte,
        es_deuda_existente: d.es_deuda_existente ?? false,
        fecha_deuda_origen: d.fecha_deuda_origen ?? '',
        agente_id: d.agente_id ?? '',
        dias_antes_vencimiento: d.dias_antes_vencimiento ?? 3,
        frecuencia_mora_h: d.frecuencia_mora_h ?? 48,
        frecuencia_recuperacion_h: d.frecuencia_recuperacion_h ?? 72,
    })
    return v.success ? v.data : { error: motivoZod(v.error) }
}

export async function crearCuenta(sb: SupabaseClient, d: DatosCuenta): Promise<Resultado<{ deuda_id: string }>> {
    const f = formulario(d)
    if ('error' in f) return { ok: false, motivo: f.error }
    const { configuracion, deuda } = separarDeudaYConfig(f)
    const dias = calcularDiasAtraso(deuda.fecha_corte)

    const { data, error } = await sb.from('deudas')
        .insert({ ...deuda, dias_atraso: dias, etapa: getEtapaCobranza(dias) }).select('id').single()
    if (error || !data) return { ok: false, motivo: error?.message ?? 'No se pudo crear la cuenta' }
    const deudaId = (data as { id: string }).id

    const { error: e2 } = await sb.from('configuracion_recordatorio').insert({ deuda_id: deudaId, ...configuracion })
    if (e2) return { ok: false, motivo: `Cuenta creada (${deudaId}) pero sin configuración de recordatorios: ${e2.message}` }
    return { ok: true, deuda_id: deudaId }
}

export async function editarCuenta(
    sb: SupabaseClient, a: { deuda_id: string; cambios: Partial<Omit<DatosCuenta, 'cliente_id'>> },
): Promise<Resultado<{ deuda_id: string }>> {
    const { data: actual, error } = await sb.from('deudas')
        .select('cliente_id, descripcion, monto_original, saldo_pendiente, cuota_mensual, tasa_interes, frecuencia_pago, dia_corte_2, fecha_corte, es_deuda_existente, fecha_deuda_origen, agente_id, configuracion:configuracion_recordatorio(dias_antes_vencimiento, frecuencia_mora_h, frecuencia_recuperacion_h)')
        .eq('id', a.deuda_id).single()
    if (error || !actual) return { ok: false, motivo: 'Cuenta no encontrada.' }
    const x = actual as Record<string, unknown> & { configuracion?: Record<string, number> | Record<string, number>[] | null }
    const conf = Array.isArray(x.configuracion) ? x.configuracion[0] : x.configuracion
    const sinNulos = <T,>(v: T | null | undefined) => (v === null ? undefined : v)

    const f = formulario({
        cliente_id: String(x.cliente_id),
        descripcion: sinNulos(x.descripcion as string | null),
        monto_original: Number(x.monto_original ?? 0),
        saldo_pendiente: Number(x.saldo_pendiente ?? 0),
        cuota_mensual: sinNulos(x.cuota_mensual as number | null),
        tasa_interes: Number(x.tasa_interes ?? 0),
        frecuencia_pago: x.frecuencia_pago as DatosCuenta['frecuencia_pago'],
        dia_corte_2: sinNulos(x.dia_corte_2 as number | null),
        fecha_corte: String(x.fecha_corte),
        es_deuda_existente: Boolean(x.es_deuda_existente),
        fecha_deuda_origen: sinNulos(x.fecha_deuda_origen as string | null),
        agente_id: sinNulos(x.agente_id as string | null),
        dias_antes_vencimiento: conf?.dias_antes_vencimiento,
        frecuencia_mora_h: conf?.frecuencia_mora_h,
        frecuencia_recuperacion_h: conf?.frecuencia_recuperacion_h,
        ...a.cambios,
    })
    if ('error' in f) return { ok: false, motivo: f.error }
    const { configuracion, deuda } = separarDeudaYConfig(f)
    const dias = calcularDiasAtraso(deuda.fecha_corte)

    const { data, error: e2 } = await sb.from('deudas')
        .update({ ...deuda, dias_atraso: dias, etapa: getEtapaCobranza(dias) }).eq('id', a.deuda_id).select('id').maybeSingle()
    if (e2) return { ok: false, motivo: e2.message }
    if (!data) return { ok: false, motivo: 'Cuenta no encontrada o sin permiso.' }
    const { error: e3 } = await sb.from('configuracion_recordatorio').upsert({ deuda_id: a.deuda_id, ...configuracion }, { onConflict: 'deuda_id' })
    if (e3) return { ok: false, motivo: `Cuenta actualizada, pero no su configuración de recordatorios: ${e3.message}` }
    return { ok: true, deuda_id: a.deuda_id }
}
