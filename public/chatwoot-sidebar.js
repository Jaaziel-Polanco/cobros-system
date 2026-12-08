/* Cobros · ítem "Cuentas por Cobrar" en el menú lateral de Chatwoot.
 * Se carga en todo el panel de Chatwoot (DASHBOARD_SCRIPTS) y solo actúa en la
 * cuenta indicada (?cuenta=<id>); sin ese parámetro no hace nada.
 * El ítem solo aparece si el agente tiene usuario en cobros; la app abre su
 * sesión con la de Chatwoot (puente cobros:hola → cobros:puente). */
(function () {
  'use strict';
  var script = document.currentScript;
  var src = new URL(script ? script.src : location.href);
  var CUENTA = src.searchParams.get('cuenta') || '';
  if (!CUENTA) return;
  var ORIGEN_APP = src.origin;
  var estado = { acceso: null, abierto: false, item: null, capa: null, iframe: null };

  function cuentaActual() { var m = location.pathname.match(/\/app\/accounts\/(\d+)/); return m ? m[1] : null; }
  function sesion() {
    var c = document.cookie.split('; ').find(function (x) { return x.indexOf('cw_d_session_info=') === 0; });
    if (!c) return null;
    try { return JSON.parse(decodeURIComponent(c.split('=').slice(1).join('='))); } catch (e) { return null; }
  }
  function sesionMinima() {
    var s = sesion();
    if (!s || !s['access-token'] || !s.client || !s.uid) return null;
    return { 'access-token': s['access-token'], client: s.client, uid: s.uid, expiry: s.expiry, 'token-type': s['token-type'] || 'Bearer' };
  }

  // ¿Tiene este agente usuario en cobros? Una vez por carga de página.
  function tieneAcceso() {
    if (estado.acceso) return estado.acceso;
    var s = sesionMinima();
    if (!s) return Promise.resolve(false);
    estado.acceso = fetch(ORIGEN_APP + '/api/chatwoot/acceso', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sesion: s }),
    }).then(function (r) {
      // Solo un "no" de verdad se recuerda; un error o un 429 se vuelve a preguntar.
      if (!r.ok) throw new Error('acceso ' + r.status);
      return r.json();
    }).then(function (d) { return d && d.acceso === true; })
      .catch(function () { estado.acceso = null; return false; });
    return estado.acceso;
  }

  var ICONO = '<svg viewBox="0 0 24 24" class="size-4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/></svg>';
  var CLASE_BASE = 'flex items-center gap-2 px-1.5 py-1 rounded-lg h-8 min-w-0 w-full ';
  var CLASE_INACTIVO = 'text-n-slate-11 hover:bg-n-alpha-2';
  var CLASE_ACTIVO = 'text-n-slate-12 bg-n-alpha-2 font-medium';

  function crearItem() {
    var li = document.createElement('li');
    li.className = 'grid gap-1 text-sm cursor-pointer select-none min-w-0';
    li.setAttribute('data-cobros', '1');
    li.innerHTML = '<a href="#" role="button" title="Cuentas por cobrar: clientes, cuentas, pagos y recordatorios" class="' + CLASE_BASE + CLASE_INACTIVO + '">' +
      '<div class="relative flex items-center gap-2" style="color:#10B981">' + ICONO + '</div>' +
      '<div class="flex items-center gap-1.5 flex-grow justify-between min-w-0 flex-1"><span class="truncate text-body-main">Cuentas por Cobrar</span></div></a>';
    li.querySelector('a').addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); estado.abierto ? cerrar() : abrir('/dashboard'); });
    return li;
  }

  function insertar() {
    if (cuentaActual() !== CUENTA) { if (estado.item) estado.item.remove(); cerrar(); return; }
    var ul = document.querySelector('aside nav ul');
    if (!ul) return;
    if (estado.item && ul.contains(estado.item)) return;
    tieneAcceso().then(function (ok) {
      if (!ok || cuentaActual() !== CUENTA) return;
      var ulAhora = document.querySelector('aside nav ul');
      if (!ulAhora) return;
      estado.item = estado.item || crearItem();
      if (!ulAhora.contains(estado.item)) ulAhora.insertBefore(estado.item, ulAhora.firstChild);
      pintarActivo();
    });
  }

  function pintarActivo() {
    if (!estado.item) return;
    estado.item.querySelector('a').className = CLASE_BASE + (estado.abierto ? CLASE_ACTIVO : CLASE_INACTIVO);
  }

  function posicionar() {
    if (!estado.capa) return;
    var aside = document.querySelector('aside');
    var r = aside ? aside.getBoundingClientRect() : { right: 0 };
    estado.capa.style.left = (window.innerWidth >= 768 && r.right > 0 ? r.right : 0) + 'px';
  }

  function rutaSegura(ruta) {
    // Igual que destinoSeguro (lib/chatwoot/puente.ts): sin control, espacios ni "\".
    return typeof ruta === 'string' && ruta.charAt(0) === '/' && ruta.charAt(1) !== '/' && !/[\x00-\x20\x7f\\]/.test(ruta) ? ruta : '/dashboard';
  }

  function abrir(ruta) {
    var url = ORIGEN_APP + '/chatwoot/entrar?destino=' + encodeURIComponent(rutaSegura(ruta));
    if (!estado.capa) {
      var capa = document.createElement('div');
      capa.setAttribute('data-cobros-capa', '1');
      capa.style.cssText = 'position:fixed;top:0;right:0;bottom:0;z-index:35;background:#0a0a0a;box-shadow:-1px 0 0 rgba(0,0,0,.2);';
      var f = document.createElement('iframe');
      f.title = 'Cuentas por Cobrar';
      f.style.cssText = 'width:100%;height:100%;border:0;display:block';
      f.allow = 'clipboard-write';
      f.src = url;
      capa.appendChild(f);
      document.body.appendChild(capa);
      estado.capa = capa; estado.iframe = f;
    } else if (ruta) {
      estado.iframe.src = url;
    }
    estado.capa.style.display = 'block';
    estado.abierto = true;
    posicionar(); pintarActivo();
  }

  function cerrar() {
    if (estado.capa) estado.capa.style.display = 'none';
    estado.abierto = false; pintarActivo();
  }

  // Cualquier otro clic del menú cierra la capa.
  document.addEventListener('click', function (e) {
    if (!estado.abierto) return;
    var aside = document.querySelector('aside');
    if (aside && aside.contains(e.target) && !(estado.item && estado.item.contains(e.target))) cerrar();
  }, true);

  // Puente con la app (capa grande y pestaña "Cobros" de la conversación).
  window.addEventListener('message', function (e) {
    if (e.origin !== ORIGEN_APP || !e.data || typeof e.data !== 'object') return;
    if (e.data.tipo === 'cobros:hola' && e.source) {
      var s = sesionMinima();
      if (s) e.source.postMessage({ tipo: 'cobros:puente', sesion: s }, ORIGEN_APP);
    }
    if (e.data.tipo === 'cobros:abrir-app') abrir(e.data.ruta);
    if (e.data.tipo === 'cobros:abrir' && e.data.url) {
      var destino;
      try { destino = new URL(e.data.url, location.origin); } catch (_) { return; }
      if (destino.protocol !== 'https:' && destino.protocol !== 'http:') return; // nunca javascript:, data:, etc.
      cerrar();
      if (destino.origin === location.origin) {
        history.pushState({}, '', destino.pathname + destino.search);
        window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      } else location.href = destino.href;
    }
  });

  ['pushState', 'replaceState'].forEach(function (m) {
    var orig = history[m];
    history[m] = function () { var r = orig.apply(this, arguments); setTimeout(insertar, 0); return r; };
  });
  window.addEventListener('popstate', function () { setTimeout(insertar, 0); });
  window.addEventListener('resize', posicionar);
  var pendiente = false;
  new MutationObserver(function () {
    if (pendiente) return; pendiente = true;
    requestAnimationFrame(function () { pendiente = false; insertar(); posicionar(); });
  }).observe(document.documentElement, { childList: true, subtree: true });
  insertar();
})();
