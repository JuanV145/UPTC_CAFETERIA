# Shared helpers for the Cloudflare quick tunnel scripts (dot-sourced, not run directly).
# ASCII only on purpose: Windows PowerShell 5.1 misreads UTF-8 files without BOM.

$ErrorActionPreference = 'Continue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

$script:OrdersDir     = Split-Path -Parent $PSScriptRoot
$script:RuntimeDir    = Join-Path $PSScriptRoot 'runtime'
$script:TunnelLog     = Join-Path $PSScriptRoot 'tunnel.log'
$script:TunnelOutLog  = Join-Path $script:RuntimeDir 'tunnel.out.log'
$script:TunnelPidFile = Join-Path $script:RuntimeDir 'tunnel.pid'
$script:TunnelUrlFile = Join-Path $script:RuntimeDir 'tunnel-url.txt'
$script:CheckFile     = Join-Path $script:RuntimeDir 'last-check.json'
$script:EnvFile       = Join-Path $script:OrdersDir '.env'
$script:LocalUrl      = 'http://127.0.0.1:8082'
$script:ComposeArgs   = @('compose', '-f', 'docker-compose.prod.yml', '-f', 'docker-compose.quicktunnel.yml', '--env-file', '.env')
# Seed demo customer: GET /api/v1/orders returns its 6 demo orders.
$script:DemoCustomerId = '00000000-0000-0000-0000-00000000c0de'
$script:UrlPattern    = 'https://(?!api\.)[a-z0-9-]+\.trycloudflare\.com'

New-Item -ItemType Directory -Force -Path $script:RuntimeDir | Out-Null
Set-Location -LiteralPath $script:OrdersDir

function Write-Step([string]$m) { Write-Host ''; Write-Host "==> $m" -ForegroundColor Cyan }
function Write-Ok([string]$m)   { Write-Host "  [OK]   $m" -ForegroundColor Green }
function Write-Warn([string]$m) { Write-Host "  [AVISO] $m" -ForegroundColor Yellow }
function Stop-WithError([string]$m) { Write-Host "  [ERROR] $m" -ForegroundColor Red; exit 1 }

function Get-EnvValue([string]$Name) {
    if (-not (Test-Path -LiteralPath $script:EnvFile)) { return $null }
    $line = Get-Content -LiteralPath $script:EnvFile | Where-Object { $_ -match "^\s*$Name\s*=" } | Select-Object -First 1
    if (-not $line) { return $null }
    return ($line -split '=', 2)[1].Trim()
}

function Assert-EnvFile {
    if (-not (Test-Path -LiteralPath $script:EnvFile)) {
        Stop-WithError "No existe $($script:EnvFile). Copia .env.example a .env y completa los valores."
    }
    $gw = Get-EnvValue 'GATEWAY_SHARED_SECRET'
    if (-not $gw -or $gw -eq 'CHANGE_ME') { Stop-WithError 'GATEWAY_SHARED_SECRET no esta configurado en .env.' }
    $pg = Get-EnvValue 'POSTGRES_PASSWORD'
    if (-not $pg -or $pg -eq 'CHANGE_ME') { Stop-WithError 'POSTGRES_PASSWORD no esta configurado en .env.' }
    $svc = Get-EnvValue 'SERVICE_CLIENT_SECRET'
    if (-not $svc -or $svc -like 'PENDIENTE*' -or $svc -eq 'CHANGE_ME') {
        Write-Warn 'SERVICE_CLIENT_SECRET no esta configurado: crear y pagar pedidos fallara (503). Configuralo con deploy\update-service-secret.ps1.'
    }
}

# Returns the HTTP status code (0 = no response). Never throws.
function Get-HttpStatus([string]$Url, [hashtable]$Headers = @{}) {
    try {
        $r = Invoke-WebRequest -Uri $Url -Headers $Headers -UseBasicParsing -TimeoutSec 15 -Method Get -ErrorAction Stop
        return [int]$r.StatusCode
    } catch {
        $resp = $_.Exception.Response
        if ($null -ne $resp) { try { return [int]$resp.StatusCode } catch { return 0 } }
        return 0
    }
}

function Wait-HttpStatus([string]$Url, [int]$Expected, [int]$Seconds, [hashtable]$Headers = @{}) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    do {
        $code = Get-HttpStatus $Url $Headers
        if ($code -eq $Expected) { return $code }
        Start-Sleep -Seconds 3
    } while ((Get-Date) -lt $deadline)
    return $code
}

function Test-Docker {
    & docker info *> $null
    return ($LASTEXITCODE -eq 0)
}

function Initialize-Docker {
    if (Test-Docker) { Write-Ok 'Docker esta corriendo'; return }
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\Docker Desktop.exe'),
        (Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe')
    )
    # Derive it from docker.exe (<install>\resources\bin\docker.exe) for any other install folder.
    $cli = Get-Command docker -ErrorAction SilentlyContinue
    if ($cli) { $candidates += (Join-Path (Split-Path (Split-Path (Split-Path $cli.Source))) 'Docker Desktop.exe') }
    $dd = $candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
    if (-not $dd) { Stop-WithError 'No encontre Docker Desktop. Abrelo manualmente y vuelve a ejecutar el script.' }
    Write-Host '  Iniciando Docker Desktop (puede tardar 1-3 minutos)...'
    Start-Process -FilePath $dd | Out-Null
    for ($i = 0; $i -lt 90; $i++) {
        Start-Sleep -Seconds 2
        if (Test-Docker) { Write-Ok 'Docker esta corriendo'; return }
    }
    Stop-WithError 'Docker no arranco en 3 minutos. Abre Docker Desktop, espera a que diga "running" y repite.'
}

function Invoke-Compose([string[]]$Arguments) {
    # Out-Host: docker's output goes to the screen, not into this function's return value.
    & docker @($script:ComposeArgs + $Arguments) | Out-Host
    return $LASTEXITCODE
}

function Find-Cloudflared {
    $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'cloudflared\cloudflared.exe'),
        (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\cloudflared.exe'),
        (Join-Path $env:ProgramFiles 'cloudflared\cloudflared.exe')
    )
    if (${env:ProgramFiles(x86)}) { $candidates += (Join-Path ${env:ProgramFiles(x86)} 'cloudflared\cloudflared.exe') }
    foreach ($c in $candidates) { if ($c -and (Test-Path -LiteralPath $c)) { return $c } }
    return $null
}

function Install-CloudflaredIfMissing {
    $cf = Find-Cloudflared
    if ($cf) { Write-Ok "cloudflared encontrado: $cf"; return $cf }
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Host '  Instalando cloudflared con winget (paquete oficial Cloudflare.cloudflared)...'
        & winget install --id Cloudflare.cloudflared -e --accept-package-agreements --accept-source-agreements --silent | Out-Host
        $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
        $cf = Find-Cloudflared
    }
    if (-not $cf) {
        Write-Host '  winget no disponible o fallo: descargando el binario oficial desde GitHub (cloudflare/cloudflared)...'
        $dir = Join-Path $env:LOCALAPPDATA 'cloudflared'
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        $cf = Join-Path $dir 'cloudflared.exe'
        try {
            Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile $cf -ErrorAction Stop
        } catch { Stop-WithError "No pude descargar cloudflared: $($_.Exception.Message)" }
    }
    if (-not (Test-Path -LiteralPath $cf)) { Stop-WithError 'No pude instalar cloudflared.' }
    Write-Ok "cloudflared instalado: $cf"
    return $cf
}

function Get-TunnelProcess {
    if (-not (Test-Path -LiteralPath $script:TunnelPidFile)) { return $null }
    $id = Get-Content -LiteralPath $script:TunnelPidFile -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $id) { return $null }
    $p = Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue
    if ($p -and $p.ProcessName -like 'cloudflared*') { return $p }
    return $null
}

function Get-TunnelUrlFromLog {
    foreach ($f in @($script:TunnelLog, $script:TunnelOutLog)) {
        if (Test-Path -LiteralPath $f) {
            $m = Select-String -LiteralPath $f -Pattern $script:UrlPattern -AllMatches -ErrorAction SilentlyContinue | Select-Object -Last 1
            if ($m) { return $m.Matches[$m.Matches.Count - 1].Value }
        }
    }
    return $null
}

function Get-GatewayHeaders([string]$Secret) {
    return @{ 'X-Gateway-Secret' = $Secret; 'X-User-ID' = $script:DemoCustomerId; 'X-User-Role' = 'CUSTOMER' }
}

function Show-Banner([string]$Url) {
    $line = '=' * ([Math]::Max(60, $Url.Length + 8))
    Write-Host ''
    Write-Host $line -ForegroundColor Green
    Write-Host '   URL PUBLICA DEL SERVICIO DE PEDIDOS (ORDERS_UPSTREAM):' -ForegroundColor Green
    Write-Host ''
    Write-Host "   $Url" -ForegroundColor White -BackgroundColor DarkGreen
    Write-Host ''
    Write-Host $line -ForegroundColor Green
}

