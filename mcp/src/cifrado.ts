import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'

/**
 * Cifrado de lo que el MCP guarda en disco (la sesión de Supabase del
 * dueño). AES-256-GCM: un sobre alterado o con otro secreto no se descifra.
 * Sobre = base64url(sal 16 | iv 12 | etiqueta 16 | datos).
 */
const claves = new Map<string, Buffer>()

function clave(secreto: string, sal: Buffer): Buffer {
    const k = `${secreto}:${sal.toString('hex')}`
    let c = claves.get(k)
    if (!c) {
        c = scryptSync(secreto, sal, 32)
        claves.set(k, c)
    }
    return c
}

export function cifrar(texto: string, secreto: string): string {
    const sal = randomBytes(16)
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', clave(secreto, sal), iv)
    const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()])
    return Buffer.concat([sal, iv, c.getAuthTag(), datos]).toString('base64url')
}

export function descifrar(sobre: string, secreto: string): string {
    const b = Buffer.from(sobre, 'base64url')
    if (b.length < 44) throw new Error('sobre inválido')
    const d = createDecipheriv('aes-256-gcm', clave(secreto, b.subarray(0, 16)), b.subarray(16, 28))
    d.setAuthTag(b.subarray(28, 44))
    return Buffer.concat([d.update(b.subarray(44)), d.final()]).toString('utf8')
}
