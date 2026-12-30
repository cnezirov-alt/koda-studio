# Creates a Desktop shortcut (.lnk) for Koda Studio.
# The NSIS installer already creates one (createDesktopShortcut: true); this is a
# manual backup that points at the built/unpacked executable.
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop 'Koda Studio.lnk'

# 1) Prefer an installed/unpacked exe.
$exe = Get-ChildItem -Path (Join-Path $root 'release') -Recurse -Filter 'Koda Studio.exe' -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -match 'win-unpacked' } |
  Select-Object -First 1 -ExpandProperty FullName

if (-not $exe) {
  # 2) Fallback: a shortcut that launches the dev app via npm.
  $npm = (Get-Command npm -ErrorAction SilentlyContinue).Source
  if ($npm) {
    Write-Host 'Qablaşdırılmış exe tapılmadı — dev rejimə qısayol yaradılır (əvvəlcə `npm run dist:dir` tövsiyə olunur).'
    $ws = New-Object -ComObject WScript.Shell
    $s = $ws.CreateShortcut($lnk)
    $s.TargetPath = "$env:ComSpec"
    $s.Arguments = "/c cd /d `"$root`" && npm run dev"
    $s.WorkingDirectory = $root
    $s.IconLocation = "$env:ComSpec,0"
    $s.Description = 'Koda Studio (dev)'
    $s.Save()
    Write-Host "Qısayol yaradıldı: $lnk"
    exit 0
  }
  throw 'Nə qablaşdırılmış exe, nə də npm tapıldı. Əvvəlcə `npm run dist:dir` işlət.'
}

$ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut($lnk)
$s.TargetPath = $exe
$s.WorkingDirectory = Split-Path -Parent $exe
$s.IconLocation = "$exe,0"
$s.Description = 'Koda Studio — Yerli AI İş Stansiyası'
$s.Save()
Write-Host "Qısayol yaradıldı: $lnk -> $exe"
