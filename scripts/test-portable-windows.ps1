param([Parameter(Mandatory)][string]$ArtifactDirectory)

# Run only on a disposable Windows x64 runner after installing the reviewed toolchain.
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or -not [Environment]::Is64BitProcess) { throw 'Windows x64 and PowerShell 7 are required.' }

$staging = Join-Path ([IO.Path]::GetTempPath()) ('Ohmnia CI ' + [Guid]::NewGuid().ToString('N'))
$proc = $null
$occupant = $null
$certificate = $null
$rsa = $null
$oldExternal = $env:OHMNIA_E2E_EXTERNAL
$oldPort = $env:OHMNIA_E2E_PORT
$system = [Environment]::SystemDirectory
$windowsPowerShell = Join-Path $system 'WindowsPowerShell\v1.0\powershell.exe'

function Start-Portable([string]$Zip, [string]$Pin) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $windowsPowerShell
    $info.UseShellExecute = $false
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.EnvironmentVariables['PATH'] = $system
    $info.EnvironmentVariables['NODE_OPTIONS'] = '--this-option-must-not-be-inherited'
    foreach ($arg in @('-NoProfile','-NonInteractive','-File',$launcher,'-Package',$Zip,
        '-ReleaseManifest',$manifestPath,'-ReleaseSignature',$sigPath,'-SignerCertSha256',$Pin,
        '-Port',[string]$port,'-NoBrowser')) { $info.ArgumentList.Add($arg) }
    return [Diagnostics.Process]::Start($info)
}

function Assert-Rejected([string]$Zip, [string]$Pin, [string]$Reason) {
    $attempt = Start-Portable $Zip $Pin
    try {
        $stdout = $attempt.StandardOutput.ReadToEndAsync()
        $stderr = $attempt.StandardError.ReadToEndAsync()
        if (-not $attempt.WaitForExit(60000)) { throw 'A rejected launch did not terminate.' }
        if ($attempt.ExitCode -eq 0 -or $stdout.GetAwaiter().GetResult() -match 'Ohmnia available' -or
            $stderr.GetAwaiter().GetResult() -notmatch [regex]::Escape($Reason)) {
            throw ('Unexpected rejection result: ' + $stderr.GetAwaiter().GetResult())
        }
        Write-Output "Rejected as expected ($Reason)"
    } finally {
        if (-not $attempt.HasExited) { $attempt.Kill($true); $attempt.WaitForExit() }
        $attempt.Dispose()
    }
}

Push-Location (Join-Path $PSScriptRoot '..')
try {
    $null = [IO.Directory]::CreateDirectory($staging)
    $runtime = Get-Content -Raw (Join-Path $PSScriptRoot 'node-runtime.json') | ConvertFrom-Json
    if ($runtime.version -notmatch '^24\.\d+\.\d+$' -or $runtime.target -cne 'win-x64' -or
        $runtime.releaseKeyFingerprint -cnotmatch '^[A-F0-9]{40}$') { throw 'Unexpected runtime pin.' }
    $base = "https://nodejs.org/dist/v$($runtime.version)"
    $nodeZip = "node-v$($runtime.version)-win-x64.zip"
    foreach ($file in @($nodeZip,'SHASUMS256.txt','SHASUMS256.txt.sig')) {
        Invoke-WebRequest -Uri "$base/$file" -OutFile (Join-Path $staging $file)
    }
    $key = Join-Path $staging 'node-release-key.asc'
    $keyBase = 'https://raw.githubusercontent.com/nodejs/release-keys/main/keys'
    Invoke-WebRequest -Uri "$keyBase/$($runtime.releaseKeyFingerprint).asc" -OutFile $key
    # Use the known MSYS pair from the same Git for Windows installation.
    $gitTools = Join-Path $env:ProgramFiles 'Git/usr/bin'
    $gpg = Join-Path $gitTools 'gpg.exe'
    $cygpath = Join-Path $gitTools 'cygpath.exe'
    foreach ($tool in @($gpg,$cygpath)) {
        if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { throw 'The hosted runner needs Git for Windows GnuPG and cygpath.' }
    }
    $out = Join-Path $staging 'release'
    npm run package:portable -- --node-zip (Join-Path $staging $nodeZip) --shasums (Join-Path $staging 'SHASUMS256.txt') --signature (Join-Path $staging 'SHASUMS256.txt.sig') --node-release-key $key --gpg $gpg --gpg-cygpath $cygpath --out $out
    if ($LASTEXITCODE -ne 0) { throw 'Packaging failed.' }

    $launcher = Join-Path $out 'Iniciar-Ohmnia.ps1'
    $manifestPath = Join-Path $out 'release-manifest.json'
    $manifestBytes = [IO.File]::ReadAllBytes($manifestPath)
    $manifest = [Text.Encoding]::UTF8.GetString($manifestBytes) | ConvertFrom-Json
    $zip = Join-Path $out $manifest.package
    if ((Get-FileHash -LiteralPath $zip).Hash -ine $manifest.sha256 -or
        (Get-FileHash -LiteralPath $launcher).Hash -ine $manifest.launcherSha256) {
        throw 'Package or launcher digest mismatch.'
    }

    $archive = [IO.Compression.ZipFile]::OpenRead($zip)
    try {
        $nodeName = [IO.Path]::GetFileNameWithoutExtension($zip) + '/runtime/node.exe'
        $checkedNode = Join-Path $staging 'checked-node.exe'
        [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($nodeName), $checkedNode)
    } finally { $archive.Dispose() }
    $signature = Get-AuthenticodeSignature -LiteralPath $checkedNode
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -cne $runtime.publisher) {
        throw 'Unexpected upstream Authenticode status or publisher.'
    }


    Write-Output 'Upstream Node Authenticode signer verified.'
    $probeRoot = Join-Path $staging 'permission-probe'
    $probeApp = Join-Path $probeRoot 'app'
    $probeServer = Join-Path $probeRoot 'server'
    $null = [IO.Directory]::CreateDirectory($probeApp)
    $null = [IO.Directory]::CreateDirectory($probeServer)
    $probe = Join-Path $probeServer 'probe.mjs'
    $inside = Join-Path $probeApp 'inside.txt'
    $outside = Join-Path $probeRoot 'outside.txt'
    [IO.File]::WriteAllText($inside, 'inside')
    [IO.File]::WriteAllText($outside, 'outside')
    [IO.File]::WriteAllText($probe, @'
import assert from 'node:assert/strict';
import fs from 'node:fs';
const [allowed, outside] = process.argv.slice(2);
assert.equal(fs.readFileSync(allowed, 'utf8'), 'inside');
assert.throws(() => fs.readFileSync(outside), { code: 'ERR_ACCESS_DENIED' });
assert.throws(() => fs.writeFileSync(allowed, 'changed'), { code: 'ERR_ACCESS_DENIED' });
for (const scope of ['child', 'worker', 'addons', 'wasi']) assert.equal(process.permission.has(scope), false, scope);

'@)
    & $checkedNode --permission "--allow-fs-read=$probeApp" "--allow-fs-read=$probeServer" $probe $inside $outside
    if ($LASTEXITCODE -ne 0) { throw 'Portable Node permission probe failed.' }

    Write-Output 'Portable Node permission probe passed.'

    # A second build removes dist. Compare packages with the same runtime and tar executable.
    $repeated = Join-Path $staging 'repeat'
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Independent rebuild failed.' }
    npm run package:portable -- --node-zip (Join-Path $staging $nodeZip) --shasums (Join-Path $staging 'SHASUMS256.txt') --signature (Join-Path $staging 'SHASUMS256.txt.sig') --node-release-key $key --gpg $gpg --gpg-cygpath $cygpath --out $repeated
    if ($LASTEXITCODE -ne 0) { throw 'Repeated packaging failed.' }
    foreach ($name in @($manifest.package, ($manifest.package + '.sha256'), 'Iniciar-Ohmnia.ps1', 'release-manifest.json')) {
        if ((Get-FileHash -LiteralPath (Join-Path $out $name)).Hash -cne (Get-FileHash -LiteralPath (Join-Path $repeated $name)).Hash) {
            throw ('Repeated build mismatch: ' + $name)
        }
    }
    Write-Output 'Same-runner rebuild and packaging hashes match.'
    # Disposable test key only. Never upload this signature or use it for release.
    $rsa = [Security.Cryptography.RSA]::Create(3072)
    $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
        'CN=Ohmnia validation only', $rsa, [Security.Cryptography.HashAlgorithmName]::SHA256,
        [Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $certificate = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-5), [DateTimeOffset]::UtcNow.AddHours(1))
    $content = [Security.Cryptography.Pkcs.ContentInfo]::new($manifestBytes)
    $cms = [Security.Cryptography.Pkcs.SignedCms]::new($content, $true)
    $signer = [Security.Cryptography.Pkcs.CmsSigner]::new($certificate)
    $signer.IncludeOption = 'EndCertOnly'
    $signer.DigestAlgorithm = [Security.Cryptography.Oid]::new('2.16.840.1.101.3.4.2.1')
    $cms.ComputeSignature($signer, $true)
    $sigPath = Join-Path $staging 'test-signature.p7s'
    [IO.File]::WriteAllBytes($sigPath, $cms.Encode())
    $pin = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($certificate.RawData))

    $occupant = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $occupant.ExclusiveAddressUse = $true
    $occupant.Start()
    $port = $occupant.LocalEndpoint.Port
    Assert-Rejected $zip ('0' * 64) 'Release signer pin mismatch.'
    try {
        [IO.File]::AppendAllText($manifestPath, [Environment]::NewLine)
        Assert-Rejected $zip $pin 'Release signature invalid.'
    } finally { [IO.File]::WriteAllBytes($manifestPath, $manifestBytes) }
    $badDir = Join-Path $staging 'wrong-bytes'
    $null = [IO.Directory]::CreateDirectory($badDir)
    $badZip = Join-Path $badDir $manifest.package
    [IO.File]::WriteAllText($badZip, 'A benign file with the wrong digest.')
    Assert-Rejected $badZip $pin 'Package digest mismatch.'
    Assert-Rejected $zip $pin 'The verified child did not acquire the port.'
    if ($occupant.Pending()) { throw 'The launcher tried to use the occupied port.' }
    $occupant.Stop()

    $proc = Start-Portable $zip $pin
    $ready = $proc.StandardOutput.ReadLineAsync()
    if (-not $ready.Wait(60000) -or $ready.Result -cne "Ohmnia available at http://127.0.0.1:$port/. Keep this console open.") {
        if ($proc.HasExited) { Write-Output $proc.StandardError.ReadToEnd() }
        throw 'Verified portable did not start.'
    }
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$port/ohmnia-health.json" -TimeoutSec 5
    if ($health.buildId -cne $manifest.buildId) { throw 'Unexpected build ID.' }
    $env:OHMNIA_E2E_EXTERNAL = '1'
    $env:OHMNIA_E2E_PORT = [string]$port
    npm run test:e2e
    if ($LASTEXITCODE -ne 0) { throw 'Portable browser verification failed.' }
    if (Test-Path -LiteralPath $ArtifactDirectory) { throw 'Artifact destination already exists.' }
    $names = @($manifest.package, ($manifest.package + '.sha256'), 'Iniciar-Ohmnia.ps1', 'release-manifest.json')
    $bytes = 0L
    foreach ($name in $names) { $bytes += (Get-Item -LiteralPath (Join-Path $out $name)).Length }
    if ($bytes -gt 80MB) { throw 'Artifact size exceeds 80 MiB.' }
    $null = [IO.Directory]::CreateDirectory($ArtifactDirectory)
    foreach ($name in $names) {
        [IO.File]::Copy((Join-Path $out $name), (Join-Path $ArtifactDirectory $name), $false)
    }
    Write-Output "Validated portable ZIP SHA-256 $($manifest.sha256), build $($manifest.buildId)."
} finally {
    $env:OHMNIA_E2E_EXTERNAL = $oldExternal
    $env:OHMNIA_E2E_PORT = $oldPort
    if ($occupant) { $occupant.Stop() }
    if ($proc) {
        if (-not $proc.HasExited) { $proc.Kill($true); $proc.WaitForExit() }
        $proc.Dispose()
    }
    if ($certificate) { $certificate.Dispose() }
    if ($rsa) { $rsa.Dispose() }
    Pop-Location
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
}
