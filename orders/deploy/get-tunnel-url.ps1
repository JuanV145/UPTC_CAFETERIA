<#
.SYNOPSIS
  Muestra la URL publica actual del tunel y si el servicio responde.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\deploy\get-tunnel-url.ps1
#>
. (Join-Path $PSScriptRoot 'tunnel-common.ps1')

$proc = Get-TunnelProcess
$url = Get-TunnelUrlFromLog

Write-Step 'Estado del tunel'
if ($proc) { Write-Ok "cloudflared corriendo (PID $($proc.Id))" }
else { Write-Warn 'cloudflared NO esta corriendo. Ejecuta deploy\start-prod-tunnel.ps1 (la URL sera nueva).' }

Write-Step 'Estado del servicio'
$local = Get-HttpStatus "$LocalUrl/health"
if ($local -eq 200) { Write-Ok "Local  $LocalUrl/health -> 200" } else { Write-Warn "Local  $LocalUrl/health -> $local (contenedores apagados? ejecuta start-prod-tunnel.ps1)" }

if ($url) {
    $public = Get-HttpStatus "$url/health"
    if ($public -eq 200) { Write-Ok "Publico $url/health -> 200" } else { Write-Warn "Publico $url/health -> $public" }
    if ($proc) {
        Show-Banner $url
        try { Set-Clipboard -Value $url; Write-Host '  (Copiada al portapapeles)' -ForegroundColor Green } catch { }
    } else {
        Write-Host "  Ultima URL conocida (ya no sirve si el tunel esta apagado): $url" -ForegroundColor DarkGray
    }
} else {
    Write-Warn 'No hay URL en deploy\tunnel.log.'
}
