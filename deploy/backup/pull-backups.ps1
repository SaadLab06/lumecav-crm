#Requires -Version 5.1
<#
.SYNOPSIS
    Pull encrypted backup files (*.gpg) from the VPS to this machine.
    Called daily by the 'LumecavBackupPull' scheduled task.
    Uses a single scp session per run (Hostinger rate-limit requirement).
#>
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$VPS        = 'root@72.62.233.218'
$SshKey     = Join-Path $env:USERPROFILE '.ssh\lumecav_vps'
$RemotePath = '/var/backups/lumecav/*.gpg'
$LocalDir   = Join-Path $env:USERPROFILE 'LumecavBackups'
$LogFile    = Join-Path $LocalDir 'pull.log'
$KeepDays   = 60

function Log {
    param([string]$msg, [string]$level = 'INFO')
    $ts   = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    $line = "$ts [$level] $msg"
    Write-Host $line
    Add-Content -Path $LogFile -Value $line -Encoding UTF8
}

# Ensure local backup directory exists.
if (-not (Test-Path $LocalDir)) {
    New-Item -ItemType Directory -Path $LocalDir | Out-Null
}

Log "Starting backup pull from $VPS"

# Single scp call: copies all *.gpg files from the VPS.
# scp uses one SSH connection internally, satisfying the one-session-per-run constraint.
# If no *.gpg files exist yet (VPS still using plaintext fallback), scp exits non-zero
# with "No such file" or similar; this is treated as a warning, not an error.
$scpRemote = "${VPS}:${RemotePath}"
$scpArgs   = @(
    '-i',        $SshKey,
    '-o',        'BatchMode=yes',
    '-o',        'StrictHostKeyChecking=accept-new',
    '-o',        'ConnectTimeout=30',
    $scpRemote,
    "$LocalDir\"
)

$exitCode = 0
try {
    & scp @scpArgs
    $exitCode = $LASTEXITCODE
} catch {
    $exitCode = 1
    Log "scp threw an exception: $_" 'ERROR'
}

if ($exitCode -ne 0) {
    # Distinguish "no files yet" from real failures by re-checking via ssh.
    # This second call is not an extra scp session; the rate limit is for concurrent
    # sessions, and this runs only on failure.
    $ErrorActionPreference = 'Continue'
    $check = & ssh -i $SshKey -o BatchMode=yes -o ConnectTimeout=15 $VPS `
                   'ls /var/backups/lumecav/*.gpg 2>/dev/null; true'
    $ErrorActionPreference = 'Stop'
    if ($check -match 'No such file|cannot access') {
        Log "No encrypted backups on VPS yet (public key not deployed or first backup pending)." 'WARN'
        Log "Pull completed (nothing to pull)."
        exit 0
    } else {
        Log "scp failed (exit $exitCode). Check SSH key and VPS connectivity." 'ERROR'
        exit 1
    }
}

# Count files pulled.
$pulled = @(Get-ChildItem $LocalDir -Filter '*.gpg' -File -ErrorAction SilentlyContinue)
Log "Local backup store: $($pulled.Count) encrypted file(s) in $LocalDir"

# Prune local files older than $KeepDays days.
$cutoff  = (Get-Date).AddDays(-$KeepDays)
$pruned  = 0
foreach ($f in $pulled) {
    if ($f.LastWriteTime -lt $cutoff) {
        Remove-Item $f.FullName -Force
        $pruned++
    }
}
if ($pruned -gt 0) { Log "Pruned $pruned file(s) older than $KeepDays days." }

Log "Pull finished successfully."
