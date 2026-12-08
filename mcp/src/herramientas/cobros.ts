import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import * as L from '../cobros/lecturas.js'
import * as E from '../cobros/escrituras.js'
import { ESCRITURA, ESCRITURA_SENSIBLE, LECTURA, escribir, leer, type ContextoCobros } from './comun.js'

const uuid = z.string().uuid()
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD')
const limite = z.number().int().min(1).max(200).optional()
const etapa = z.enum(['preventivo', 'mora_temprana', 'mora_alta', 'recuperacion', 'saldado'])

const camposCliente = {
    nombre: z.string().describe('Nombre(s)'),
    apellido: z.string(),
    telefono: z.string().describe('Teléfono, con o sin formato'),
    dni_ruc: z.string().optional().describe('Cédula o RNC'),
    email: z.string().optional(),
    direccion: z.string().optional(),
    notas: z.string().optional(),
    agente_id: uuid.optional().describe('Agente responsable (ver listar_agentes)'),
}

const camposCuenta = {
    fecha_corte: fecha.describe('Próxima fecha de pago'),
    frecuencia_pago: z.enum(['mensual', 'quincenal', 'semanal']),
    descripcion: z.string().optional(),
    monto_original: z.number().min(0).optional().describe('0 u omitido = cuenta sin montos'),
    saldo_pendiente: z.number().min(0).optional(),
    cuota_mensual: z.number().min(0).optional(),
    tasa_interes: z.number().min(0).max(100).optional(),
    dia_corte_2: z.number().int().min(1).max(31).optional().describe('Segundo día de corte (solo quincenal)'),
    es_deuda_existente: z.boolean().optional(),
    fecha_deuda_origen: fecha.optional(),
    agente_id: uuid.optional(),
    dias_antes_vencimiento: z.number().int().min(1).max(30).optional(),
    frecuencia_mora_h: z.number().int().min(1).max(168).optional(),
    frecuencia_recuperacion_h: z.number().int().min(1).max(168).optional(),
}

export function registrarHerramientasCobros(server: McpServer, ctx: ContextoCobros) {
    const { sb, usuarioId } = ctx

    // ─── LECTURAS ─────────────────────────────────────────────
    server.registerTool('buscar_clientes', {
        title: 'Buscar clientes',
        description: 'Busca clientes de cobros por nombre, apellido, cédula o teléfono (el teléfono se compara normalizado). Por defecto solo activos.',
        inputSchema: { texto: z.string().min(2), incluir_inactivos: z.boolean().optional(), limite },
        annotations: LECTURA,
    }, a => leer(() => L.buscarClientes(sb, a)))

    server.registerTool('ficha_cliente', {
        title: 'Ficha de cliente',
        description: 'Todo de un cliente: datos, agente, cuentas, últimos pagos, referencias, últimos recordatorios y boletos.',
        inputSchema: { cliente_id: uuid }, annotations: LECTURA,
    }, a => leer(() => L.fichaCliente(sb, a)))

    server.registerTool('listar_cuentas', {
        title: 'Listar cuentas',
        description: 'Cuentas por cobrar con filtros (estado, etapa, agente, cliente, días de atraso, pausadas) y totales de TODAS las que cumplen el filtro. La lista trae las más atrasadas primero, hasta `limite`.',
        inputSchema: {
            estado: z.enum(['activo', 'saldado', 'cancelado', 'refinanciado']).optional().describe('Por defecto activo'),
            etapa: etapa.optional(), agente_id: uuid.optional(), cliente_id: uuid.optional(),
            atraso_min: z.number().int().optional(), atraso_max: z.number().int().optional(),
            pausadas: z.boolean().optional(), limite,
        },
        annotations: LECTURA,
    }, a => leer(() => L.listarCuentas(sb, a)))

    server.registerTool('resumen_cartera', {
        title: 'Resumen de cartera',
        description: 'Cuentas activas, saldo total, en mora y pausadas, por etapa y por agente.',
        annotations: LECTURA,
    }, () => leer(() => L.resumenCartera(sb)))

    server.registerTool('listar_pagos', {
        title: 'Pagos por fechas',
        description: 'Pagos registrados entre dos fechas (hora de RD), opcionalmente de las cuentas de un agente, con el total.',
        inputSchema: { desde: fecha, hasta: fecha, agente_id: uuid.optional(), limite },
        annotations: LECTURA,
    }, a => leer(() => L.listarPagos(sb, a)))

    server.registerTool('historial_recordatorios', {
        title: 'Historial de recordatorios',
        description: 'Mensajes de cobranza enviados (registro de envíos), por cliente, estado o fechas.',
        inputSchema: { cliente_id: uuid.optional(), desde: fecha.optional(), hasta: fecha.optional(), estado: z.enum(['enviado', 'error', 'pendiente']).optional(), limite },
        annotations: LECTURA,
    }, a => leer(() => L.historialRecordatorios(sb, a)))

    server.registerTool('listar_sorteos', {
        title: 'Sorteos', description: 'Sorteos con su estado, premio y fechas.', annotations: LECTURA,
    }, () => leer(() => L.listarSorteos(sb)))

    server.registerTool('listar_boletos', {
        title: 'Boletos',
        description: 'Boletos de sorteo, por sorteo, cliente o estado.',
        inputSchema: { sorteo_id: uuid.optional(), cliente_id: uuid.optional(), estado: z.string().optional(), limite },
        annotations: LECTURA,
    }, a => leer(() => L.listarBoletos(sb, a)))

    server.registerTool('listar_agentes', {
        title: 'Agentes', description: 'Usuarios de cobros (agentes y administradores) con su id.', annotations: LECTURA,
    }, () => leer(() => L.listarAgentes(sb)))

    server.registerTool('listar_plantillas', {
        title: 'Plantillas de cobranza', description: 'Plantillas de mensajes de cobranza por etapa.', annotations: LECTURA,
    }, () => leer(() => L.listarPlantillas(sb)))

    // ─── ESCRITURAS ───────────────────────────────────────────
    server.registerTool('registrar_pago', {
        title: 'Registrar pago',
        description: 'Registra un pago por monto en una cuenta (avanza períodos según el monto, como en la app). Queda a tu nombre con la nota «vía Claude». No emite boleto: eso se hace desde la app.',
        inputSchema: {
            deuda_id: uuid, monto: z.number().positive(), nota: z.string().max(200).optional(),
            confirmar_repetido: z.boolean().optional().describe('Solo si de verdad es un segundo pago igual en pocos minutos'),
        },
        annotations: ESCRITURA_SENSIBLE,
    }, a => escribir(ctx, 'registrar_pago', a, () => E.registrarPago(sb, usuarioId, a)))

    server.registerTool('marcar_periodo_pagado', {
        title: 'Marcar período pagado',
        description: 'Marca pagado un período de la cuenta con su cuota (como el botón «Pagó» de la app).',
        inputSchema: { deuda_id: uuid, periodo: fecha.describe('Fecha de corte del período que se paga'), nota: z.string().max(200).optional(), confirmar_repetido: z.boolean().optional() },
        annotations: ESCRITURA_SENSIBLE,
    }, a => escribir(ctx, 'marcar_periodo_pagado', a, () => E.marcarPeriodoPagado(sb, usuarioId, a)))

    server.registerTool('cambiar_estado_cuenta', {
        title: 'Cambiar estado de cuenta',
        description: 'Saldar, cancelar o reactivar una cuenta, o pausar/reanudar sus recordatorios.',
        inputSchema: { deuda_id: uuid, accion: z.enum(['saldar', 'cancelar', 'reactivar', 'pausar', 'reanudar']) },
        annotations: ESCRITURA_SENSIBLE,
    }, a => escribir(ctx, 'cambiar_estado_cuenta', a, () => E.cambiarEstadoCuenta(sb, a)))

    server.registerTool('crear_cliente', {
        title: 'Crear cliente',
        description: 'Crea un cliente. Si el teléfono ya es de otro cliente activo, se rechaza y dice de quién es.',
        inputSchema: camposCliente, annotations: ESCRITURA,
    }, a => escribir(ctx, 'crear_cliente', a, () => E.crearCliente(sb, a)))

    server.registerTool('editar_cliente', {
        title: 'Editar cliente',
        description: 'Cambia solo los campos indicados de un cliente.',
        inputSchema: { cliente_id: uuid, cambios: z.object(camposCliente).partial() },
        annotations: ESCRITURA,
    }, a => escribir(ctx, 'editar_cliente', a, () => E.editarCliente(sb, a)))

    server.registerTool('desactivar_cliente', {
        title: 'Desactivar cliente',
        description: 'Desactiva un cliente (no se borra). Se rechaza si tiene cuentas activas.',
        inputSchema: { cliente_id: uuid }, annotations: ESCRITURA,
    }, a => escribir(ctx, 'desactivar_cliente', a, () => E.desactivarCliente(sb, a)))

    server.registerTool('reasignar_cliente', {
        title: 'Reasignar cliente',
        description: 'Pasa un cliente a otro agente; sus cuentas activas pasan con él.',
        inputSchema: { cliente_id: uuid, agente_id: uuid }, annotations: ESCRITURA,
    }, a => escribir(ctx, 'reasignar_cliente', a, () => E.reasignarCliente(sb, a)))

    server.registerTool('crear_cuenta', {
        title: 'Crear cuenta',
        description: 'Crea una cuenta por cobrar a un cliente, con las mismas reglas que la app. NO envía el aviso inmediato por WhatsApp: entra en la siguiente corrida de recordatorios (o avísale con las herramientas de WhatsApp).',
        inputSchema: { cliente_id: uuid, ...camposCuenta }, annotations: ESCRITURA,
    }, a => escribir(ctx, 'crear_cuenta', a, () => E.crearCuenta(sb, a)))

    server.registerTool('editar_cuenta', {
        title: 'Editar cuenta',
        description: 'Cambia solo los campos indicados de una cuenta; recalcula atraso y etapa.',
        inputSchema: { deuda_id: uuid, cambios: z.object(camposCuenta).partial() },
        annotations: ESCRITURA,
    }, a => escribir(ctx, 'editar_cuenta', a, () => E.editarCuenta(sb, a)))
}
