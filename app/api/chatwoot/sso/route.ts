import { NextResponse } from 'next/server'
import { CUPO_FALLOS_CHATWOOT, claveFallosChatwoot, configChatwoot, esSesionChatwoot, verificarSesionChatwoot } from '@/lib/chatwoot/sso'
import { buscarUsuarioCobros, enlaceDeSesion } from '@/lib/chatwoot/usuario-cobros'
import { crearClienteAdmin } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { agotado, ipDe, permitir } from '@/lib/api-publico/rate-limit'

/**
 * Abre la sesión de cobros del agente que llega desde Chatwoot, sin
 * contraseña: su sesión de Chatwoot se verifica con Chatwoot y se le abre
 * la sesión del usuario de cobros con el mismo correo. Las cookies quedan
 * particionadas (ver lib/supabase/opciones-cookie.ts) dentro del iframe.
 */
export async function POST(req: Request) {
    const cfg = configChatwoot()
    if (!cfg) return NextResponse.json({ ok: false, motivo: 'no_configurado' }, { status: 503 })

    const cuerpo = await req.json().catch(() => null) as { sesion?: unknown } | null
    if (!esSesionChatwoot(cuerpo?.sesion)) {
        return NextResponse.json({ ok: false, motivo: 'sesion_invalida' }, { status: 400 })
    }

    const clave = claveFallosChatwoot('sso', cuerpo.sesion, ipDe(req))
    if (agotado(clave, CUPO_FALLOS_CHATWOOT.limite)) {
        return NextResponse.json({ ok: false, motivo: 'demasiados_intentos' }, { status: 429 })
    }

    // Si no entra, tampoco se queda con la sesión de cobros que hubiera en
    // este iframe (la de otro agente que usó antes el mismo navegador).
    const supabase = await createClient()
    const rechazar = async (motivo: string, status: number) => {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
        return NextResponse.json({ ok: false, motivo }, { status })
    }

    const v = await verificarSesionChatwoot(cuerpo.sesion, cfg)
    if (!v.ok) {
        if (v.motivo !== 'error_chatwoot') permitir(clave, CUPO_FALLOS_CHATWOOT.limite, CUPO_FALLOS_CHATWOOT.ventanaMs)
        return rechazar(v.motivo, v.motivo === 'error_chatwoot' ? 502 : 401)
    }

    const admin = crearClienteAdmin()
    const usuario = await buscarUsuarioCobros(admin, v.email)
    if (!usuario) return rechazar('sin_acceso', 403)

    const { error } = await supabase.auth.verifyOtp({ type: 'magiclink', token_hash: await enlaceDeSesion(admin, v.email) })
    if (error) {
        console.error('[CHATWOOT_SSO] verifyOtp:', error.message)
        return NextResponse.json({ ok: false, motivo: 'error' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
}
