$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
$EnvPath = Join-Path $ProjectRoot ".env"
$SqlPath = Join-Path $ScriptDir "performance-indexes.sql"

if (-not (Test-Path $EnvPath)) { throw ".env bulunamadı: $EnvPath" }
if (-not (Test-Path $SqlPath)) { throw "SQL dosyası bulunamadı: $SqlPath" }

$cfg = @{}
Get-Content -LiteralPath $EnvPath -Encoding UTF8 | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith("#")) { return }
    $idx = $line.IndexOf("=")
    if ($idx -lt 1) { return }
    $key = $line.Substring(0, $idx).Trim()
    $value = $line.Substring($idx + 1).Trim()
    if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
        $value = $value.Substring(1, $value.Length - 2)
    }
    $cfg[$key] = $value
}

$dbUrl = $cfg["SUPABASE_DB_URL"]
$dbUser = $cfg["SUPABASE_DB_USERNAME"]
$dbPassword = $cfg["SUPABASE_DB_PASSWORD"]
if (-not $dbUrl -or -not $dbUser -or -not $dbPassword) {
    throw "Supabase DB bağlantı değişkenlerinden biri .env içinde eksik."
}

if ($dbUrl.StartsWith("jdbc:")) { $dbUrl = $dbUrl.Substring(5) }
$uri = [System.Uri]$dbUrl
$dbHost = $uri.Host
$dbPort = if ($uri.Port -gt 0) { $uri.Port } else { 5432 }
$dbName = $uri.AbsolutePath.TrimStart("/")
if (-not $dbName) { $dbName = "postgres" }

$resolvedSql = (Resolve-Path -LiteralPath $SqlPath).Path
$mountArg = "type=bind,source=$resolvedSql,target=/performance-indexes.sql,readonly"

Write-Host "Performans indexleri uygulanıyor..." -ForegroundColor Cyan

docker run --rm `
    --mount "$mountArg" `
    -e "PGHOST=$dbHost" `
    -e "PGPORT=$dbPort" `
    -e "PGUSER=$dbUser" `
    -e "PGPASSWORD=$dbPassword" `
    -e "PGDATABASE=$dbName" `
    -e "PGSSLMODE=require" `
    postgres:17-alpine `
    psql --set=ON_ERROR_STOP=1 --file=/performance-indexes.sql

if ($LASTEXITCODE -ne 0) { throw "Performans indexleri uygulanamadı." }
Write-Host "Performans indexleri hazır." -ForegroundColor Green
