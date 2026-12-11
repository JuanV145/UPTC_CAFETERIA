<#
.SYNOPSIS
  Levanta Pedidos en modo produccion en este PC y lo publica con un tunel rapido
  de Cloudflare (https://<algo>.trycloudflare.com).

.DESCRIPTION
  1. Revisa .env.  2. Arranca Docker si hace falta.  3. Apaga el entorno de desarrollo.
  4. Levanta orders-db + orders-service (puerto SOLO en 127.0.0.1:8082) y verifica seguridad.
  5. Inicia cloudflared en segundo plano (o reutiliza el que ya corre: la URL no cambia).
  6. Prueba la URL publica, la imprime y la copia al portapapeles.

.PARAMETER NewUrl
  Fuerza un tunel nuevo (URL nueva) aunque ya haya uno corriendo.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\deploy\start-prod-tunnel.ps1
#>
param([switch]$NewUrl)

. (Join-Path $PSScriptRoot 'tunnel-common.ps1')
$checks = [ordered]@{ startedAt = (Get-Date).ToString('s') }

Write-Step '1/6 Revisando .env'
Assert-EnvFile
$secret = Get-EnvValue 'GATEWAY_SHARED_SECRET'
Write-Ok '.env encontrado (esta fuera de Git y fuera de la imagen Docker)'

Write-Step '2/6 Revisando Docker'
Initialize-Docker

Write-Step '3/6 Apagando el entorno de desarrollo (mocks), si estaba encendido'
& docker compose -f docker-compose.yml down | Out-Host
Write-Ok 'Entorno de desarrollo apagado'

Write-Step '4/6 Levantando orders-db y orders-service en modo produccion'
$code = Invoke-Compose @('up', '-d', '--build', 'orders-db', 'orders-service')
if ($code -ne 0) { Stop-WithError 'docker compose up fallo. Revisa el mensaje de arriba.' }

$health = Wait-HttpStatus "$LocalUrl/health" 200 180
$checks.localHealth = $health
if ($health -ne 200) {
    Invoke-Compose @('logs', '--tail', '40', 'orders-service') | Out-Null
    Stop-WithError "El servicio no respondio 200 en $LocalUrl/health (codigo $health)."
}
Write-Ok "GET $LocalUrl/health -> 200"

$noSecretHeaders = @{ 'X-User-ID' = $DemoCustomerId; 'X-User-Role' = 'CUSTOMER' }
$checks.localNoSecret    = Get-HttpStatus "$LocalUrl/api/v1/orders" $noSecretHeaders
$checks.localWrongSecret = Get-HttpStatus "$LocalUrl/api/v1/orders" (Get-GatewayHeaders 'secreto-incorrecto')
$checks.localRealSecret  = Get-HttpStatus "$LocalUrl/api/v1/orders" (Get-GatewayHeaders $secret)
if ($checks.localNoSecret -ne 401)    { Stop-WithError "Sin secreto deberia dar 401 y dio $($checks.localNoSecret)." }
if ($checks.localWrongSecret -ne 401) { Stop-WithError "Con secreto incorrecto deberia dar 401 y dio $($checks.localWrongSecret)." }
if ($checks.localRealSecret -ne 200)  { Stop-WithError "Con el secreto real deberia dar 200 y dio $($checks.localRealSecret)." }
Write-Ok 'Sin X-Gateway-Secret -> 401 | secreto incorrecto -> 401 | secreto real -> 200'

$bind = ((& docker @($ComposeArgs + @('port', 'orders-service', '8082')) 2>$null) -join ' ').Trim()
$dbBind = ((& docker @($ComposeArgs + @('port', 'orders-db', '5432')) 2>$null) -join ' ').Trim()
$checks.serviceBinding = $bind
# Compose prints ":0" (or nothing) when the port is NOT published.
$dbPublished = $dbBind -match ':[1-9]\d*$'
$checks.databaseBinding = $(if ($dbPublished) { $dbBind } else { 'none' })
if ($bind -notmatch '^127\.0\.0\.1:8082$') { Stop-WithError "orders-service deberia publicarse solo en 127.0.0.1:8082 y esta en '$bind'." }
if ($dbPublished) { Stop-WithError "orders-db NO debe publicar puertos y publica '$dbBind'." }
Write-Ok 'Puerto 8082 solo en 127.0.0.1 (nadie del Wi-Fi/LAN entra directo) | orders-db sin puertos publicados'

Write-Step '5/6 Tunel de Cloudflare'
$cf = Install-CloudflaredIfMissing
$proc = Get-TunnelProcess
$url = $null
if ($proc -and $NewUrl) {
    Write-Host "  -NewUrl: cerrando el tunel actual (PID $($proc.Id))..."
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    $proc = $null
}
if ($proc) {
    $url = Get-TunnelUrlFromLog
    if ($url) { Write-Ok "Reutilizando el tunel que ya corre (PID $($proc.Id)); la URL no cambia" }
    else { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue; $proc = $null }
}
if (-not $proc) {
    # Close orphaned quick tunnels to this same port from earlier runs.
    Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like '*127.0.0.1:8082*' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $TunnelLog, $TunnelOutLog -ErrorAction SilentlyContinue
    $p = Start-Process -FilePath $cf -ArgumentList @('tunnel', '--no-autoupdate', '--url', $LocalUrl) `
        -RedirectStandardError $TunnelLog -RedirectStandardOutput $TunnelOutLog -WindowStyle Hidden -PassThru
    Set-Content -LiteralPath $TunnelPidFile -Value $p.Id -Encoding ascii
    Write-Host "  cloudflared iniciado en segundo plano (PID $($p.Id)); esperando la URL..."
    for ($i = 0; $i -lt 45 -and -not $url; $i++) {
        Start-Sleep -Seconds 2
        if ($p.HasExited) { break }
        $url = Get-TunnelUrlFromLog
    }
    if (-not $url) {
        if (Test-Path -LiteralPath $TunnelLog) { Get-Content -LiteralPath $TunnelLog -Tail 20 | Out-Host }
        Stop-WithError 'cloudflared no entrego una URL. Revisa deploy\tunnel.log (si existe %USERPROFILE%\.cloudflared\config.yml, renombralo: impide los tuneles rapidos).'
    }
    Write-Ok "Tunel creado: $url"
}
Set-Content -LiteralPath $TunnelUrlFile -Value $url -Encoding ascii
$checks.publicUrl = $url
$checks.tunnelPid = (Get-TunnelProcess).Id

Write-Step '6/6 Probando la URL publica (el trafico entra por Internet y Cloudflare)'
$checks.publicHealth = Wait-HttpStatus "$url/health" 200 120
$checks.publicNoSecret = Get-HttpStatus "$url/api/v1/orders" $noSecretHeaders
$checks.publicRealSecret = Get-HttpStatus "$url/api/v1/orders" (Get-GatewayHeaders $secret)
$checks.finishedAt = (Get-Date).ToString('s')
$checks | ConvertTo-Json | Set-Content -LiteralPath $CheckFile -Encoding ascii

if ($checks.publicHealth -ne 200) { Write-Warn "La URL publica aun no responde /health (codigo $($checks.publicHealth)). Espera 1 minuto y ejecuta deploy\get-tunnel-url.ps1." }
else { Write-Ok "GET $url/health -> 200" }
if ($checks.publicNoSecret -eq 401) { Write-Ok 'Publico sin secreto -> 401 (protegido)' } else { Write-Warn "Publico sin secreto dio $($checks.publicNoSecret) (se esperaba 401)." }
if ($checks.publicRealSecret -eq 200) { Write-Ok 'Publico con el secreto real -> 200' } else { Write-Warn "Publico con secreto dio $($checks.publicRealSecret) (se esperaba 200)." }

Show-Banner $url
try { Set-Clipboard -Value $url; Write-Host '  (URL copiada al portapapeles)' -ForegroundColor Green } catch { }
