#Requires -Version 5.1
<#
.SYNOPSIS
    One-time setup: creates the LUMECAV backup GPG keypair and registers the
    daily pull scheduled task. Run once from an elevated PowerShell prompt.

.PARAMETER DryRun
    Validate the environment (resolve gpg, check directories) without generating
    keys, exporting anything, or registering the scheduled task.

.DESCRIPTION
    1. Resolves gpg from PATH or the Git for Windows default location.
    2. Generates a GPG keypair (uid: lumecav-backup@local) under ~/.lumecav-backup/
       if it does not already exist.
    3. Exports the public key to ~/.lumecav-backup/lumecav-backup-pub.asc
    4. Prints the one scp command needed to deploy the public key to the VPS.
    5. Registers a Windows Scheduled Task that runs pull-backups.ps1 daily at
       06:00 (after both the 03:30 UTC CRM and 03:40 UTC n8n cron jobs) and at
       every logon in case the machine was off at 06:00. It runs in the background
       (S4U logon, hidden), so no window opens, and copies only new files.
       Re-running this script re-registers the task the same way (-Force).

    IMPORTANT: the private key must be backed up separately.
    Run: gpg --export-secret-keys --armor lumecav-backup@local > lumecav-backup-sec.asc
    Store that file in a password manager or on an encrypted USB stick.
    Losing the private key makes every backup unreadable.

    Recommended after running this script:
        gpg --passwd lumecav-backup@local
    to set a passphrase on the private key.
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [switch]$DryRun
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$KeyId     = 'lumecav-backup@local'
$KeyDir    = Join-Path $env:USERPROFILE '.lumecav-backup'
$PubKey    = Join-Path $KeyDir 'lumecav-backup-pub.asc'
$ScriptDir = Split-Path $MyInvocation.MyCommand.Path
$PullScript = Join-Path $ScriptDir 'pull-backups.ps1'

# Resolve gpg: try PATH first, then Git for Windows default location.
$gpg = $null
$gpgCmd = Get-Command gpg -ErrorAction SilentlyContinue
if ($gpgCmd) {
    $gpg = $gpgCmd.Source
} else {
    $gitGpg = 'C:\Program Files\Git\usr\bin\gpg.exe'
    if (Test-Path $gitGpg) {
        $gpg = $gitGpg
    }
}
if (-not $gpg) {
    Write-Error "gpg not found on PATH or at 'C:\Program Files\Git\usr\bin\gpg.exe'. Install Git for Windows (https://git-scm.com/) which bundles gpg."
    exit 1
}
Write-Host "Using gpg: $gpg" -ForegroundColor Cyan

if ($DryRun) {
    Write-Host "[DRY RUN] gpg resolved OK. Key dir: $KeyDir. Pull script: $PullScript." -ForegroundColor Yellow
    Write-Host "[DRY RUN] No keys generated, no task registered." -ForegroundColor Yellow
    exit 0
}

# Create key directory with restrictive ACL.
if (-not (Test-Path $KeyDir)) {
    New-Item -ItemType Directory -Path $KeyDir | Out-Null
    $acl = Get-Acl $KeyDir
    $acl.SetAccessRuleProtection($true, $false)
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
        $env:USERNAME, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'
    )
    $acl.SetAccessRule($rule)
    Set-Acl $KeyDir $acl
}

# Check if key already exists.
# Use EAP Continue so stderr from gpg --list-keys does not become a terminating error.
$ErrorActionPreference = 'Continue'
& $gpg --list-keys $KeyId *>$null
$keyExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = 'Stop'

if ($keyExists) {
    Write-Host "GPG key '$KeyId' already exists. Skipping generation." -ForegroundColor Green
} else {
    Write-Host "Generating GPG keypair for '$KeyId'..." -ForegroundColor Cyan

    # Write batch file WITHOUT BOM: PS 5.1 Set-Content -Encoding UTF8 adds a BOM
    # which gpg's batch parser does not accept.
    $batchFile = Join-Path $env:TEMP 'lumecav-keygen-params.txt'
    $batchContent = @"
%no-protection
Key-Type: eddsa
Key-Curve: ed25519
Key-Usage: sign
Subkey-Type: ecdh
Subkey-Curve: cv25519
Subkey-Usage: encrypt
Name-Real: LUMECAV Backup
Name-Email: $KeyId
Expire-Date: 0
%commit
"@
    [IO.File]::WriteAllText($batchFile, $batchContent, (New-Object System.Text.UTF8Encoding $false))

    $ErrorActionPreference = 'Continue'
    & $gpg --batch --gen-key $batchFile
    $genExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'

    Remove-Item $batchFile -Force
    if ($genExit -ne 0) {
        Write-Error "GPG key generation failed (exit $genExit)."
        exit 1
    }
    Write-Host "Key generated." -ForegroundColor Green
    Write-Host ""
    Write-Host "NEXT STEP: set a passphrase on the private key:" -ForegroundColor Yellow
    Write-Host "    & `"$gpg`" --passwd $KeyId" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Then back up the private key (USB / password manager):" -ForegroundColor Yellow
    Write-Host "    & `"$gpg`" --export-secret-keys --armor $KeyId > $KeyDir\lumecav-backup-sec.asc" -ForegroundColor Yellow
}

# Export the public key. Use EAP Continue so gpg stderr does not throw.
Write-Host "Exporting public key to $PubKey ..."
$ErrorActionPreference = 'Continue'
& $gpg --export --armor $KeyId | Set-Content -Encoding ASCII $PubKey
$exportExit = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($exportExit -ne 0) {
    Write-Error "Public key export failed (exit $exportExit)."
    exit 1
}
Write-Host "Public key exported." -ForegroundColor Green

Write-Host ""
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host "DEPLOY THE PUBLIC KEY TO THE VPS (run once, from Git Bash):" -ForegroundColor Cyan
Write-Host ""
Write-Host "  ssh root@72.62.233.218 'mkdir -p /etc/lumecav && chmod 700 /etc/lumecav'"
Write-Host "  scp -i ~/.ssh/lumecav_vps $($PubKey.Replace('\', '/')) root@72.62.233.218:/etc/lumecav/backup-pubkey.asc"
Write-Host "  ssh root@72.62.233.218 'chmod 600 /etc/lumecav/backup-pubkey.asc'"
Write-Host ""
Write-Host "CRM backup runs at 03:30 UTC; n8n backup runs at 03:40 UTC." -ForegroundColor Cyan
Write-Host "After 03:40 UTC verify both archives are encrypted:" -ForegroundColor Cyan
Write-Host "  ssh root@72.62.233.218 'ls -lh /var/backups/lumecav/'"
Write-Host "  # Expected: YYYY-MM-DD.dump.gpg, YYYY-MM-DD-stockage.manifeste.gpg, stockage/ (one .tar.gpg per file), n8n-YYYY-MM-DD.tgz.gpg"
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host ""

# Register the scheduled task.
Write-Host "Registering scheduled task 'LumecavBackupPull'..." -ForegroundColor Cyan

# No window, ever (wave 14): the task runs as this user through an S4U logon, "whether the
# user is logged on or not" with no password stored, so Windows starts it in the background
# session where nothing can appear on screen. -WindowStyle Hidden covers a manual
# Start-ScheduledTask as well. pull-backups.ps1 asks nothing (BatchMode ssh and sftp) and
# logs to ~/LumecavBackups/pull.log.
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
              -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PullScript`""
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType S4U -RunLevel Highest
# Daily at 06:00 local time. Both VPS cron jobs finish by 03:40 UTC; 06:00 local
# provides enough margin for timezones at UTC+2 and later, and also for UTC+0/+1
# once you factor in job completion time.
$trigger1 = New-ScheduledTaskTrigger -Daily -At '06:00'
# Also at logon, in case the machine was off at 06:00.
$trigger2 = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
# StartWhenAvailable: if the 06:00 window was missed, run as soon as possible.
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1) `
    -MultipleInstances IgnoreNew

Register-ScheduledTask `
    -TaskName   'LumecavBackupPull' `
    -Action     $action `
    -Trigger    @($trigger1, $trigger2) `
    -Settings   $settings `
    -Principal  $principal `
    -Description 'Pull new encrypted LUMECAV CRM and n8n backups from the VPS to this machine (background, no window).' `
    -Force | Out-Null

Write-Host "Scheduled task registered (background, no window). It will run today at 06:00 and at every logon." -ForegroundColor Green
Write-Host "Run it now to test: Start-ScheduledTask -TaskName LumecavBackupPull ; then read $env:USERPROFILE\LumecavBackups\pull.log"
Write-Host "Once a month, by hand (asks for the key passphrase): powershell -File `"$PullScript`" -Verifier"
