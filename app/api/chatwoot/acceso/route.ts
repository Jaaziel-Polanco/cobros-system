import { NextResponse } from 'next/server'
import { CUPO_FALLOS_CHATWOOT, claveFallosChatwoot, configChatwoot, esSesionChatwoot, verificarSesionChatwoot } from '@/lib/chatwoot/sso'
import { buscarUsuarioCobros } from '@/lib/chatwoot/usuario-cobros'
import { crearClienteAdmin } from '@/lib/supabase/admin'
import { agotado, ipDe, permitir } from '@/lib/api-publico/rate-limit'

/**
 * ¿El agente de Chatwoot tiene cuenta en cobros? Lo pregunta el script del
 * menú lateral (desde la página de Chatwoot, de ahí el CORS) para mostrar u
 * ocultar el ítem. No abre ninguna sesión.
 */
function cors(): Record<string, string> {
    const cfg = configChatwoot()
    return cfg ? {
        'Access-Control-Allow-Origin': cfg.url,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'content-type',
        Vary: 'Origin',
    } : {}
}

export async function OPTIONS() {
    return new NextResponse(null, { status: 204, headers: cors() })
}

export async function POST(req: Request) {
    const cfg = configChatwoot()
    const no = () => NextResponse.json({ acceso: false }, { headers: cors() })
    if (!cfg) return no()

    const cuerpo = await req.json().catch(() => null) as { sesion?: unknown } | null
    if (!esSesionChatwoot(cuerpo?.sesion)) return no()

    // Cupo de fallos (ver CUPO_FALLOS_CHATWOOT); agotado responde 429, que el
    // menú lateral no recuerda como «sin acceso».
    const clave = claveFallosChatwoot('acceso', cuerpo.sesion, ipDe(req))
    if (agotado(clave, CUPO_FALLOS_CHATWOOT.limite)) {
        return NextResponse.json({ acceso: false, motivo: 'demasiados_intentos' }, { status: 429, headers: cors() })
    }

    const v = await verificarSesionChatwoot(cuerpo.sesion, cfg)
    if (!v.ok) {
        if (v.motivo !== 'error_chatwoot') permitir(clave, CUPO_FALLOS_CHATWOOT.limite, CUPO_FALLOS_CHATWOOT.ventanaMs)
        return no()
    }

    const usuario = await buscarUsuarioCobros(crearClienteAdmin(), v.email)
    return NextResponse.json({ acceso: usuario !== null }, { headers: cors() })
}
