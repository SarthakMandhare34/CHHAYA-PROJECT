$python = "D:\CHAAYA\backend\.venv\Scripts\python.exe"
$measureDir = "D:\CHAAYA\backend\data\measure"
Write-Host "Starting Thakurli units at $(Get-Date -Format 'HH:mm:ss')"
& $python "$measureDir\measure_request.py" `
  "http://localhost:8000/api/v1/local/units?lat=19.2227&lng=73.1104&r=3&period=summer" `
  "$measureDir\thakurli_units_result.json" 300
Write-Host "Finished at $(Get-Date -Format 'HH:mm:ss')"
Get-Content "$measureDir\thakurli_units_result.json" | ConvertFrom-Json | Select-Object status, time_total_ms, server_timing, content_length
