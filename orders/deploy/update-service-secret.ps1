<#
.SYNOPSIS
  Actualiza SERVICE_CLIENT_SECRET (KC_SVC_ORDERS_SECRET del Grupo D) en .env y
  recrea SOLO orders-service. No toca cloudflared: la URL publica no cambia.

.DESCRIPTION
  Antes de guardar, valida el secreto contra Keycloak (client_credentials de svc-orders)
  y comprueba que el token traiga el rol SERVICE. El secreto ni el token se imprimen.

.PARAMETER Secret
  El secreto. Si no lo pasas, se pide por consola sin mostrarlo (recomendado:
  asi no queda en el historial de PowerShell).

.PARAMETER SkipKeycloakCheck
  Guarda el secreto aunque Keycloak no se pueda consultar.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\deploy\update-service-secret.ps1
#>
param([string]$Secret, [switch]$SkipKeycloakCheck)

. (Join-Path $PSScriptRoot 'tunnel-common.ps1')

if (-not $Secret) {
    $secure = Read-Host 'Pega el SERVICE_CLIENT_SECRET (no se mostrara)' -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $Secret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}
$Secret = "$Secret".Trim()
if (-not $Secret -or $Secret -match '\s' -or $Secret -like 'PENDIENTE*') { Stop-WithError 'Secreto vacio o invalido.' }
if (-not (Test-Path -LiteralPath $EnvFile)) { Stop-WithError "No existe $EnvFile." }

Write-Step '1/4 Validando el secreto con Keycloak'
if ($SkipKeycloakCheck) {
    Write-Warn 'Validacion omitida (-SkipKeycloakCheck).'
} else {
    $tokenUrl = Get-EnvValue 'KEYCLOAK_TOKEN_URL'
    $clientId = Get-EnvValue 'SERVICE_CLIENT_ID'
    try {
        $resp = Invoke-RestMethod -Method Post -Uri $tokenUrl -TimeoutSec 15 -ErrorAction Stop `
            -Body @{ grant_type = 'client_credentials'; client_id = $clientId; client_secret = $Secret }
    } catch {
        $status = 0
        if ($_.Exception.Response) { try { $status = [int]$_.Exception.Response.StatusCode } catch { } }
        if ($status -in 400, 401) { Stop-WithError "Keycloak rechazo el secreto de $clientId (HTTP $status). No cambie nada." }
        Stop-WithError "No pude consultar Keycloak ($($_.Exception.Message)). Reintenta, o usa -SkipKeycloakCheck."
    }
    $payload = $resp.access_token.Split('.')[1].Replace('-', '+').Replace('_', '/')
    switch ($payload.Length % 4) { 2 { $payload += '==' } 3 { $payload += '=' } }
    $claims = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
    $roles = @($claims.roles) + @($claims.realm_access.roles) | Where-Object { $_ } | Select-Object -Unique
    if ($roles -notcontains 'SERVICE') { Stop-WithError "El token de $clientId no trae el rol SERVICE (roles: $($roles -join ', ')). Avisale al Grupo D." }
    Write-Ok "Keycloak acepto el secreto: azp=$($claims.azp), roles=$($roles -join ',')"
}

Write-Step '2/4 Guardando el secreto en .env (solo esa linea)'
$procBefore = Get-TunnelProcess
$urlBefore = Get-TunnelUrlFromLog
$lines = [IO.File]::ReadAllLines($EnvFile)
$found = $false
for ($i = 0; $i -lt $lines.Length; $i++) {
    if ($lines[$i] -match '^\s*SERVICE_CLIENT_SECRET\s*=') { $lines[$i] = "SERVICE_CLIENT_SECRET=$Secret"; $found = $true }
}
if (-not $found) { $lines += "SERVICE_CLIENT_SECRET=$Secret" }
[IO.File]::WriteAllLines($EnvFile, $lines, (New-Object Text.UTF8Encoding($false)))
Write-Ok '.env actualizado'

Write-Step '3/4 Recreando solo orders-service (cloudflared y orders-db siguen igual)'
Initialize-Docker
$code = Invoke-Compose @('up', '-d', '--no-deps', '--force-recreate', 'orders-service')
if ($code -ne 0) { Stop-WithError 'docker compose fallo al recrear orders-service.' }
$health = Wait-HttpStatus "$LocalUrl/health" 200 120
if ($health -ne 200) { Stop-WithError "orders-service no responde 200 tras recrearse (codigo $health)." }
Write-Ok "Local $LocalUrl/health -> 200"

Write-Step '4/4 Verificando que la URL publica no cambio'
$procAfter = Get-TunnelProcess
$urlAfter = Get-TunnelUrlFromLog
if (-not $procAfter) { Stop-WithError 'cloudflared no esta corriendo. Ejecuta deploy\start-prod-tunnel.ps1 (la URL sera nueva).' }
if ($procBefore -and $procBefore.Id -ne $procAfter.Id) { Write-Warn 'El proceso de cloudflared cambio.' }
if ($urlBefore -ne $urlAfter) { Write-Warn "La URL cambio: antes $urlBefore, ahora $urlAfter. Avisale al Grupo D." }
else { Write-Ok "Misma URL: $urlAfter" }
$public = Wait-HttpStatus "$urlAfter/health" 200 60
if ($public -eq 200) { Write-Ok "Publico $urlAfter/health -> 200" } else { Write-Warn "Publico $urlAfter/health -> $public" }
Show-Banner $urlAfter
