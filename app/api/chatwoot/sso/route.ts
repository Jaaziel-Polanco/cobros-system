import { NextResponse } from 'next/server'
import { configChatwoot, esSesionChatwoot, verificarSesionChatwoot } from '@/lib/chatwoot/sso'
import { buscarUsuarioCobros, enlaceDeSesion } from '@/lib/chatwoot/usuario-cobros'
import { crearClienteAdmin } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { ipDe, permitir } from '@/lib/api-publico/rate-limit'

/**
 * Abre la sesión de cobros del agente que llega desde Chatwoot, sin
 * contraseña: su sesión de Chatwoot se verifica con Chatwoot y se le abre
 * la sesión del usuario de cobros con el mismo correo. Las cookies quedan
 * particionadas (ver lib/supabase/opciones-cookie.ts) dentro del iframe.
 */
export async function POST(req: Request) {
    const cfg = configChatwoot()
    if (!cfg) return NextResponse.json({ ok: false, motivo: 'no_configurado' }, { status: 503 })

    if (!permitir(`chatwoot-sso:${ipDe(req)}`, 20, 10 * 60_000)) {
        return NextResponse.json({ ok: false, motivo: 'demasiados_intentos' }, { status: 429 })
    }

    const cuerpo = await req.json().catch(() => null) as { sesion?: unknown } | null
    if (!esSesionChatwoot(cuerpo?.sesion)) {
        return NextResponse.json({ ok: false, motivo: 'sesion_invalida' }, { status: 400 })
    }

    const v = await verificarSesionChatwoot(cuerpo.sesion, cfg)
    if (!v.ok) {
        return NextResponse.json({ ok: false, motivo: v.motivo }, { status: v.motivo === 'error_chatwoot' ? 502 : 401 })
    }

    const admin = crearClienteAdmin()
    const usuario = await buscarUsuarioCobros(admin, v.email)
    if (!usuario) return NextResponse.json({ ok: false, motivo: 'sin_acceso' }, { status: 403 })

    const supabase = await createClient()
    const { error } = await supabase.auth.verifyOtp({ type: 'magiclink', token_hash: await enlaceDeSesion(admin, v.email) })
    if (error) {
        console.error('[CHATWOOT_SSO] verifyOtp:', error.message)
        return NextResponse.json({ ok: false, motivo: 'error' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
}
