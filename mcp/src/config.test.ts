import { describe, it, expect } from 'vitest'
import { leerConfig } from './config'

const base = {
    MCP_PUBLIC_URL: 'https://mcp.ejemplo.com/', MCP_SECRET: 'x'.repeat(32), SUPABASE_URL: 'https://p.supabase.co',
    SUPABASE_ANON_KEY: 'anon', MCP_ALLOWED_EMAILS: ' Dueno@X.com , ',
}

describe('leerConfig', () => {
    it('normaliza URL y correos; sin Chatwoot si faltan sus variables', () => {
        const c = leerConfig(base)
        expect(c.urlPublica).toBe('https://mcp.ejemplo.com')
        expect([...c.correosPermitidos]).toEqual(['dueno@x.com'])
        expect(c.chatwoot).toBeNull()
    })

    it('con Chatwoot completo', () => {
        const c = leerConfig({ ...base, CHATWOOT_URL: 'https://chat.x.com/app', CHATWOOT_ACCOUNT_ID: '1', CHATWOOT_API_TOKEN: 't' })
        expect(c.chatwoot).toEqual({ url: 'https://chat.x.com', cuentaId: 1, token: 't' })
    })

    it.each([
        [{ MCP_SECRET: 'corto' }, /32/],
        [{ MCP_PUBLIC_URL: 'http://mcp.ejemplo.com' }, /https/],
        [{ MCP_ALLOWED_EMAILS: ' , ' }, /vac/],
        [{ SUPABASE_URL: '' }, /SUPABASE_URL/],
    ])('rechaza %j', (cambio, error) => {
        expect(() => leerConfig({ ...base, ...cambio })).toThrow(error)
    })
})
