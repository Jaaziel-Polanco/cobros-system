/**
 * Configuración del MCP, toda por variables de entorno (el repo es público:
 * nada de secretos, correos ni URLs de producción en el código).
 */
export interface Config {
    urlPublica: string
    puerto: number
    dirDatos: string
    secreto: string
    supabaseUrl: string
    supabaseAnon: string
    correosPermitidos: Set<string>
    chatwoot: { url: string; cuentaId: number; token: string } | null
}

export function leerConfig(env: Record<string, string | undefined> = process.env): Config {
    const faltan: string[] = []
    const req = (k: string) => {
        const v = env[k]?.trim()
        if (!v) faltan.push(k)
        return v ?? ''
    }
    const urlPublica = req('MCP_PUBLIC_URL').replace(/\/+$/, '')
    const secreto = req('MCP_SECRET')
    const supabaseUrl = req('SUPABASE_URL')
    const supabaseAnon = req('SUPABASE_ANON_KEY')
    const correos = new Set(req('MCP_ALLOWED_EMAILS').split(',').map(c => c.trim().toLowerCase()).filter(Boolean))
    if (faltan.length) throw new Error(`Faltan variables de entorno: ${faltan.join(', ')}`)

    const u = new URL(urlPublica)
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
    if (u.protocol !== 'https:' && !local) throw new Error('MCP_PUBLIC_URL debe ser https')
    if (secreto.length < 32) throw new Error('MCP_SECRET debe tener al menos 32 caracteres')
    if (correos.size === 0) throw new Error('MCP_ALLOWED_EMAILS no puede estar vacío')

    const cwUrl = env.CHATWOOT_URL?.trim()
    const cwCuenta = Number(env.CHATWOOT_ACCOUNT_ID)
    const cwToken = env.CHATWOOT_API_TOKEN?.trim()
    const chatwoot = cwUrl && cwToken && Number.isInteger(cwCuenta) && cwCuenta > 0
        ? { url: new URL(cwUrl).origin, cuentaId: cwCuenta, token: cwToken }
        : null

    return {
        urlPublica,
        puerto: Number(env.PORT) || 8080,
        dirDatos: env.MCP_DATA_DIR?.trim() || '/data',
        secreto,
        supabaseUrl,
        supabaseAnon,
        correosPermitidos: correos,
        chatwoot,
    }
}
