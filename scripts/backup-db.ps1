# Karizmi PostgreSQL Backup & Restore Drill Script (Phase 3)
# Jalankan: .\scripts\backup-db.ps1 -Action backup | restore -BackupFile .\backups\...
param(
  [ValidateSet("backup", "restore")]
  [string]$Action = "backup",
  [string]$Container = "karizmi-postgres",
  [string]$DbName = "karizmi",
  [string]$DbUser = "karizmi_admin",
  [string]$BackupFile = ""
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path ".\backups" | Out-Null

if ($Action -eq "backup") {
  $ts = Get-Date -Format "yyyyMMdd-HHmmss"
  $out = ".\backups\karizmi-$ts.dump"
  Write-Host "Membuat backup konsisten (custom format) ke $out ..."
  docker exec $Container pg_dump -U $DbUser -d $DbName -Fc | Set-Content -Path $out -AsByteStream
  $size = (Get-Item $out).Length
  Write-Host "Selesai: $out ($size byte). Uji restore berkala untuk verifikasi RPO/RTO."
} else {
  if (-not $BackupFile -or -not (Test-Path $BackupFile)) {
    throw "Sebutkan -BackupFile yang valid untuk simulasi restore."
  }
  Write-Host "Memulihkan $BackupFile ke database $DbName pada $Container ..."
  Get-Content -Path $BackupFile -AsByteStream -Raw | docker exec -i $Container pg_restore -U $DbUser -d $DbName --clean --if-exists --no-owner
  Write-Host "Restore selesai. Lakukan verifikasi jumlah receipt & revisi ter-ACK."
}
