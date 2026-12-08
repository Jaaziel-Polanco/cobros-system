# Cobros dentro de Chatwoot · Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el equipo abra el sistema de cobros desde el menú lateral de Chatwoot y vea la ficha de cobros del cliente al lado de cada conversación, sin escribir contraseña.

**Architecture:** Un script cargado por `DASHBOARD_SCRIPTS` pone el ítem en el menú y hace de puente de identidad por `postMessage`. La app de cobros, abierta en iframe, verifica la sesión de Chatwoot del agente contra `/api/v1/profile`, le abre una sesión de Supabase por correo (sin contraseña) y guarda las cookies particionadas (CHIPS) para que vivan dentro del iframe. Una página compacta `/chatwoot/ficha`, registrada como Dashboard App, muestra los clientes cuyo teléfono coincide con el contacto.

**Tech Stack:** Next.js 16 (App Router), `@supabase/ssr` 0.8, Supabase (RLS), Chatwoot 4.18, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-cobros-en-chatwoot-y-mcp-design.md` (Parte 1).

## Global Constraints

- Repo público: nada de secretos, correos, URLs internas ni cifras de negocio en código, commits o docs. URL de Chatwoot y cuenta por variables `CHATWOOT_URL` y `CHATWOOT_ACCOUNT_ID` (en el servidor, no en el repo).
- Los agentes ven en Chatwoot exactamente lo que ven en la app: toda lectura de datos va con la sesión del agente (RLS), nunca con service_role.
- Los tokens de Chatwoot que llegan al SSO se usan una sola vez para verificar; no se guardan ni se registran en logs.
- El script del panel no puede bloquear ni dejar en blanco Chatwoot si la app de cobros no responde (carga diferida tras `load`).
- Push a `main` despliega la app; un build a la vez en el servidor.
- PostgREST corta en 1000 filas sin error.
- El equipo usa Chrome.

## Review Focus

1. Sesión de Chatwoot caducada o manipulada en el SSO → 401, sin sesión de cobros (Task 3).
2. Correo de Chatwoot con mayúsculas o espacios distinto del de cobros → debe emparejar igual (Task 3).
3. Usuario de cobros desactivado (`profiles.activo = false`) con sesión de Chatwoot válida → sin acceso (Task 3).
4. `destino` malicioso en `/chatwoot/entrar` (`//evil.com`, `https://…`, `javascript:`) → se ignora y va a `/dashboard` (Task 4).
5. Contacto de Chatwoot sin teléfono, o teléfono con `+1`, espacios o guiones → la ficha normaliza igual que el cron; sin teléfono dice que no hay número (Task 5).

---

### Task 1: Cookies de sesión particionadas y rutas abiertas

**Files:**
- Create: `lib/supabase/opciones-cookie.ts`, `lib/supabase/opciones-cookie.test.ts`
- Modify: `lib/supabase/client.ts`, `lib/supabase/server.ts`, `lib/supabase/middleware.ts`, `middleware.ts` (OPEN_PATHS)

**Interfaces:**
- Produces: `OPCIONES_COOKIE_SESION: CookieOptionsWithName` = `{ name: 'sb-cobros-auth', path: '/', sameSite: 'none', secure: true, partitioned: true }`. Los tres `create*Client` la pasan como `cookieOptions`. El nombre nuevo hace que todo el mundo inicie sesión una vez y evita cookies duplicadas (vieja sin `Partitioned` + nueva con el mismo nombre).
- `middleware.ts`: `OPEN_PATHS` añade `'/chatwoot/'`, `'/api/chatwoot/'`, `'/chatwoot-sidebar.js'` (se autentican solas; el `.js` no está excluido por el matcher y hoy redirigiría a `/login`).

- [ ] **Step 1:** Test `opciones-cookie.test.ts`: la constante tiene exactamente esos valores; y, con `vi.mock('@supabase/ssr')`, `updateSession` llama a `createServerClient` con `cookieOptions === OPCIONES_COOKIE_SESION`.
- [ ] **Step 2:** `npx vitest run lib/supabase/opciones-cookie.test.ts` → FAIL (módulo no existe).
- [ ] **Step 3:** Crear la constante y pasarla en los tres clientes; añadir las rutas abiertas.
- [ ] **Step 4:** `npx vitest run` → todo PASS.
- [ ] **Step 5:** Commit `feat(sesion): cookies particionadas para usar cobros dentro de Chatwoot`.

### Task 2: Sólo Chatwoot puede enmarcar la app

**Files:**
- Create: `lib/chatwoot/marco.ts`, `lib/chatwoot/marco.test.ts`
- Modify: `middleware.ts` (aplicar la cabecera a toda respuesta que devuelve, incluidas redirecciones y OPEN_PATHS)

**Interfaces:**
- Produces: `politicaMarco(chatwootUrl: string | undefined): string` → `"frame-ancestors 'self' <origin de chatwootUrl>"`, o `"frame-ancestors 'self'"` si falta o no es URL `https:`/`http:` válida. Se envía como `Content-Security-Policy`.

- [ ] **Step 1:** Tests: con `https://chat.ejemplo.com/app` → `"frame-ancestors 'self' https://chat.ejemplo.com"`; con `undefined`, `''`, `'javascript:x'`, `'nourl'` → `"frame-ancestors 'self'"`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar y envolver los retornos de `middleware()` con un helper que pone la cabecera (`process.env.CHATWOOT_URL` en tiempo de ejecución).
- [ ] **Step 4:** `npx vitest run` → PASS.
- [ ] **Step 5:** Commit `feat(seguridad): solo Chatwoot puede mostrar cobros en un iframe`.

### Task 3: Verificar la sesión de Chatwoot y abrir la de cobros (SSO)

**Files:**
- Create: `lib/chatwoot/sso.ts`, `lib/chatwoot/sso.test.ts`, `lib/chatwoot/limite.ts`, `app/api/chatwoot/sso/route.ts`, `app/api/chatwoot/sso/route.test.ts`, `app/api/chatwoot/acceso/route.ts`, `app/api/chatwoot/sesion/route.ts`
- Create (admin client helper si no existe): `lib/supabase/admin.ts` → `crearClienteAdmin()` con `SUPABASE_SERVICE_ROLE_KEY`, sin sesión persistente.

**Interfaces:**
- `type SesionChatwoot = { 'access-token': string; client: string; uid: string; expiry?: string; 'token-type'?: string }`
- `esSesionChatwoot(x: unknown): x is SesionChatwoot` (strings no vacías, cada una ≤ 512 chars).
- `verificarSesionChatwoot(sesion, cfg: { url: string; cuentaId: number }, f = fetch): Promise<{ ok: true; email: string } | { ok: false; motivo: 'sesion_invalida' | 'otra_cuenta' | 'error_chatwoot' }>` — `GET {url}/api/v1/profile` con las cabeceras de la sesión, timeout 5 s; 401/403 → `sesion_invalida`; `accounts` sin `id === cuentaId` → `otra_cuenta`; red/5xx → `error_chatwoot`; email en minúsculas y recortado.
- `usuarioCobrosPorCorreo(admin, email): Promise<{ id: string } | null>` — `auth.admin.generateLink({ type: 'magiclink', email })`; si no existe el usuario → `null`; si `profiles.activo !== true` → `null`. Devuelve también el `hashed_token` para el paso siguiente: `Promise<{ id: string; tokenHash: string } | null>`.
- `limitar(ip: string, ahora = Date.now()): boolean` — 20 intentos por IP cada 10 min, en memoria.
- `POST /api/chatwoot/sso` body `{ sesion }` → verifica → `usuarioCobrosPorCorreo` → con `createClient()` (cookies) `auth.verifyOtp({ type: 'magiclink', token_hash })` → `200 { ok: true }`. Errores: body inválido 400; límite 429; `sesion_invalida`/`otra_cuenta` 401; sin usuario o inactivo 403 `{ ok:false, motivo:'sin_acceso' }`; `error_chatwoot` 502. Nunca registra la sesión.
- `POST /api/chatwoot/acceso` body `{ sesion }` → mismo chequeo sin crear sesión → `{ acceso: boolean }`. CORS: `Access-Control-Allow-Origin` = origin de `CHATWOOT_URL` (y `OPTIONS`). Lo usa el script del menú para ocultar el ítem.
- `GET /api/chatwoot/sesion` → `200 { usuario: { id, nombre } }` con sesión, `401` sin ella.

- [ ] **Step 1:** Tests de `sso.test.ts` con `fetch` falso: 401 → `sesion_invalida`; perfil con `accounts:[{id:2}]` y `cuentaId 1` → `otra_cuenta`; perfil `email:' Ana@X.com '` con cuenta 1 → `{ok:true,email:'ana@x.com'}`; `fetch` que lanza → `error_chatwoot`; `esSesionChatwoot` rechaza faltantes y strings de 600 chars; `limitar` deja 20 y bloquea el 21 dentro de 10 min y vuelve a dejar pasado el plazo.
- [ ] **Step 2:** Tests de `route.test.ts` (mock de `lib/supabase/admin`, `lib/supabase/server` y `fetch`): sin usuario de cobros → 403 `sin_acceso` y `verifyOtp` no llamado; perfil `activo:false` → 403; feliz → 200 y `verifyOtp({type:'magiclink', token_hash})` llamado; body sin `sesion` → 400.
- [ ] **Step 3:** Run → FAIL.
- [ ] **Step 4:** Implementar `sso.ts`, `limite.ts`, `admin.ts` y las tres rutas. `CHATWOOT_URL`/`CHATWOOT_ACCOUNT_ID` ausentes → 503 `{ motivo: 'no_configurado' }`.
- [ ] **Step 5:** `npx vitest run` → PASS; `npx eslint` limpio en los archivos nuevos.
- [ ] **Step 6:** Commit `feat(chatwoot): entrar a cobros con la sesión de Chatwoot`.

### Task 4: Página de entrada y puente de identidad

**Files:**
- Create: `lib/chatwoot/puente.ts`, `lib/chatwoot/puente.test.ts`, `app/chatwoot/entrar/page.tsx`, `components/chatwoot/entrar.tsx`, `app/chatwoot/layout.tsx` (sin la barra del dashboard)

**Interfaces:**
- `destinoSeguro(destino: string | null | undefined): string` — solo rutas que empiezan por `/` y no por `//` ni `/\`; si no, `'/dashboard'`.
- `pedirSesionChatwoot(origenChatwoot: string, ventana = window, ms = 4000): Promise<SesionChatwoot | null>` — manda `{ tipo: 'cobros:hola' }` a `window.parent` con targetOrigin `origenChatwoot`; acepta solo `message` con `e.origin === origenChatwoot`, `data.tipo === 'cobros:puente'` y `esSesionChatwoot(data.sesion)`; `null` al vencer el plazo.
- `entrarConChatwoot(origenChatwoot): Promise<'ok' | 'sin_acceso' | 'sin_chatwoot' | 'error'>` — `GET /api/chatwoot/sesion` (200 → `'ok'`); si no, puente → `POST /api/chatwoot/sso`.
- `app/chatwoot/entrar/page.tsx` (server) lee `process.env.CHATWOOT_URL` y `searchParams.destino`, pasa ambos a `<Entrar>` (client), que llama a `entrarConChatwoot` y en `'ok'` hace `location.replace(destinoSeguro(destino))`. Mensajes: `sin_acceso` → «Tu usuario de Chatwoot no tiene cuenta en cobros. Pide acceso a un administrador.»; `sin_chatwoot` → «Abre esta pantalla desde Chatwoot.»; `error` → «No se pudo entrar. Intenta de nuevo.» con botón Reintentar.

- [ ] **Step 1:** Tests de `destinoSeguro`: `'/clientes/1'` → igual; `'//evil.com'`, `'https://evil.com'`, `'javascript:alert(1)'`, `'/\\evil.com'`, `null` → `'/dashboard'`. Tests de `pedirSesionChatwoot` con una ventana falsa: ignora mensaje de otro origen; ignora `tipo` distinto; resuelve con la sesión válida; `null` al vencer (timers falsos).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npx vitest run` → PASS.
- [ ] **Step 5:** Commit `feat(chatwoot): página de entrada con el puente de identidad`.

### Task 5: Ficha de cobros en la conversación

**Files:**
- Create: `supabase/migrations/20261208_01_buscar_clientes_por_telefono.sql`, `lib/chatwoot/contexto.ts`, `lib/chatwoot/contexto.test.ts`, `lib/chatwoot/ficha.ts`, `lib/chatwoot/ficha.test.ts`, `app/api/chatwoot/ficha/route.ts`, `app/chatwoot/ficha/page.tsx`, `components/chatwoot/ficha-cliente.tsx`

**Interfaces:**
- SQL: `public.buscar_clientes_por_telefono(p_telefono text) RETURNS SETOF public.clientes`, `LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''`, filtra `public.normalizar_telefono(telefono) = public.normalizar_telefono(p_telefono)` (incluye inactivos; RLS decide qué ve cada uno). `GRANT EXECUTE` a `authenticated`.
- `leerContextoChatwoot(data: unknown): { telefono: string | null; contacto: string | null; conversacionId: number | null } | null` — `data` es string JSON con `event === 'appContext'`; toma `data.contact.phone_number`, `data.contact.name`, `data.conversation.id`; cualquier otra cosa → `null`.
- `GET /api/chatwoot/ficha?telefono=` → con la sesión (`createClient()`): 401 sin sesión; `normalizarTelefono` nulo → `{ clientes: [], motivo: 'sin_telefono' }`; si no, RPC + por cliente sus deudas (`estado`, `etapa`, `dias_atraso`, `fecha_corte`, `saldo_pendiente`, `frecuencia_pago`, `pausado`, agente), últimos 5 pagos y últimos 5 `envios_log` a cliente. Respuesta armada por `armarFicha(clientes, deudas, pagos, envios): FichaCliente[]` (pura): activos primero, cuentas activas primero, `duplicado: true` en todos si hay más de un cliente activo.
- Página: pide `chatwoot-dashboard-app:fetch-info` a `window.parent` y escucha `message` con `origin === CHATWOOT_URL` (prop desde el server); asegura sesión con `entrarConChatwoot`; pinta la ficha en ~400 px con el estilo oscuro de la app; «Abrir ficha completa» manda `{ tipo:'cobros:abrir-app', ruta:'/clientes/<id>' }` al padre, y el script del menú abre la capa grande en esa ruta.
- Textos: sin teléfono → «Este contacto no tiene número de teléfono.»; sin coincidencias → «Este número no es cliente de cobros.»; duplicado → «Hay más de un cliente con este número.»

- [ ] **Step 1:** Tests de `contexto.test.ts`: string JSON válido → campos; objeto no-string, JSON roto, `event` distinto → `null`; contacto sin teléfono → `telefono: null`.
- [ ] **Step 2:** Tests de `ficha.test.ts`: dos clientes activos con el mismo número → ambos con `duplicado: true`; inactivo va después del activo; cuentas activas antes que saldadas; pagos limitados a 5 más recientes.
- [ ] **Step 3:** Run → FAIL.
- [ ] **Step 4:** Implementar; aplicar la migración en producción con el MCP de Supabase (sin `DROP`, que se cancela solo) y comprobar con `select count(*) from public.buscar_clientes_por_telefono('+1 809 555 0000')` que responde.
- [ ] **Step 5:** `npx vitest run` → PASS.
- [ ] **Step 6:** Commit `feat(chatwoot): ficha de cobros del contacto en la conversación`.

### Task 6: Script del menú lateral

**Files:**
- Create: `public/chatwoot-sidebar.js`
- Modify: `server.js` sólo si hace falta servir el `.js` con `Access-Control-Allow-Origin: *` (Next ya sirve `public/`; comprobar la cabecera y añadirla en `middleware` para esa ruta si falta)

**Interfaces:**
- URL de carga: `<APP>/chatwoot-sidebar.js?cuenta=<CHATWOOT_ACCOUNT_ID>`; sin `cuenta` no hace nada.
- Basado en `servidor/relectra-infra/app/public/chatwoot-sidebar.js`: ítem «Cuentas por Cobrar» (icono de billete/recibo, color de la marca) al principio de `aside nav ul`; capa a la derecha del `aside` con iframe `<APP>/chatwoot/entrar?destino=<ruta>` (por defecto `/dashboard`); otro clic del menú cierra.
- Antes de insertar el ítem llama a `POST <APP>/api/chatwoot/acceso` con la sesión; `acceso:false` → no lo muestra. Resultado cacheado por carga de página.
- Puente: a `{ tipo:'cobros:hola' }` desde `origin === <APP>` responde `{ tipo:'cobros:puente', sesion }` con targetOrigin `<APP>`; a `{ tipo:'cobros:abrir-app', ruta }` abre la capa en `/chatwoot/entrar?destino=<ruta>`; a `{ tipo:'cobros:abrir', url }` navega dentro de Chatwoot (mismo saneamiento que Relectra: solo http/https).
- Verificación manual (Step 2) en vez de test automático: es DOM de Chatwoot.

- [ ] **Step 1:** Escribir el script.
- [ ] **Step 2:** Verificar sintaxis con `node --check public/chatwoot-sidebar.js`.
- [ ] **Step 3:** Commit `feat(chatwoot): ítem Cuentas por Cobrar en el menú lateral`.

### Task 7: Despliegue, instalación en Chatwoot y verificación

**Files:**
- Create: `scripts/chatwoot/instalar-cobros.rb` (idempotente, como `seed3_menu_lateral.rb`; `APP_URL` y `CUENTA_ID` por variables de entorno del `rails runner`)

**Interfaces:**
- El guion añade a `DASHBOARD_SCRIPTS` el bloque marcado `<!-- cobros -->` con el cargador diferido (después de `load`, 600 ms) y conserva el resto; crea o actualiza la Dashboard App `Cobros` de la cuenta con `content: [{ type: 'frame', url: '<APP>/chatwoot/ficha' }]`; imprime lo que dejó.

- [ ] **Step 1:** Poner `CHATWOOT_URL` y `CHATWOOT_ACCOUNT_ID` en el entorno del servicio de cobros **en Easypanel** (no con `docker service update`, que el siguiente despliegue borra). Si no hay forma segura desde aquí, pedírselo al usuario.
- [ ] **Step 2:** `npx vitest run` y `npx eslint` limpios; push a `main`; esperar el despliegue (`actions` de Easypanel) y comprobar `GIT_SHA` del contenedor.
- [ ] **Step 3:** Comprobaciones por HTTP desde el servidor: `GET /chatwoot-sidebar.js` 200 con `Access-Control-Allow-Origin`; `POST /api/chatwoot/sso` con sesión falsa → 401; `GET /` lleva `Content-Security-Policy: frame-ancestors 'self' <chatwoot>`.
- [ ] **Step 4:** Ejecutar el guion de instalación en el contenedor de Chatwoot (`rails runner`), y verificar `DASHBOARD_SCRIPTS` y la Dashboard App en la base.
- [ ] **Step 5:** Igualar correos que no coinciden (al menos uno) — **pedir al usuario cuál de los dos correos queda** antes de tocar nada.
- [ ] **Step 6:** Prueba real en Chrome (la hace el usuario o un agente con su sesión): ítem visible, abre el dashboard sin contraseña, la ficha aparece al abrir una conversación de un cliente, y un usuario sin cuenta en cobros no ve el ítem. Si la sesión no se mantiene en el iframe, pasar al plan B del spec (dominio de Chatwoot bajo el de cobros) y avisar al usuario.
- [ ] **Step 7:** Commit del guion `chore(chatwoot): guion de instalación del apartado de cobros`.
