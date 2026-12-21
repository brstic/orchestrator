# The trial run of a Windows app before the office offers it (scripts/try-windows.mjs; docs/DOWNLOADS.md).
# Runs on the Windows test computer, in C:\orch-test only. ASCII only (PowerShell 5.1).
#   powershell -NoProfile -ExecutionPolicy Bypass -File try-app.ps1 -Zip <zip> -Dir <folder> -Office <https url> [-Seconds 40]
# Unpacks the zip into -Dir, starts Orchestrator.exe with a profile of its own inside -Dir (not the login, settings or
# agent of anybody on this computer: no updates, no agent, no keychain), lets it reach the office with a token that
# cannot work (the office answering "not accepted" proves the app reached it, and nothing secret is sent), stops it
# by its PID and deletes everything it made. The last line printed is the result: "PASS ..." or "FAIL ...".
param([string]$Zip, [string]$Dir, [string]$Office, [int]$Seconds = 40)
$ErrorActionPreference = 'Stop'
$root = 'C:\orch-test'
if (-not $Dir.StartsWith("$root\try-") -or -not $Zip.StartsWith("$root\try-")) { Write-Output 'FAIL the folder must be C:\orch-test\try-*'; exit 1 }
$result = 'FAIL nothing happened'
$proc = $null
$watch = @($env:APPDATA, $env:LOCALAPPDATA)
$before = @{}
foreach ($w in $watch) { $before[$w] = @(Get-ChildItem -Force -Name $w) }
try {
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  & tar.exe -xf $Zip -C $Dir
  if ($LASTEXITCODE -ne 0) { throw "the zip could not be unpacked (tar $LASTEXITCODE)" }
  $exe = Get-ChildItem -Path $Dir -Recurse -Filter 'Orchestrator.exe' | Select-Object -First 1
  if (-not $exe) { throw 'no Orchestrator.exe in the zip' }
  $profile = Join-Path $Dir 'profile'
  $out = Join-Path $Dir 'result.txt'
  New-Item -ItemType Directory -Force -Path $profile | Out-Null
  $env:ORCH_USER_DATA = $profile
  $env:ORCH_NO_UPDATES = '1'
  $env:ORCH_NO_PERSONAL_HOST = '1'
  $env:ORCH_NO_KEYCHAIN = '1'
  $env:ORCH_HIDDEN = '1'
  $env:ORCH_NO_CLOSE_CONFIRM = '1'
  $env:ORCH_SMOKE_RESULT = $out
  $bad = 'orch_owner_trial-run-not-a-token'
  $env:ORCH_SMOKE_CONNECT = (@{ url = $Office; token = $bad; badToken = $bad } | ConvertTo-Json -Compress)
  $proc = Start-Process -FilePath $exe.FullName -PassThru -WorkingDirectory $exe.DirectoryName
  $deadline = (Get-Date).AddSeconds($Seconds)
  $seen = ''
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    if (Test-Path $out) {
      $seen = (Get-Content -Raw $out)
      if ($seen -match 'wrong token: .+') { break }
    }
    if ($proc.HasExited) { break }
  }
  $line = ([regex]::Match($seen, 'wrong token: (.*)')).Groups[1].Value.Trim()
  if ($line -match 'The server answered, but it did not accept') { $result = 'PASS the app started and reached the office' }
  elseif ($line) { $result = "FAIL the app started but did not reach the office: $line" }
  elseif ($proc.HasExited) { $result = "FAIL the app closed by itself (exit $($proc.ExitCode))" }
  else { $result = "FAIL no answer from the app within $Seconds s" }
} catch {
  $result = "FAIL $($_.Exception.Message)"
} finally {
  if ($proc -and -not $proc.HasExited) { & taskkill.exe /PID $proc.Id /T /F 2>&1 | Out-Null }
  Start-Sleep -Seconds 3
  foreach ($i in 1..5) {
    try { if (Test-Path $Dir) { Remove-Item -Recurse -Force $Dir }; break } catch { Start-Sleep -Seconds 2 }
  }
  if (Test-Path $Zip) { Remove-Item -Force $Zip }
  $left = @()
  if (Test-Path $Dir) { $left += $Dir }
  foreach ($w in $watch) { foreach ($n in @(Get-ChildItem -Force -Name $w)) { if ($before[$w] -notcontains $n -and $n -match 'orchestrator') { $left += (Join-Path $w $n) } } }
  if ($left.Count) { $result = "$result; LEFT BEHIND: $($left -join ', ')" }
}
Write-Output $result
if ($result.StartsWith('PASS') -and -not $left.Count) { exit 0 } else { exit 1 }
