import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { leerConfig } from './config.js'
import { crearAlmacen } from './almacen.js'
import { crearSesiones } from './supabase-usuario.js'
import { crearProveedor } from './oauth.js'
import { crearChatwootApi } from './chatwoot/api.js'
import { crearApp } from './servidor.js'

const config = leerConfig()
mkdirSync(config.dirDatos, { recursive: true })
const almacen = crearAlmacen(join(config.dirDatos, 'mcp.sqlite'))
const sesiones = crearSesiones({
    almacen, secreto: config.secreto, supabaseUrl: config.supabaseUrl, supabaseAnon: config.supabaseAnon,
    correosPermitidos: config.correosPermitidos,
})
const proveedor = crearProveedor({
    almacen, secreto: config.secreto, rutaConectar: '/conectar',
    iniciarSesion: (e, c) => sesiones.iniciarSesion(e, c),
    comprobarUsuario: id => sesiones.comprobarUsuario(id),
})
const cw = config.chatwoot ? crearChatwootApi(config.chatwoot) : null

crearApp({ urlPublica: config.urlPublica, almacen, proveedor, sesiones, cw }).listen(config.puerto, () => {
    console.log(`[mcp] escuchando en :${config.puerto} (${config.urlPublica}); Chatwoot ${cw ? 'activo' : 'sin configurar'}`)
})
