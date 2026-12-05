$python = "D:\CHAAYA\backend\.venv\Scripts\python.exe"
$measureDir = "D:\CHAAYA\backend\data\measure"
$url = "http://localhost:8000/api/v1/local/summary?lat=51.5074&lng=-0.1278&r=3&period=summer"
$out = "$measureDir\london_summary_cold.json"
Write-Host "Starting at $(Get-Date -Format 'HH:mm:ss')"
& $python "$measureDir\measure_request.py" $url $out 300
Write-Host "Finished at $(Get-Date -Format 'HH:mm:ss')"
Get-Content $out
