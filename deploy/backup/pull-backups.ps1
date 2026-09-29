#Requires -Version 5.1
<#
.SYNOPSIS
    Copies the new LUMECAV backup files from the VPS to this machine (wave 14, P1-8).
    Run daily by the 'LumecavBackupPull' scheduled task that setup-laptop.ps1 registers:
    in the background (S4U, hidden), so no window ever opens.

.DESCRIPTION
    Two SSH sessions per run, one after the other (Hostinger rate limit):
      1. ssh: lists /var/backups/lumecav (path, size, mtime): the encrypted files (*.gpg,
         including the per-file storage mirror under stockage/, but not its .corbeille)
         and the small status files (ETAT-VEILLE.txt, DERNIERE-SAUVEGARDE.txt,
         exercice-*.txt). Plain dumps (*.sql.gz) are never copied.
      2. sftp -b: fetches only what is missing here, has another size, or is newer
         (get -p keeps the VPS mtime), then puts RAPATRIEMENT.txt back on the VPS, which the
         VPS watchdog reads to know the off-site copy is current. The batch stops at the
         first failed transfer, so RAPATRIEMENT.txt only moves when every file arrived.
    Binary files never go through PowerShell's pipeline: sftp writes them straight to disk.
    A run counts as complete when every encrypted file has its listed size and every status
    file is at least as recent as the listing (the VPS rewrites ETAT-VEILLE.txt every 10
    minutes, so its size may change mid-run). A mirror entry whose local path would pass
    Windows' 260-character limit is kept as stockage\_longs\<sha1 of its VPS path>.tar.gpg.

    Pruning here: a file whose name carries a date (2026-09-24.dump.gpg, n8n-..., avant-...,
    exercice-...) is removed 60 days after that date and never fetched again once older; a
    mirror entry (stockage/...) is removed 60 days after it disappeared from the VPS listing
    (etat-miroir.tsv remembers since when), longer than the VPS keeps its own bin (30 days).

.PARAMETER Simulation
    Session 1 only: prints what would be fetched and pruned, changes nothing.

.PARAMETER Verifier
    Monthly envelope check, by hand (gpg asks for the private key's passphrase): decrypts
    the newest dump, manifest, n8n archive and one mirror entry to a temporary folder,
    checks each one's format, then deletes every plaintext copy. No SSH.
#>
[CmdletBinding()]
param(
    [switch]$Simulation,
    [switch]$Verifier
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$VPS        = 'root@72.62.233.218'
$SshKey     = Join-Path $env:USERPROFILE '.ssh\lumecav_vps'
$RemoteDir  = '/var/backups/lumecav'
$LocalDir   = Join-Path $env:USERPROFILE 'LumecavBackups'
$LogFile    = Join-Path $LocalDir 'pull.log'
$EtatMiroir = Join-Path $LocalDir 'etat-miroir.tsv'
$KeepDays   = 60
$SshOptions = @('-i', $SshKey, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=30')

function Log {
    param([string]$msg, [string]$level = 'INFO')
    $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') [$level] $msg"
    Write-Host $line
    Add-Content -Path $LogFile -Value $line -Encoding UTF8
}

# ------------------------------------------------------------------ pure logic (tested)

# The date a backup file's name carries (2026-09-24.dump.gpg, n8n-2026-09-24.tgz.gpg,
# avant-migration-2026-09-24-101010.dump.gpg, exercice-2026-09-24.txt), or $null.
function Get-DateDuNom([string]$Chemin) {
    $nom = [IO.Path]::GetFileName($Chemin)
    $m = [regex]::Match($nom, '(\d{4})-(\d{2})-(\d{2})')
    if (-not $m.Success) { return $null }
    try {
        return [datetime]::ParseExact($m.Value, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
    } catch { return $null }
}

# The listing lines 'path<TAB>size<TAB>mtime' to objects. Paths are relative, '/' separated;
# anything absolute or with '..' is dropped (never written outside $LocalDir). Local is where
# the file lives here (Get-CheminLocal under $Racine; the VPS path itself without $Racine).
function ConvertFrom-Listing([string[]]$Lignes, [string]$Racine = '') {
    foreach ($l in $Lignes) {
        $p = $l -split "`t"
        if ($p.Count -ne 3) { continue }
        $chemin = $p[0]
        if ($chemin -eq '' -or $chemin.StartsWith('/') -or $chemin -match '(^|/)\.\.(/|$)' -or $chemin -match '[\\:]') { continue }
        $taille = 0L; $quand = 0.0
        if (-not [long]::TryParse($p[1], [ref]$taille)) { continue }
        if (-not [double]::TryParse($p[2], [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$quand)) { continue }
        $local = $chemin
        if ($Racine -ne '') { $local = Get-CheminLocal $Racine $chemin }
        [pscustomobject]@{ Chemin = $chemin; Local = $local; Taille = $taille; Mtime = [long][math]::Floor($quand) }
    }
}

# What to fetch: missing here, another size, or newer on the VPS. $Locaux maps a local
# relative path to @{ Taille; Mtime } (Unix seconds). Dated files older than the retention
# are skipped.
function Get-AFaire($Distants, [hashtable]$Locaux, [datetime]$Aujourdhui, [int]$Jours) {
    $limite = $Aujourdhui.Date.AddDays(-$Jours)
    foreach ($d in $Distants) {
        $date = Get-DateDuNom $d.Chemin
        if ($null -ne $date -and -not $d.Chemin.StartsWith('stockage/') -and $date -lt $limite) { continue }
        $l = $Locaux[$d.Local]
        if ($null -eq $l -or $l.Taille -ne $d.Taille -or $d.Mtime -gt $l.Mtime + 1) { $d }
    }
}

# Local files to delete. Dated files (outside stockage/): older than the retention. Mirror
# entries: gone from the VPS listing for longer than the retention. Returns the list and
# the new state (path -> 'yyyy-MM-dd' it was first seen missing).
function Get-APurger([string[]]$LocauxChemins, [string[]]$DistantsChemins, [hashtable]$Etat, [datetime]$Aujourdhui, [int]$Jours) {
    $limite = $Aujourdhui.Date.AddDays(-$Jours)
    $distants = @{}
    foreach ($c in $DistantsChemins) { $distants[$c] = $true }
    $nouvelEtat = @{}
    $purger = New-Object System.Collections.Generic.List[string]
    foreach ($c in $LocauxChemins) {
        if ($c.StartsWith('stockage/')) {
            if ($distants.ContainsKey($c)) { continue }
            $depuis = $Aujourdhui.Date
            if ($Etat.ContainsKey($c)) {
                $depuis = [datetime]::ParseExact($Etat[$c], 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
            }
            if ($depuis -lt $limite) { $purger.Add($c) }
            else { $nouvelEtat[$c] = $depuis.ToString('yyyy-MM-dd') }
        } else {
            $date = Get-DateDuNom $c
            if ($null -ne $date -and $date -lt $limite) { $purger.Add($c) }
        }
    }
    [pscustomobject]@{ Purger = $purger.ToArray(); Etat = $nouvelEtat }
}

# The local relative path for a VPS path. Windows PowerShell 5.1 cannot create a path over
# 260 characters (MAX_PATH) on a default Windows 11, and object names keep the uploaded
# file's name in full (src/adapters/storage.ts cheminFichier): a path that would be too long
# here is stored as stockage/_longs/<sha1 of the VPS path>.tar.gpg. The same VPS path always
# gives the same name, so every run finds it again; everything is keyed by this local path.
function Get-CheminLocal([string]$Racine, [string]$Chemin, [int]$Max = 240) {
    if ($Racine.TrimEnd('\').Length + 1 + $Chemin.Length -le $Max) { return $Chemin }
    $sha = [Security.Cryptography.SHA1]::Create()
    try {
        $h = -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Chemin)) | ForEach-Object { $_.ToString('x2') })
    } finally { $sha.Dispose() }
    return 'stockage/_longs/' + $h + '.tar.gpg'
}

# Did a listed file arrive whole? An encrypted file must have the listed size. A status file
# (ETAT-VEILLE.txt, rewritten every 10 minutes, DERNIERE-SAUVEGARDE.txt, exercice-*.txt) may
# have been rewritten on the VPS between the listing and the transfer: any local copy at least
# as recent as the listing counts (get -p keeps the VPS mtime). $Local: @{ Taille; Mtime } or
# $null when the file is not here.
function Test-Arrive($Distant, $Local) {
    if ($null -eq $Local) { return $false }
    if ($Distant.Chemin.EndsWith('.gpg')) { return ($Local.Taille -eq $Distant.Taille) }
    return ($Local.Mtime + 1 -ge $Distant.Mtime)
}

# One sftp batch line, with the path quoted (backslash and quote escaped for sftp).
function Format-Sftp([string]$Commande, [string[]]$Chemins) {
    $args2 = $Chemins | ForEach-Object { '"' + ($_ -replace '\\', '/' -replace '"', '\"') + '"' }
    "$Commande " + ($args2 -join ' ')
}

# Dot-sourced by tests/sauvegardes.test.ts: the functions above only.
if ($MyInvocation.InvocationName -eq '.') { return }

# ------------------------------------------------------------------------------- run

if (-not (Test-Path $LocalDir)) { New-Item -ItemType Directory -Path $LocalDir | Out-Null }

# Runs a native command without PowerShell 5.1 turning its stderr into a terminating error.
function Invoke-Natif([string]$Exe, [string[]]$Arguments) {
    $ErrorActionPreference = 'Continue'
    $sortie = & $Exe @Arguments 2>$null
    [pscustomobject]@{ Code = $LASTEXITCODE; Sortie = @($sortie) }
}

function Find-Gpg {
    $cmd = Get-Command gpg -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $git = 'C:\Program Files\Git\usr\bin\gpg.exe'
    if (Test-Path $git) { return $git }
    throw 'gpg not found on PATH or in Git for Windows'
}

if ($Verifier) {
    $gpg = Find-Gpg
    $tmp = Join-Path $env:TEMP ("lumecav-verif-" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    $ok = $true
    function Dernier([string]$Motif) {
        Get-ChildItem $LocalDir -File -Filter $Motif -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -notlike 'avant-*' } | Sort-Object Name | Select-Object -Last 1
    }
    function Dechiffrer($Fichier, [string]$Sortie) {
        $ErrorActionPreference = 'Continue'
        & $gpg --quiet --yes --output $Sortie --decrypt $Fichier.FullName | Out-Null
        return ($LASTEXITCODE -eq 0 -and (Test-Path $Sortie) -and (Get-Item $Sortie).Length -gt 0)
    }
    function Octets([string]$Chemin, [int]$N) {
        $fs = [IO.File]::OpenRead($Chemin)
        try { $b = New-Object byte[] $N; [void]$fs.Read($b, 0, $N); return ,$b } finally { $fs.Close() }
    }
    try {
        $dump = Dernier '????-??-??.dump.gpg'
        if (-not $dump) { Log 'Verifier: no dump here yet' 'ERROR'; $ok = $false }
        elseif (-not (Dechiffrer $dump "$tmp\base.dump")) { Log "Verifier: cannot decrypt $($dump.Name)" 'ERROR'; $ok = $false }
        elseif ([Text.Encoding]::ASCII.GetString((Octets "$tmp\base.dump" 5)) -ne 'PGDMP') { Log "Verifier: $($dump.Name) is not a pg_dump custom archive" 'ERROR'; $ok = $false }
        else { Log "Verifier: $($dump.Name) decrypts to a pg_dump archive" }

        $manif = Dernier '????-??-??-stockage.manifeste.gpg'
        if ($manif) {
            if (Dechiffrer $manif "$tmp\manifeste.tsv") {
                $lignes = @(Get-Content "$tmp\manifeste.tsv" | Where-Object { $_ -ne '' })
                Log "Verifier: $($manif.Name) lists $($lignes.Count) file(s)"
                if ($lignes.Count -gt 0) {
                    $rel = ($lignes[0] -split "`t")[0]
                    $entree = Join-Path $LocalDir ((Get-CheminLocal $LocalDir ('stockage/' + $rel + '.tar.gpg')) -replace '/', '\')
                    if (-not (Test-Path $entree)) { Log "Verifier: mirror entry $rel not here yet" 'WARN' }
                    elseif (-not (Dechiffrer (Get-Item $entree) "$tmp\entree.tar")) { Log "Verifier: cannot decrypt the mirror entry $rel" 'ERROR'; $ok = $false }
                    else {
                        $membres = Invoke-Natif 'tar' @('-tf', "$tmp\entree.tar")
                        if ($membres.Code -eq 0 -and ($membres.Sortie -contains $rel)) { Log "Verifier: mirror entry $rel decrypts to its file" }
                        else { Log "Verifier: mirror entry $rel does not hold $rel" 'ERROR'; $ok = $false }
                    }
                }
            } else { Log "Verifier: cannot decrypt $($manif.Name)" 'ERROR'; $ok = $false }
        } else { Log 'Verifier: no storage manifest here yet' 'WARN' }

        $n8n = Dernier 'n8n-????-??-??.tgz.gpg'
        if ($n8n) {
            $gz = Dechiffrer $n8n "$tmp\n8n.tgz"
            if ($gz) { $b = Octets "$tmp\n8n.tgz" 2; $gz = ($b[0] -eq 0x1f -and $b[1] -eq 0x8b) }
            if ($gz) {
                Log "Verifier: $($n8n.Name) decrypts to a gzip archive"
            } else { Log "Verifier: $($n8n.Name) does not decrypt to a gzip archive" 'ERROR'; $ok = $false }
        }
    } finally {
        Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    }
    if ($ok) { Log 'Verifier: PASS (plaintext copies deleted)'; exit 0 }
    Log 'Verifier: FAIL (plaintext copies deleted)' 'ERROR'
    exit 1
}

Log "Starting backup pull from $VPS"

# ---- session 1: the listing
$liste = "find $RemoteDir -mindepth 1 \( -path '$RemoteDir/stockage/.corbeille' -o -name '*.tmp' \) -prune -o -type f " +
         "\( -name '*.gpg' -o -name 'exercice-*.txt' -o -name 'ETAT-VEILLE.txt' -o -name 'DERNIERE-SAUVEGARDE.txt' \) " +
         "-printf '%P\t%s\t%T@\n'"
$r = Invoke-Natif 'ssh' ($SshOptions + @($VPS, $liste))
if ($r.Code -ne 0) {
    Log "ssh listing failed (exit $($r.Code)). Check the SSH key and the VPS." 'ERROR'
    exit 1
}
$distants = @(ConvertFrom-Listing $r.Sortie $LocalDir)
Log "VPS lists $($distants.Count) file(s)"

$locaux = @{}
$fichiersLocaux = @(Get-ChildItem $LocalDir -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -ne $LogFile -and $_.FullName -ne $EtatMiroir -and $_.Name -ne 'RAPATRIEMENT.txt' })
$racine = (Resolve-Path $LocalDir).Path.TrimEnd('\') + '\'
foreach ($f in $fichiersLocaux) {
    $rel = $f.FullName.Substring($racine.Length) -replace '\\', '/'
    $locaux[$rel] = @{ Taille = $f.Length; Mtime = [long][DateTimeOffset]::new($f.LastWriteTimeUtc).ToUnixTimeSeconds() }
}
$aFaire = @(Get-AFaire $distants $locaux (Get-Date) $KeepDays)
$octets = ($aFaire | Measure-Object -Property Taille -Sum).Sum
Log "To fetch: $($aFaire.Count) file(s), $([math]::Round($octets / 1MB, 1)) MB"

$etat = @{}
if (Test-Path $EtatMiroir) {
    foreach ($l in Get-Content $EtatMiroir) { $p = $l -split "`t"; if ($p.Count -eq 2) { $etat[$p[0]] = $p[1] } }
}
$purge = Get-APurger @($locaux.Keys) @($distants | ForEach-Object { $_.Local }) $etat (Get-Date) $KeepDays

if ($Simulation) {
    $aFaire | ForEach-Object { Log "would fetch $($_.Chemin) ($($_.Taille) bytes)" }
    $purge.Purger | ForEach-Object { Log "would prune $_" }
    Log 'Simulation: nothing changed.'
    exit 0
}

# ---- session 2: the files, then the receipt for the VPS watchdog
$lot = New-Object System.Collections.Generic.List[string]
foreach ($d in $aFaire) {
    $local = Join-Path $LocalDir ($d.Local -replace '/', '\')
    $dossier = Split-Path $local
    if (-not (Test-Path -LiteralPath $dossier)) { New-Item -ItemType Directory -Path $dossier -Force | Out-Null }
    $lot.Add((Format-Sftp 'get -p' @("$RemoteDir/$($d.Chemin)", $local)))
}
$recu = Join-Path $LocalDir 'RAPATRIEMENT.txt'
$texte = "Rapatriement LUMECAV vers $env:COMPUTERNAME le $(Get-Date -Format 'yyyy-MM-dd HH:mm') : " +
         "$($aFaire.Count) fichier(s) copie(s), $($distants.Count) sur le serveur.`n"
[IO.File]::WriteAllText($recu, $texte, (New-Object Text.UTF8Encoding $false))
$lot.Add((Format-Sftp 'put' @($recu, "$RemoteDir/RAPATRIEMENT.txt")))
$lotFichier = Join-Path $env:TEMP ("lumecav-sftp-" + [guid]::NewGuid().ToString('N') + '.txt')
[IO.File]::WriteAllText($lotFichier, (($lot -join "`n") + "`n"), (New-Object Text.UTF8Encoding $false))
try {
    $s = Invoke-Natif 'sftp' ($SshOptions + @('-b', $lotFichier, $VPS))
} finally {
    Remove-Item $lotFichier -Force -ErrorAction SilentlyContinue
}

$manquants = @($aFaire | Where-Object {
    $p = Join-Path $LocalDir ($_.Local -replace '/', '\')
    $l = $null
    if (Test-Path -LiteralPath $p) {
        $i = Get-Item -LiteralPath $p
        $l = @{ Taille = $i.Length; Mtime = [long][DateTimeOffset]::new($i.LastWriteTimeUtc).ToUnixTimeSeconds() }
    }
    -not (Test-Arrive $_ $l)
})
if ($s.Code -ne 0 -or $manquants.Count -gt 0) {
    Log "sftp failed (exit $($s.Code)); $($manquants.Count) file(s) not copied, first: $(@($manquants | Select-Object -First 3 | ForEach-Object { $_.Chemin }) -join ', '). The next run retries them." 'ERROR'
    exit 1
}
Log "Copied $($aFaire.Count) file(s); receipt left on the VPS."

# ---- pruning, only after a complete pull
foreach ($c in $purge.Purger) {
    Remove-Item (Join-Path $LocalDir ($c -replace '/', '\')) -Force -ErrorAction SilentlyContinue
}
if ($purge.Purger.Count -gt 0) { Log "Pruned $($purge.Purger.Count) file(s) past $KeepDays days." }
$lignesEtat = @($purge.Etat.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)`t$($_.Value)" })
[IO.File]::WriteAllText($EtatMiroir, (($lignesEtat -join "`n") + $(if ($lignesEtat.Count) { "`n" } else { '' })), (New-Object Text.UTF8Encoding $false))
Get-ChildItem $LocalDir -Recurse -Directory -ErrorAction SilentlyContinue | Sort-Object FullName -Descending |
    Where-Object { -not (Get-ChildItem $_.FullName -Force -ErrorAction SilentlyContinue) } |
    ForEach-Object { Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue }

Log 'Pull finished successfully.'
