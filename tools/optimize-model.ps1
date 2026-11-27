# Optimises a source GLB for the web without touching the node hierarchy:
# dedup -> prune -> texture resize -> WebP -> Meshopt (16-bit positions and normals so paint reflections stay clean).
# usage: powershell -File tools/optimize-model.ps1 -In <src.glb> -Out <public/models/x.glb> [-TexSize 2048]
param(
  [Parameter(Mandatory = $true)][string]$In,
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$TexSize = 2048,
  [int]$Quality = 92
)
$ErrorActionPreference = 'Stop'
[System.Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal'
$env:NODE_OPTIONS = '--max-old-space-size=2048'
$cli = '@gltf-transform/cli@4.5.1'
$tmp = Join-Path ([IO.Path]::GetDirectoryName((Resolve-Path -LiteralPath $In))) '_opt_tmp'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$a = Join-Path $tmp 'a.glb'
$b = Join-Path $tmp 'b.glb'

function Step([string[]]$cliArgs) {
  & npx --yes $cli @cliArgs | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "gltf-transform failed: $($cliArgs -join ' ')" }
}

Step @('dedup', $In, $a)
Step @('prune', $a, $b, '--keep-leaves', 'true')
Step @('resize', $b, $a, '--width', "$TexSize", '--height', "$TexSize")
Step @('webp', $a, $b, '--quality', "$Quality")
Step @('meshopt', $b, $Out, '--level', 'medium', '--quantize-position', '16', '--quantize-normal', '16', '--quantize-texcoord', '14')

Remove-Item -LiteralPath $tmp -Recurse -Force
$inMb = [math]::Round((Get-Item -LiteralPath $In).Length / 1MB, 2)
$outMb = [math]::Round((Get-Item -LiteralPath $Out).Length / 1MB, 2)
Write-Output "optimised: $inMb MB -> $outMb MB  ($Out)"
