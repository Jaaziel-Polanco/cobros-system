# MCP del dueño (cobros + Chatwoot) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Servicio MCP aparte (`mcp/`) con OAuth 2.1 para que Héctor consulte y cambie cobros y Chatwoot desde Claude.

**Architecture:** Express + `@modelcontextprotocol/sdk` (Streamable HTTP sin estado en `/mcp`, `mcpAuthRouter` con un proveedor propio sobre `node:sqlite`). Habla con Supabase **como Héctor** (su sesión, guardada cifrada) y con Chatwoot con su token de API. Se empaqueta con esbuild (importa lógica pura de `lib/` del repo) y corre en Node 24.

**Tech Stack:** Node 24, TypeScript, express 5, `@modelcontextprotocol/sdk`, `@supabase/supabase-js`, zod, `node:sqlite`, esbuild, vitest (el de la raíz).

**Spec:** `docs/superpowers/specs/2026-12-08-cobros-en-chatwoot-y-mcp-design.md` (Parte 2)

## Global Constraints

- Solo `rol = 'admin'`, `activo = true` y correo en `MCP_ALLOWED_EMAILS`; se vuelve a comprobar en cada refresco de token.
- La contraseña no se guarda; la sesión de Supabase se guarda cifrada con `MCP_SECRET` (AES-256-GCM).
- Ninguna herramienta borra filas; no hay SQL libre. «Desactivar» = `activo=false`.
- Todo WhatsApp en dos pasos: vista previa (id válido 15 min) → enviar(id). Bandeja obligatoria y sin valor por defecto. Fuera de la ventana de 24 h (`can_reply=false`) o sin conversación: solo plantilla aprobada.
- Crear cuenta por el MCP NO dispara `intentarEnvioInmediato`.
- Cada envío se registra en `envios_log` con `enviado_por='mcp'`; cada escritura en `mcp_acciones`.
- Pagos con nota «vía Claude». Lista o total que pueda pasar de 1000 filas: paginar o agregar.
- Repo público: sin secretos, correos ni cifras en código.
- El MCP se despliega a mano en su propio servicio; `mcp/` fuera del build y del `.dockerignore` de la app.

## Review Focus

- Código de autorización reutilizado o vencido → `invalid_grant`, nunca tokens.
- PKCE con `code_verifier` que no corresponde → rechazo.
- Refresco cuando Héctor fue desactivado o salió de la lista → rechazo y sesión borrada.
- Envío con id de vista previa vencido, ya usado o de otra persona → rechazo sin enviar nada.
- Texto libre a una conversación fuera de ventana → rechazo antes de llamar a Chatwoot.

---

### Task 1: Base del paquete y piezas compartidas
- Excluir `mcp` de `tsconfig.json` raíz y añadirlo a `.dockerignore`; vitest raíz incluye `mcp/src/**/*.test.ts`.
- Extraer `splitDeudaConfig` de `lib/actions/deudas.ts` a `lib/utils/deuda-form.ts` como `separarDeudaYConfig` (pura, con test) y usarla desde ambos.
- Migración `20261208_03_mcp_acciones.sql`: tabla `mcp_acciones(id uuid pk, created_at, usuario_id uuid, herramienta text, argumentos jsonb, resultado text, ids text[])`, RLS solo admin (select/insert).

### Task 2: Cifrado y almacén
- `mcp/src/cifrado.ts`: `cifrar(texto, secreto)` / `descifrar(sobre, secreto)` AES-256-GCM, clave por scrypt; test ida y vuelta, sobre alterado → error.
- `mcp/src/almacen.ts`: `crearAlmacen(ruta)` sobre `DatabaseSync`; tablas clientes OAuth, códigos (hash, un uso, 10 min), tokens (hash; acceso 1 h, refresco 30 días, rotación), sesiones Supabase cifradas, vistas previas. Tests con `:memory:`.

### Task 3: Proveedor OAuth y pantalla de conexión
- `mcp/src/oauth.ts`: `crearProveedor(almacen, iniciarSesion)` implementa `OAuthServerProvider`; `authorize` pinta el formulario «Conectar con Inversiones Cordero»; `POST /conectar` valida con `iniciarSesion(email, clave)` y redirige con `code` + `state`.
- Tests: flujo completo con PKCE S256; código usado dos veces; verifier incorrecto; refresco rota el token; refresco tras desactivar → error.

### Task 4: Supabase como el usuario
- `mcp/src/supabase-usuario.ts`: `iniciarSesionCobros(email, clave)` (signInWithPassword + perfil admin/activo + lista) y `clientePara(usuarioId)` con `storage` cifrado en el almacén (supabase-js refresca y guarda la sesión rotada).

### Task 5: Herramientas de cobros
- `mcp/src/cobros/*.ts`: lecturas (buscar clientes, ficha, cuentas con filtros y totales, pagos, recordatorios, resumen de cartera, sorteos/boletos, agentes, plantillas) y escrituras (pago, marcar período, estado/pausa de cuenta, crear/editar/desactivar cliente, crear/editar cuenta, reasignar). Validación con los esquemas Zod de `lib/validations`. Tests de las escrituras con un doble de Supabase: pago lleva «vía Claude» y `registrado_por`; teléfono duplicado devuelve el motivo legible; desactivar con cuentas activas se rechaza; crear cuenta no envía nada.

### Task 6: Chatwoot y WhatsApp
- `mcp/src/chatwoot/api.ts` (fetch con `api_access_token`); `mcp/src/chatwoot/whatsapp.ts`: `prepararEnvio` (resuelve bandeja por nombre o id, conversación/ventana, plantilla aprobada, parámetros por destinatario) y `enviarPreparado(id)`.
- Tests: texto libre fuera de ventana → rechazo; plantilla inexistente o no aprobada → rechazo; id vencido/usado → rechazo; envío registra `envios_log` con `enviado_por='mcp'`.

### Task 7: Servidor, build y despliegue
- `mcp/src/servidor.ts` + `index.ts`; `mcp/build.mjs` (esbuild, alias `@`→raíz); `mcp/Dockerfile` (node:24-alpine, contexto = raíz del repo); `mcp/LEEME.md` con variables y pasos de despliegue manual.
- Prueba local: metadatos OAuth, `/mcp` sin token → 401 con `WWW-Authenticate`, flujo OAuth completo con un `iniciarSesion` falso y `tools/list`.
- El despliegue en Easypanel y el token de Chatwoot de Héctor se hacen con el usuario.
