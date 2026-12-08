# Instala el apartado de cobros en Chatwoot. Idempotente: se puede correr de nuevo.
#   APP_URL=https://<app de cobros> CUENTA_ID=<id> bundle exec rails runner instalar-cobros.rb
#
# 1. DASHBOARD_SCRIPTS: bloque marcado <!-- cobros --> con un cargador que pide
#    /chatwoot-sidebar.js DESPUÉS de window.onload (nunca bloquea la bandeja).
#    Conserva los bloques de las demás cuentas; solo reemplaza el suyo.
# 2. Dashboard App "Cobros" de la cuenta: la pestaña de cada conversación con
#    la ficha de cobros del contacto.
ActiveRecord::Base.logger = nil
app_url = ENV.fetch('APP_URL').sub(%r{/+\z}, '')
abort('APP_URL debe ser https') unless app_url.start_with?('https://')
cuenta = Account.find(Integer(ENV.fetch('CUENTA_ID')))

MARCA = '<!-- cobros -->'
TAG = MARCA + %Q(<script>window.addEventListener('load',function(){setTimeout(function(){var s=document.createElement('script');s.src='#{app_url}/chatwoot-sidebar.js?cuenta=#{cuenta.id}';s.async=true;document.head.appendChild(s);},600);});</script>)
cfg = InstallationConfig.find_or_initialize_by(name: 'DASHBOARD_SCRIPTS')
limpio = cfg.value.to_s.gsub(/#{Regexp.escape(MARCA)}<script>.*?<\/script>\s*/m, '')
cfg.value = [limpio.strip, TAG].reject(&:empty?).join("\n")
cfg.save!
GlobalConfig.clear_cache

app = DashboardApp.find_or_initialize_by(account_id: cuenta.id, title: 'Cobros')
app.user ||= cuenta.administrators.order(:id).first
app.content = [{ 'type' => 'frame', 'url' => "#{app_url}/chatwoot/ficha" }]
app.save!

bloques = cfg.value.scan(/<!-- ([\w-]+) -->/).flatten
puts "cuenta=#{cuenta.id} DASHBOARD_SCRIPTS=#{cfg.value.length} caracteres, bloques=#{bloques.inspect}"
puts "dashboard_app_id=#{app.id} url=#{app.content.first['url']}"
