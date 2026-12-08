import type { CookieOptionsWithName } from '@supabase/ssr'

/**
 * Opciones de la cookie de sesión de Supabase, comunes a los tres clientes
 * (navegador, servidor y middleware).
 *
 * La app se abre dentro de Chatwoot, en un iframe de otro sitio. Ahí Chrome
 * solo guarda cookies `SameSite=None; Secure; Partitioned` (CHIPS): quedan
 * en un tarro propio de "cobros dentro de Chatwoot", aparte del de la app
 * abierta directamente. Abierta directamente, una cookie particionada se
 * comporta como una normal.
 *
 * El nombre es nuevo a propósito: con el de siempre convivirían la cookie
 * vieja sin `Partitioned` y la nueva con el mismo nombre, y la librería
 * leería cualquiera de las dos. Con el cambio, cada persona inicia sesión
 * una vez más y ya.
 */
export const OPCIONES_COOKIE_SESION: CookieOptionsWithName = {
    name: 'sb-cobros-auth',
    path: '/',
    sameSite: 'none',
    secure: true,
    partitioned: true,
}
