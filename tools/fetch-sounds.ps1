# Downloads the source recordings (Sonniss #GameAudioGDC bundles, Pole Position Production samples)
# from the archive.org mirrors into assets-src/sounds. Sequential, resumable, verified by size, low priority.
# Licence: assets-src/sounds/_license/Sonniss-GDC-License.pdf (royalty-free, commercial use allowed).
param([string]$Only = '')
$ErrorActionPreference = 'Continue'
$root = Join-Path (Split-Path -Parent $PSScriptRoot) 'assets-src\sounds'
[System.Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal'

$y2016 = 'sonniss-gdc-2016-game-audio-bundle-normalized'
$y2017 = 'sonniss-gdc-2017-game-audio-bundle-normalized'
$y2018 = 'sonniss-gdc-2018-game-audio-bundle-normalized'
$y2019 = 'sonniss-gdc-2019-game-audio-bundle-normalized'
$y2020 = 'sonniss-gdc-2020-game-audio-bundle-normalized'
$all = 'alexander-kopeikin-moscow-ambience' # every bundle in one item ("Sonniss free packs")

$files = @(
  @{ item = $y2017; src = 'Pole Position - Ford Ltd Crown Victoria 1990/Ford_LTD_t11_foley_gear_shifter_ext_RSM191_XY.wav'; dst = 'shared\gear_shifter_foley.wav' },
  @{ item = $y2020; src = 'Pole Position - Porsche 997 GT3 RS 2008/Porsche, 997, GT3, t9, Var SFX, Horn, Various, Engine, Left, PZM.wav'; dst = 'porsche-911\997gt3_horn.wav' },
  @{ item = $y2020; src = 'Pole Position - Lamborghini Aventador 2014/lamborghini_aventador_t18_onbrd_horn_various_exhaust_right_DPA4062.wav'; dst = 'aventador\aventador_horn.wav' },
  @{ item = $y2019; src = 'Pole Position - Aston Martin DB9 2017/Aston_Martin_DB9_t11_Var_SFX_Horn_Various_Engine_Intake_Left_DPA4062.wav'; dst = 'aston-db9\db9_horn.wav' },
  @{ item = $y2017; src = 'Pole Position - Alfa Romeo 4C 2016/Alfa_4C_t16_onbrd_foley_horn_DPA4061_interior.wav'; dst = 'shared\alfa4c_horn.wav' },
  @{ item = $y2019; src = 'Pole Position - Aston Martin DB9 2017/Aston_Martin_DB9_t7_Onbrd_Start_Idle_Blips_Steadies_in_Neutral_Off_Engine_Right_DPA4062.wav'; dst = 'aston-db9\db9_onb_start_idle_blips_steadies_off.wav' },
  @{ item = $y2020; src = 'Pole Position - BMW M4 2014/BMW_M4_t7_Ext_Start_Idle_Blips_Steady_in_Netural_Off_XY_RSM191.wav'; dst = 'bmw-m4\m4_ext_start_idle_blips_steady_off.wav' },
  @{ item = $y2020; src = 'Pole Position - BMW M4 2014/BMW_M4_t4_Onbrd_Drive_Gearshifts_Engine_Center_DPA4061.wav'; dst = 'bmw-m4\m4_onb_drive_gearshifts_engine.wav' },
  @{ item = $y2019; src = 'Pole Position - Mazda RX-7 1990/Mazda_RX7_t7_Ext_Idle_Blips_Steadies_in_Neutral_Off_Wide_AB_CMC6.wav'; dst = 'mazda-rx7\rx7_ext_idle_blips_steadies_off.wav' },
  @{ item = $y2020; src = 'Pole Position - Lamborghini Aventador 2014/lamborghini_aventador_t14_onbrd_start_drive_ramps_stop_off_exhaust_right_DPA4062.wav'; dst = 'aventador\aventador_onb_start_drive_ramps_stop_off_exhaust.wav' },
  @{ item = $y2016; src = 'Pole Position Production - Porsche 911 SC 1981/Porsche_911_SC_-81_t5_onboard_driving_constant_rpms_exhausts.wav'; dst = 'porsche-911\911sc_onb_constant_rpms_exhausts.wav' },
  @{ item = $y2019; src = 'Pole Position - Mazda RX-7 1990/Mazda_RX7_t3_Onbrd_Start_Fast_Drive_Stop_Reverse_Drive_Stop_Interior_Mix.wav'; dst = 'mazda-rx7\rx7_onb_start_drive_interior.wav' },
  @{ item = $y2020; src = 'Pole Position - Porsche 911 ST 1972/Porsche, 911, ST, t19, Onbrd, Idle, Various, Interior, AMBEO2.wav'; dst = 'porsche-911\911st_onb_idle_interior.wav' },
  @{ item = $all; src = 'Pole Position - Camaro ZL1 2014/Camaro_ZL1_t11_Onbrd_On_Idle_Blips_Off_Exhaust_Mix.wav'; dst = 'camaro-zl1\zl1_onb_on_idle_blips_off_exhaust.wav' },
  @{ item = $all; src = 'Pole Position - Camaro ZL1 2014/Camaro_ZL1_t5_Onbrd_Drive_Ramps_Stop_Off_Exhaust_Center_DPA4062.wav'; dst = 'camaro-zl1\zl1_onb_drive_ramps_stop_off_exhaust.wav' },
  @{ item = $all; src = 'Pole Position - Corvette C7 Z06 2016/Corvette_C7_t10_Var_SFX_Horn_Various_XY_RSM191.wav'; dst = 'corvette-c7\c7_horn.wav' },
  @{ item = $y2016; src = 'Pole Position Production - Skoda Octavia 1.6 (2008)/Skoda_Octavia_1.6_t1_onboard_start_stop_idle_blip_steadies_Exhaust_Catalysator.wav'; dst = 'nexia2\skoda_onb_start_idle_blips_steadies_off_exhaust.wav' },
  @{ item = $y2019; src = 'Pole Position - Peugeot 307 SW 2004/peugeot_307_sw_t23_onbrd_horn_various_AMBEO_1.wav'; dst = 'peugeot-307\peugeot307_horn.wav' },
  @{ item = $y2018; src = 'Pole Position - Skids & Screeches Tarmac/Skids_Tarmac_t4_exterior_skidding_in_circles_MKH8060_stand.flac'; dst = 'skids\skids_t4_circles.flac' }
)

function Get-RemoteSize([string]$url) {
  $head = & curl.exe -sIL --max-time 40 -A 'asset-fetch/1.0' $url
  $len = ($head | Select-String -Pattern '^content-length:\s*(\d+)' -AllMatches | ForEach-Object { $_.Matches } | Select-Object -Last 1)
  if ($len) { return [int64]$len.Groups[1].Value }
  return -1
}

foreach ($f in $files) {
  if ($Only -and ($f.dst -notmatch $Only)) { continue }
  $dst = Join-Path $root $f.dst
  if (Test-Path -LiteralPath "$dst.ok") { Write-Output "SKIP $($f.dst)"; continue }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dst) | Out-Null
  $path = ($f.src -split '/' | ForEach-Object { [uri]::EscapeDataString($_) }) -join '/'
  $url = "https://archive.org/download/$($f.item)/$path"
  $want = Get-RemoteSize $url
  Write-Output "GET $($f.dst)  expect $([math]::Round($want / 1MB, 1)) MB"
  $done = $false
  for ($try = 1; $try -le 12 -and -not $done; $try++) {
    $have = if (Test-Path -LiteralPath $dst) { (Get-Item -LiteralPath $dst).Length } else { 0 }
    if ($want -gt 0 -and $have -eq $want) { $done = $true; break }
    if ($want -gt 0 -and $have -gt $want) { Remove-Item -LiteralPath $dst -Force }
    & curl.exe -L -sS --max-time 900 -C - -A 'asset-fetch/1.0' -o $dst $url 2>&1 | Out-Null
    $have = if (Test-Path -LiteralPath $dst) { (Get-Item -LiteralPath $dst).Length } else { 0 }
    if ($want -gt 0 -and $have -eq $want) { $done = $true } else { Start-Sleep -Seconds 4 }
  }
  if ($done) {
    Set-Content -LiteralPath "$dst.ok" -Value $url -Encoding utf8
    Write-Output "OK  $($f.dst)  $([math]::Round((Get-Item -LiteralPath $dst).Length / 1MB, 1)) MB"
  } else {
    Write-Output "FAILED $($f.dst)"
  }
}
Write-Output 'DONE'
