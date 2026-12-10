[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Package,
    [Parameter(Mandatory)][string]$ReleaseManifest,
    [Parameter(Mandatory)][string]$ReleaseSignature,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$SignerCertSha256,
    [ValidateRange(1,65535)][int]$Port = 4178,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3
if ([Environment]::OSVersion.Platform -ne 'Win32NT' -or
    -not [Environment]::Is64BitProcess -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
    throw 'Use 64-bit PowerShell on Windows x64.'
}
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.IO.Compression

function Resolve-LocalPath([string]$Path) {
    $full = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
    if ($full -notmatch '^[A-Za-z]:\\' -or $full.Substring(2).Contains(':')) { throw 'A local file path is required.' }
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($full))
    if ($drive.DriveType -notin @('Fixed', 'Removable', 'CDRom', 'Ram')) { throw 'A local drive is required.' }
    $current = $full
    while ($current) {
        $item = Get-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
        if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Reparse points are not permitted.'
        }
        $current = [IO.Path]::GetDirectoryName($current)
    }
    return $full
}

function Get-Sha256([IO.Stream]$Stream) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($Stream)).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function Assert-ListenerOwner([string]$SystemDirectory, [int]$Port, [int]$ProcessId) {
    $owners = @(& (Join-Path $SystemDirectory 'netstat.exe') -ano | ForEach-Object {
        # The state is localized. A TCP listener has an unspecified remote endpoint and port 0.
        if ($_ -match '^\s*TCP\s+(\S+)\s+(0\.0\.0\.0:0|\[::\]:0)\s+.+?\s+(\d+)\s*$') {
            $endpoint = $Matches[1]
            if ($endpoint -in @("127.0.0.1:$Port", "0.0.0.0:$Port", "[::]:$Port", "[::ffff:127.0.0.1]:$Port")) {
                [int]$Matches[3]
            }
        }
    })
    if ($LASTEXITCODE -ne 0 -or $owners.Count -ne 1 -or $owners[0] -ne $ProcessId) {
        throw 'Windows could not confirm the owner of the local listener.'
    }
}

function Read-ReleaseBytes([string]$Path) {
    $stream = [IO.File]::Open((Resolve-LocalPath $Path), 'Open', 'Read', 'Read')
    try {
        if ($stream.Length -lt 1 -or $stream.Length -gt 65536) { throw 'Unexpected release metadata size.' }
        $data = [IO.MemoryStream]::new()
        try {
            $stream.CopyTo($data)
            return ,$data.ToArray()
        } finally { $data.Dispose() }
    } finally { $stream.Dispose() }
}

# The pin comes from the maintainer's trusted channel. Signature-only checking is
# deliberate: the pinned certificate is the trust anchor and this works offline.
$manifestBytes = Read-ReleaseBytes $ReleaseManifest
$signatureBytes = Read-ReleaseBytes $ReleaseSignature
$content = [Security.Cryptography.Pkcs.ContentInfo]::new([byte[]]$manifestBytes)
$cms = [Security.Cryptography.Pkcs.SignedCms]::new($content, $true)
$cms.Decode([byte[]]$signatureBytes)
if ($cms.SignerInfos.Count -ne 1 -or
    $cms.SignerInfos[0].DigestAlgorithm.Value -notin @('2.16.840.1.101.3.4.2.1','2.16.840.1.101.3.4.2.2','2.16.840.1.101.3.4.2.3') -or
    -not $cms.SignerInfos[0].Certificate) {
    throw 'Unexpected release signer.'
}
$certBytes = [IO.MemoryStream]::new($cms.SignerInfos[0].Certificate.RawData)
try {
    if ((Get-Sha256 $certBytes) -ine $SignerCertSha256) { throw 'Release signer pin mismatch.' }
} finally { $certBytes.Dispose() }
try { $cms.CheckSignature($true) }
catch { throw 'Release signature invalid.' }

$utf8 = [Text.UTF8Encoding]::new($false, $true)
$manifest = $utf8.GetString($manifestBytes) | ConvertFrom-Json
$packagePath = Resolve-LocalPath $Package
if ($manifest.format -cne 'ohmnia-portable-release-v1' -or
    $manifest.package -cnotmatch '^Ohmnia-\d+\.\d+\.\d+-win-x64\.zip$' -or
    $manifest.package -cne [IO.Path]::GetFileName($packagePath) -or
    $manifest.sha256 -cnotmatch '^[0-9a-f]{64}$' -or
    $manifest.launcherSha256 -cnotmatch '^[0-9a-f]{64}$' -or
    $manifest.buildId -cnotmatch '^[0-9a-f]{64}$') { throw 'Invalid release manifest.' }
# The operator must authenticate this script before invoking it. This comparison
# binds the independently trusted launcher to the signed release.
$self = [IO.File]::Open((Resolve-LocalPath $PSCommandPath), 'Open', 'Read', 'Read')
try {
    if ((Get-Sha256 $self) -cne $manifest.launcherSha256) { throw 'Launcher digest mismatch.' }
} finally { $self.Dispose() }

$packageStream = [IO.File]::Open($packagePath, 'Open', 'Read', 'Read')
$archive = $null
$child = $null
$stage = $null
$held = [Collections.Generic.List[IO.Stream]]::new()
$files = [Collections.Generic.List[string]]::new()
$dirs = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
try {
    if ($packageStream.Length -gt 100MB -or (Get-Sha256 $packageStream) -cne $manifest.sha256) {
        throw 'Package digest mismatch.'
    }
    $packageStream.Position = 0
    $archive = [IO.Compression.ZipArchive]::new($packageStream, 'Read', $true)
    if ($archive.Entries.Count -lt 1 -or $archive.Entries.Count -gt 256) { throw 'Unexpected ZIP entry count.' }
    $prefix = [IO.Path]::GetFileNameWithoutExtension($manifest.package) + '/'
    $names = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $launchFiles = @('runtime/node.exe','server/ohmnia-portable.mjs','server/static-server.mjs')
    $required = $launchFiles + @('app/index.html','app/ohmnia-health.json','app/ohmnia-build.json')
    $entries = [Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
    $total = 0L
    foreach ($entry in $archive.Entries) {
        if (-not $entry.FullName.StartsWith($prefix, [StringComparison]::Ordinal)) { throw 'Unexpected ZIP root.' }
        $name = $entry.FullName.Substring($prefix.Length)
        if ($name.Length -gt 240 -or -not $names.Add($name) -or
            (($entry.ExternalAttributes -shr 16) -band 0xf000) -eq 0xa000 -or
            ($entry.ExternalAttributes -band 0x400)) { throw 'Unsafe ZIP entry.' }
        foreach ($part in $name.Split('/')) {
            if ($part -cnotmatch '^[A-Za-z0-9_.-]+$' -or $part.EndsWith('.') -or
                $part -match '^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)') { throw 'Unsafe ZIP path.' }
        }
        $total += $entry.Length
        if ($total -gt 128MB) { throw 'ZIP exceeds the extracted size limit.' }
        if ($launchFiles -ccontains $name -or $name.StartsWith('app/', [StringComparison]::Ordinal)) {
            $entries.Add($name, $entry)
        }
    }
    foreach ($name in $required) {
        if (-not $entries.ContainsKey($name)) { throw 'ZIP is missing runtime files or build metadata.' }
    }

    $temp = Resolve-LocalPath ([IO.Path]::GetTempPath())
    $stage = Join-Path $temp ('Ohmnia-' + [Guid]::NewGuid().ToString('N'))
    $null = New-Item -Path $stage -ItemType Directory
    foreach ($name in $entries.Keys) {
        $target = Resolve-LocalPath (Join-Path $stage $name.Replace('/', '\'))
        $parent = [IO.Path]::GetDirectoryName($target)
        for ($d = $parent; $d -ne $stage; $d = [IO.Path]::GetDirectoryName($d)) { $null = $dirs.Add($d) }
        $null = [IO.Directory]::CreateDirectory($parent)
        $entry = $entries[$name]
        $source = $entry.Open()
        try {
            $dest = [IO.File]::Open($target, 'CreateNew', 'Write', 'None')
            $files.Add($target)
            try {
                $buffer = New-Object byte[] 65536
                $remaining = $entry.Length
                while (($read = $source.Read($buffer, 0, $buffer.Length)) -gt 0) {
                    $remaining -= $read
                    if ($remaining -lt 0) { throw 'ZIP entry exceeds its declared size.' }
                    $dest.Write($buffer, 0, $read)
                }
                if ($remaining -ne 0) { throw 'ZIP entry is incomplete.' }
            } finally { $dest.Dispose() }
        } finally { $source.Dispose() }
        $locked = [IO.File]::Open($target, 'Open', 'Read', 'Read')
        $held.Add($locked)
        $source = $entry.Open()
        try {
            if ((Get-Sha256 $locked) -cne (Get-Sha256 $source)) { throw 'Staged file verification failed.' }
        } finally { $source.Dispose() }
    }

    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = Join-Path $stage 'runtime\node.exe'
    $start.WorkingDirectory = $stage
    $start.UseShellExecute = $false
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.EnvironmentVariables.Clear()
    $systemDir = [Environment]::SystemDirectory
    $start.EnvironmentVariables['SystemRoot'] = [IO.Path]::GetDirectoryName($systemDir)
    $app = Join-Path $stage 'app'
    $server = Join-Path $stage 'server'
    $entryPoint = Join-Path $server 'ohmnia-portable.mjs'
    $start.Arguments = '--permission "--allow-fs-read={0}" "--allow-fs-read={1}" "{2}" {3}' -f $app,$server,$entryPoint,$Port
    $child = [Diagnostics.Process]::Start($start)
    $ready = $child.StandardOutput.ReadLineAsync()
    if (-not $ready.Wait(15000) -or $ready.Result -cne "OHMNIA_READY $Port $($manifest.buildId)" -or $child.HasExited) {
        throw 'The verified child did not acquire the port. No browser was opened.'
    }

    Assert-ListenerOwner $systemDir $Port $child.Id
    if ($child.HasExited) { throw 'The verified child exited before opening the browser.' }
    $url = "http://127.0.0.1:$Port/"
    Write-Output "Ohmnia available at $url. Keep this console open."
    if (-not $NoBrowser) {
        $browser = [Diagnostics.ProcessStartInfo]::new($url)
        $browser.UseShellExecute = $true
        $browser.WorkingDirectory = $systemDir
        $null = [Diagnostics.Process]::Start($browser)
    }
    while (-not $child.WaitForExit(250)) {}
    if ($child.ExitCode -ne 0) { throw 'The portable server stopped with an error.' }
} finally {
    if ($child) {
        try {
            $child.StandardInput.Close()
            if (-not $child.WaitForExit(3000)) { $child.Kill(); $child.WaitForExit() }
        } catch { Write-Warning 'The child could not be stopped gracefully.' }
        finally { $child.Dispose() }
    }
    foreach ($file in $held) { $file.Dispose() }
    if ($archive) { $archive.Dispose() }
    $packageStream.Dispose()
    # Remove only the staging files and directories created by this invocation.
    foreach ($file in $files) {
        try { [IO.File]::Delete((Resolve-LocalPath $file)) } catch { Write-Warning 'A temporary file could not be removed.' }
    }
    foreach ($dir in ($dirs | Sort-Object Length -Descending)) {
        try { [IO.Directory]::Delete((Resolve-LocalPath $dir), $false) } catch { Write-Warning 'A temporary directory could not be removed.' }
    }
    if ($stage) {
        try { [IO.Directory]::Delete((Resolve-LocalPath $stage), $false) } catch { Write-Warning 'The staging directory could not be removed.' }
    }
}
