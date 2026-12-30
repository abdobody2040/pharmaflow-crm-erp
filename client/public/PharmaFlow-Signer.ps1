# PharmaFlow signing program.
#
# Signs the company's waiting e-invoices with the electronic seal on its USB token and sends
# the signatures to PharmaFlow. Runs on the Windows computer the token is plugged into, with
# the token's own driver installed. The seal and its PIN never leave this computer.
#
# Start:            powershell -ExecutionPolicy Bypass -File PharmaFlow-Signer.ps1
# Change settings:  powershell -ExecutionPolicy Bypass -File PharmaFlow-Signer.ps1 -Setup
param(
    [switch]$Setup,
    # Signs what is waiting now and stops, instead of looking again every half minute.
    [switch]$Once,
    [string]$SettingsPath = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PharmaFlow/signer.json')
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2
if ($PSVersionTable.PSVersion.Major -lt 6) {
    Add-Type -AssemblyName System.Security
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}

function Get-Seals {
    $now = Get-Date
    @(Get-StoreCertificates | Where-Object { $_.HasPrivateKey -and $_.NotBefore -le $now -and $_.NotAfter -ge $now })
}
function Get-StoreCertificates {
    $store = New-Object Security.Cryptography.X509Certificates.X509Store('My', 'CurrentUser')
    $store.Open('ReadOnly')
    try { $store.Certificates } finally { $store.Close() }
}

function Save-Settings {
    $server = (Read-Host 'PharmaFlow address (for example https://crm.example.com)').Trim().TrimEnd('/')
    if ($server -notmatch '^https://' -and $server -notmatch '^http://(localhost|127\.0\.0\.1)(:\d+)?$') {
        throw 'The address must start with https://'
    }
    $key = Read-Host 'Signing key from the E-invoicing screen' -AsSecureString
    $seals = @(Get-Seals)
    if ($seals.Count -eq 0) { throw 'No valid certificate was found. Plug in the USB token and install its driver.' }
    for ($i = 0; $i -lt $seals.Count; $i++) {
        Write-Host ("[{0}] {1}  (valid until {2:yyyy-MM-dd})" -f ($i + 1), $seals[$i].Subject, $seals[$i].NotAfter)
    }
    $choice = [int](Read-Host 'Number of the company seal')
    if ($choice -lt 1 -or $choice -gt $seals.Count) { throw 'That number is not in the list.' }
    New-Item -ItemType Directory -Force -Path (Split-Path $SettingsPath) | Out-Null
    # On Windows the key is encrypted for this Windows user only.
    @{ server = $server; key = (ConvertFrom-SecureString $key); seal = $seals[$choice - 1].Thumbprint } |
        ConvertTo-Json | Set-Content -Path $SettingsPath -Encoding UTF8
}

# A CAdES-BES signature in the form the Egyptian Tax Authority describes: SHA-256, detached,
# only the seal's own certificate, and the signing time and certificate among the signed values.
function New-Signature([string]$Text, $Certificate) {
    $content = New-Object Security.Cryptography.Pkcs.ContentInfo -ArgumentList `
        (New-Object Security.Cryptography.Oid '1.2.840.113549.1.7.5'), ([Text.Encoding]::UTF8.GetBytes($Text))
    $cms = New-Object Security.Cryptography.Pkcs.SignedCms -ArgumentList $content, $true
    $signer = New-Object Security.Cryptography.Pkcs.CmsSigner -ArgumentList `
        ([Security.Cryptography.Pkcs.SubjectIdentifierType]::IssuerAndSerialNumber), $Certificate
    $signer.DigestAlgorithm = New-Object Security.Cryptography.Oid '2.16.840.1.101.3.4.2.1'
    $signer.IncludeOption = [Security.Cryptography.X509Certificates.X509IncludeOption]::EndCertOnly
    [void]$signer.SignedAttributes.Add((New-Object Security.Cryptography.Pkcs.Pkcs9SigningTime -ArgumentList ([DateTime]::UtcNow)))
    $sha = [Security.Cryptography.SHA256]::Create()
    $hash = $sha.ComputeHash($Certificate.RawData)
    $sha.Dispose()
    # SigningCertificateV2 { certs { ESSCertIDv2 { certHash } } }
    [byte[]]$reference = @(0x30, 0x26, 0x30, 0x24, 0x30, 0x22, 0x04, 0x20) + $hash
    [void]$signer.SignedAttributes.Add((New-Object Security.Cryptography.Pkcs.Pkcs9AttributeObject -ArgumentList '1.2.840.113549.1.9.16.2.47', $reference))
    # $false lets the token's driver ask for the PIN.
    $cms.ComputeSignature($signer, $false)
    [Convert]::ToBase64String($cms.Encode())
}

function Get-Problem($Failure) {
    if ($Failure.ErrorDetails -and $Failure.ErrorDetails.Message) {
        try { return (ConvertFrom-Json $Failure.ErrorDetails.Message).error } catch { }
    }
    $Failure.Exception.Message
}

function Send-Signatures($Settings) {
    $key = (New-Object Net.NetworkCredential -ArgumentList '', (ConvertTo-SecureString $Settings.key)).Password
    $request = @{ Headers = @{ Authorization = "Bearer $key" }; UseBasicParsing = $true; TimeoutSec = 60 }
    $api = "$($Settings.server)/api/e-invoicing/signer"
    $response = Invoke-WebRequest @request -Uri "$api/pending"
    # Read as UTF-8 here, because older PowerShell versions guess another encoding.
    $pending = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()))
    if (@($pending.documents).Count -eq 0) { return 0 }
    $seal = Get-Seals | Where-Object { $_.Thumbprint -eq $Settings.seal } | Select-Object -First 1
    if (-not $seal) { throw 'The company seal was not found. Plug in the USB token, or run with -Setup to choose again.' }
    $done = 0
    foreach ($document in $pending.documents) {
        # A cancelled PIN stops the round, so the driver does not ask again for every document.
        $signature = New-Signature $document.text $seal
        try {
            $body = @{ id = $document.id; signature = $signature } | ConvertTo-Json
            Invoke-WebRequest @request -Uri "$api/signatures" -Method Post -ContentType 'application/json' -Body $body | Out-Null
            Write-Host ("{0:HH:mm:ss}  {1} signed" -f (Get-Date), $document.number)
            $done++
        } catch {
            Write-Warning ("{0}: {1}" -f $document.number, (Get-Problem $_))
        }
    }
    $done
}

if ($Setup -or -not (Test-Path $SettingsPath)) { Save-Settings }
$settings = Get-Content -Raw -Path $SettingsPath | ConvertFrom-Json
Write-Host "Waiting for e-invoices from $($settings.server). Keep this window open; close it to stop."
while ($true) {
    $done = 0
    try { $done = Send-Signatures $settings }
    catch {
        Write-Warning (Get-Problem $_)
        if ($Once) { exit 1 }
    }
    if ($Once) { break }
    # More than one round can be waiting, so the next one follows at once.
    if ($done -eq 0) { Start-Sleep -Seconds 30 }
}
