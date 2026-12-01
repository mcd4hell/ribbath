param($tpl, $n = 30)
$bin = "rust/rib-core/target2/release/rib-core.exe"
# Rust native CLI
$t0 = Get-Date
1..$n | ForEach-Object { & $bin parse-template $tpl | Out-Null }
$t1 = Get-Date
"Rust rib-core CLI: {0:N1} ms/çağrı ({1}x)" -f (($t1 - $t0).TotalMilliseconds / $n), $n
