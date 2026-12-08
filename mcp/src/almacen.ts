import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes } from 'node:crypto'

/**
 * Estado del MCP en SQLite (un archivo en un volumen): clientes OAuth
 * registrados, códigos de autorización, tokens, la sesión cifrada de
 * Supabase de cada usuario y las vistas previas de envío.
 *
 * Los códigos y tokens se guardan solo como hash SHA-256: quien lea el
 * archivo no puede usarlos.
 */
const DURACION_CODIGO = 10 * 60_000
const DURACION_ACCESO = 60 * 60_000
const DURACION_REFRESCO = 30 * 24 * 60 * 60_000
const DURACION_VISTA = 15 * 60_000

const hash = (t: string) => createHash('sha256').update(t).digest('hex')
const aleatorio = () => randomBytes(32).toString('base64url')

export interface CodigoAutorizacion {
    clientId: string
    usuarioId: string
    challenge: string
    redirectUri: string
    resource: string | null
}

export interface TokensEmitidos {
    access_token: string
    refresh_token: string
    token_type: 'bearer'
    expires_in: number
}

export type Almacen = ReturnType<typeof crearAlmacen>

export function crearAlmacen(ruta: string, ahora: () => number = Date.now) {
    const db = new DatabaseSync(ruta)
    db.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS clientes (client_id TEXT PRIMARY KEY, datos TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS codigos (
            hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, usuario_id TEXT NOT NULL,
            challenge TEXT NOT NULL, redirect_uri TEXT NOT NULL, resource TEXT, expira INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS tokens (
            hash TEXT PRIMARY KEY, tipo TEXT NOT NULL, client_id TEXT NOT NULL, usuario_id TEXT NOT NULL,
            resource TEXT, expira INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS idx_tokens_usuario ON tokens (usuario_id);
        CREATE TABLE IF NOT EXISTS valores (
            usuario_id TEXT NOT NULL, clave TEXT NOT NULL, valor TEXT NOT NULL, PRIMARY KEY (usuario_id, clave));
        CREATE TABLE IF NOT EXISTS vistas (
            id TEXT PRIMARY KEY, usuario_id TEXT NOT NULL, datos TEXT NOT NULL, expira INTEGER NOT NULL);
    `)

    const limpiar = () => {
        const t = ahora()
        db.prepare('DELETE FROM codigos WHERE expira <= ?').run(t)
        db.prepare('DELETE FROM tokens WHERE expira <= ?').run(t)
        db.prepare('DELETE FROM vistas WHERE expira <= ?').run(t)
    }

    type FilaCodigo = { client_id: string; usuario_id: string; challenge: string; redirect_uri: string; resource: string | null; expira: number }
    const aCodigo = (f: FilaCodigo): CodigoAutorizacion => ({
        clientId: f.client_id, usuarioId: f.usuario_id, challenge: f.challenge, redirectUri: f.redirect_uri, resource: f.resource,
    })

    return {
        guardarCliente(cliente: { client_id: string } & Record<string, unknown>) {
            db.prepare('INSERT OR REPLACE INTO clientes (client_id, datos) VALUES (?, ?)').run(cliente.client_id, JSON.stringify(cliente))
        },
        leerCliente(clientId: string): Record<string, unknown> | undefined {
            const f = db.prepare('SELECT datos FROM clientes WHERE client_id = ?').get(clientId) as { datos: string } | undefined
            return f ? JSON.parse(f.datos) : undefined
        },

        crearCodigo(c: CodigoAutorizacion): string {
            limpiar()
            const codigo = aleatorio()
            db.prepare('INSERT INTO codigos VALUES (?, ?, ?, ?, ?, ?, ?)')
                .run(hash(codigo), c.clientId, c.usuarioId, c.challenge, c.redirectUri, c.resource, ahora() + DURACION_CODIGO)
            return codigo
        },
        leerCodigo(codigo: string): CodigoAutorizacion | null {
            const f = db.prepare('SELECT * FROM codigos WHERE hash = ? AND expira > ?').get(hash(codigo), ahora()) as FilaCodigo | undefined
            return f ? aCodigo(f) : null
        },
        /** Canjea el código: lo borra, así no sirve una segunda vez. */
        tomarCodigo(codigo: string, clientId: string): CodigoAutorizacion | null {
            const f = db.prepare('DELETE FROM codigos WHERE hash = ? RETURNING *').get(hash(codigo)) as FilaCodigo | undefined
            if (!f || f.expira <= ahora() || f.client_id !== clientId) return null
            return aCodigo(f)
        },

        emitirTokens(clientId: string, usuarioId: string, resource: string | null): TokensEmitidos {
            limpiar()
            const acceso = aleatorio()
            const refresco = aleatorio()
            const insertar = db.prepare('INSERT INTO tokens VALUES (?, ?, ?, ?, ?, ?)')
            insertar.run(hash(acceso), 'acceso', clientId, usuarioId, resource, ahora() + DURACION_ACCESO)
            insertar.run(hash(refresco), 'refresco', clientId, usuarioId, resource, ahora() + DURACION_REFRESCO)
            return { access_token: acceso, refresh_token: refresco, token_type: 'bearer', expires_in: DURACION_ACCESO / 1000 }
        },
        leerAcceso(token: string): { clientId: string; usuarioId: string; expira: number; resource: string | null } | null {
            const f = db.prepare("SELECT * FROM tokens WHERE hash = ? AND tipo = 'acceso' AND expira > ?").get(hash(token), ahora()) as
                { client_id: string; usuario_id: string; expira: number; resource: string | null } | undefined
            return f ? { clientId: f.client_id, usuarioId: f.usuario_id, expira: f.expira, resource: f.resource } : null
        },
        /** Rotación: el token de refresco usado deja de servir. */
        /** Como tomarRefresco, pero sin gastarlo. */
        leerRefresco(token: string, clientId: string): { usuarioId: string } | null {
            const f = db.prepare("SELECT * FROM tokens WHERE hash = ? AND tipo = 'refresco'").get(hash(token)) as
                { client_id: string; usuario_id: string; expira: number } | undefined
            if (!f || f.expira <= ahora() || f.client_id !== clientId) return null
            return { usuarioId: f.usuario_id }
        },
        tomarRefresco(token: string, clientId: string): { usuarioId: string; resource: string | null } | null {
            const f = db.prepare("DELETE FROM tokens WHERE hash = ? AND tipo = 'refresco' RETURNING *").get(hash(token)) as
                { client_id: string; usuario_id: string; expira: number; resource: string | null } | undefined
            if (!f || f.expira <= ahora() || f.client_id !== clientId) return null
            return { usuarioId: f.usuario_id, resource: f.resource }
        },
        revocarToken(token: string) {
            db.prepare('DELETE FROM tokens WHERE hash = ?').run(hash(token))
        },
        revocarUsuario(usuarioId: string) {
            db.prepare('DELETE FROM tokens WHERE usuario_id = ?').run(usuarioId)
            db.prepare('DELETE FROM valores WHERE usuario_id = ?').run(usuarioId)
        },

        leerValor(usuarioId: string, clave: string): string | null {
            const f = db.prepare('SELECT valor FROM valores WHERE usuario_id = ? AND clave = ?').get(usuarioId, clave) as { valor: string } | undefined
            return f?.valor ?? null
        },
        guardarValor(usuarioId: string, clave: string, valor: string) {
            db.prepare('INSERT OR REPLACE INTO valores VALUES (?, ?, ?)').run(usuarioId, clave, valor)
        },
        borrarValor(usuarioId: string, clave: string) {
            db.prepare('DELETE FROM valores WHERE usuario_id = ? AND clave = ?').run(usuarioId, clave)
        },

        guardarVista(usuarioId: string, datos: unknown): string {
            limpiar()
            const id = `vp_${randomBytes(9).toString('base64url')}`
            db.prepare('INSERT INTO vistas VALUES (?, ?, ?, ?)').run(id, usuarioId, JSON.stringify(datos), ahora() + DURACION_VISTA)
            return id
        },
        /** Una vista previa se envía una sola vez y solo la usa quien la creó. */
        tomarVista<T = unknown>(id: string, usuarioId: string): T | null {
            const f = db.prepare('SELECT * FROM vistas WHERE id = ?').get(id) as { usuario_id: string; datos: string; expira: number } | undefined
            if (!f || f.usuario_id !== usuarioId) return null
            db.prepare('DELETE FROM vistas WHERE id = ?').run(id)
            return f.expira > ahora() ? JSON.parse(f.datos) as T : null
        },
    }
}
