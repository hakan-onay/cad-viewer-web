param(
    [Parameter(Mandatory = $true)] [string] $BaseUrl,
    [Parameter(Mandatory = $true)] [string] $ReportDirectory,
    [switch] $AllowActiveProbes
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$reportPath = [System.IO.Path]::GetFullPath($ReportDirectory)
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("cad-viewer-tls-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $reportPath -Force | Out-Null
New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null

function Invoke-CurlProbe([string] $Url, [string[]] $AdditionalArguments = @()) {
    $id = [Guid]::NewGuid().ToString('N')
    $headers = Join-Path $tempRoot "$id.headers"
    $body = Join-Path $tempRoot "$id.body"
    $arguments = @('--silent', '--show-error', '--connect-timeout', '15', '--max-time', '30',
        '--output', $body, '--dump-header', $headers, '--write-out', '%{http_code}')
    $arguments += $AdditionalArguments
    $arguments += $Url
    $statusOutput = & curl.exe @arguments
    $exitCode = $LASTEXITCODE
    $statusText = (($statusOutput | Out-String).Trim())
    return [PSCustomObject]@{
        ExitCode = $exitCode
        Status = if ($statusText -match '^\d{3}$') { [int] $statusText } else { 0 }
        Headers = if (Test-Path $headers) { Get-Content $headers -Raw } else { '' }
        Body = if (Test-Path $body) { Get-Content $body -Raw } else { '' }
    }
}

function Test-Header([string] $Headers, [string] $Name, [string] $RequiredPattern = '.+') {
    return $Headers -match ("(?im)^" + [regex]::Escape($Name) + ":\s*" + $RequiredPattern + "\s*$")
}

try {
    Get-Command curl.exe -ErrorAction Stop | Out-Null
    $uri = [Uri] $BaseUrl
    if ($uri.Scheme -ne 'https') { throw 'Yayin ortami denetimi icin HTTPS adresi verilmelidir.' }
    $normalizedUrl = $uri.GetLeftPart([System.UriPartial]::Authority) + $uri.AbsolutePath.TrimEnd('/') + '/'

    $https = Invoke-CurlProbe $normalizedUrl
    if ($https.ExitCode -ne 0 -or $https.Status -lt 200 -or $https.Status -ge 500) {
        throw "HTTPS yayin adresine ulasilamadi (curl=$($https.ExitCode), HTTP=$($https.Status))."
    }

    $checks = @(
        [PSCustomObject]@{ name = 'HSTS'; pass = (Test-Header $https.Headers 'Strict-Transport-Security' '.*max-age=(31536000|[3-9][0-9]{7,}).*'); required = $true },
        [PSCustomObject]@{ name = 'Content-Security-Policy'; pass = (Test-Header $https.Headers 'Content-Security-Policy'); required = $true },
        [PSCustomObject]@{ name = 'X-Content-Type-Options'; pass = (Test-Header $https.Headers 'X-Content-Type-Options' 'nosniff'); required = $true },
        [PSCustomObject]@{ name = 'Clickjacking protection'; pass = ((Test-Header $https.Headers 'X-Frame-Options' '(DENY|SAMEORIGIN)') -or (Test-Header $https.Headers 'Content-Security-Policy' '.*frame-ancestors.*')); required = $true },
        [PSCustomObject]@{ name = 'Referrer-Policy'; pass = (Test-Header $https.Headers 'Referrer-Policy'); required = $true },
        [PSCustomObject]@{ name = 'Permissions-Policy'; pass = (Test-Header $https.Headers 'Permissions-Policy'); required = $true },
        [PSCustomObject]@{ name = 'Cross-Origin-Opener-Policy'; pass = (Test-Header $https.Headers 'Cross-Origin-Opener-Policy'); required = $false },
        [PSCustomObject]@{ name = 'Cross-Origin-Resource-Policy'; pass = (Test-Header $https.Headers 'Cross-Origin-Resource-Policy'); required = $false }
    )

    $httpBuilder = New-Object System.UriBuilder($uri)
    $httpBuilder.Scheme = 'http'
    $httpBuilder.Port = -1
    $http = Invoke-CurlProbe $httpBuilder.Uri.AbsoluteUri @('--max-redirs', '0')
    $redirectsToHttps = $http.Status -in @(301, 302, 307, 308) -and
        $http.Headers -match '(?im)^Location:\s*https://'
    $checks += [PSCustomObject]@{ name = 'HTTP to HTTPS redirect'; pass = $redirectsToHttps; required = $true }

    $tls12 = Invoke-CurlProbe $normalizedUrl @('--tlsv1.2', '--tls-max', '1.2')
    $checks += [PSCustomObject]@{ name = 'TLS 1.2 accepted'; pass = ($tls12.ExitCode -eq 0 -and $tls12.Status -gt 0); required = $true }
    $tls10 = Invoke-CurlProbe $normalizedUrl @('--tlsv1.0', '--tls-max', '1.0')
    $checks += [PSCustomObject]@{ name = 'TLS 1.0 rejected'; pass = ($tls10.ExitCode -ne 0); required = $true }

    $wafPatterns = @('(?im)^CF-RAY:', '(?im)^X-Sucuri-ID:', '(?im)^X-Azure-Ref:',
        '(?im)^X-Amzn-Waf-Action:', '(?im)^Server:\s*(cloudflare|AkamaiGHost)')
    $wafFingerprint = $false
    foreach ($pattern in $wafPatterns) {
        if ($https.Headers -match $pattern) { $wafFingerprint = $true; break }
    }

    $activeResults = @()
    if ($AllowActiveProbes) {
        Write-Host 'Yalnizca yetkili yayin adresine dusuk etkili WAF problari gonderiliyor...' -ForegroundColor Yellow
        $probeUrls = @(
            ($normalizedUrl + '?cad_security_probe=%3Cscript%3Ealert(1)%3C%2Fscript%3E'),
            ($normalizedUrl + '?cad_security_probe=%27%20OR%201%3D1--'),
            ($normalizedUrl + 'api/projects/%2e%2e/%2e%2e/etc/passwd')
        )
        foreach ($probeUrl in $probeUrls) {
            $probe = Invoke-CurlProbe $probeUrl @('--header', 'X-CAD-Security-Probe: authorized-release-check')
            $safeBehavior = $probe.Status -ne 500 -and $probe.Body -notmatch '(?i)(stacktrace|java\.lang\.|org\.springframework\.|/etc/passwd|root:x:0:0)'
            $activeResults += [PSCustomObject]@{ url = $probeUrl; httpStatus = $probe.Status; safeBehavior = $safeBehavior }
        }
        $checks += [PSCustomObject]@{ name = 'Active probe safe handling'; pass = -not ($activeResults.safeBehavior -contains $false); required = $true }
    }

    $requiredFailures = @($checks | Where-Object { $_.required -and -not $_.pass })
    $result = [PSCustomObject]@{
        generatedAtUtc = [DateTime]::UtcNow.ToString('o')
        target = $normalizedUrl
        httpsStatus = $https.Status
        checks = $checks
        wafFingerprintDetected = $wafFingerprint
        wafAssessment = if ($wafFingerprint) { 'EDGE_FINGERPRINT_DETECTED_REVIEW_CONFIGURATION' } else { 'MANUAL_CONFIGURATION_EVIDENCE_REQUIRED' }
        activeProbesExecuted = [bool] $AllowActiveProbes
        activeProbeResults = $activeResults
        status = if ($requiredFailures.Count -eq 0) { 'PASS_WITH_WAF_MANUAL_REVIEW' } else { 'FAIL' }
    }
    $result | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $reportPath 'tls-waf-result.json') -Encoding UTF8

    foreach ($check in $checks) {
        $label = if ($check.pass) { 'PASS' } elseif ($check.required) { 'FAIL' } else { 'WARN' }
        Write-Host "[$label] $($check.name)"
    }
    Write-Host '[MANUAL] WAF varligi bir response header ile kanitlanamaz; saglayici kurali ve olay kaydi incelenmelidir.' -ForegroundColor Yellow
    if ($requiredFailures.Count -gt 0) {
        throw "TLS/header kontrolunde $($requiredFailures.Count) zorunlu kontrol basarisiz."
    }
}
finally {
    if (Test-Path $tempRoot) { Remove-Item $tempRoot -Recurse -Force }
}
