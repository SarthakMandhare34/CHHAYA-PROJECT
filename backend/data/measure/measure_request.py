#!/usr/bin/env python3
"""Measure a single HTTP request with curl-style timing breakdown."""
import sys
import time
import json
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

def measure(url: str, timeout: int = 300):
    """Make request and return timing breakdown."""
    t_start = time.perf_counter()
    
    try:
        req = Request(url)
        req.add_header('User-Agent', 'CHHAYA-Measure/1.0')
        
        t_dns = time.perf_counter()
        with urlopen(req, timeout=timeout) as response:
            t_connect = time.perf_counter()
            t_first_byte = time.perf_counter()
            
            body = response.read()
            t_total = time.perf_counter()
            
            headers = dict(response.headers)
            status = response.status
            
            return {
                "status": status,
                "success": True,
                "time_dns_ms": round((t_dns - t_start) * 1000, 2),
                "time_connect_ms": round((t_connect - t_dns) * 1000, 2),
                "time_starttransfer_ms": round((t_first_byte - t_start) * 1000, 2),
                "time_total_ms": round((t_total - t_start) * 1000, 2),
                "content_length": len(body),
                "server_timing": headers.get("Server-Timing", ""),
                "body_preview": body[:200].decode('utf-8', errors='ignore') if body else "",
            }
    except HTTPError as e:
        t_total = time.perf_counter()
        return {
            "status": e.code,
            "success": False,
            "time_total_ms": round((t_total - t_start) * 1000, 2),
            "error": str(e),
        }
    except URLError as e:
        t_total = time.perf_counter()
        return {
            "status": 0,
            "success": False,
            "time_total_ms": round((t_total - t_start) * 1000, 2),
            "error": str(e.reason),
        }
    except Exception as e:
        t_total = time.perf_counter()
        return {
            "status": 0,
            "success": False,
            "time_total_ms": round((t_total - t_start) * 1000, 2),
            "error": str(e),
        }

if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("Usage: measure_request.py <url> <output_file> [timeout_seconds]")
        sys.exit(1)
    
    url = sys.argv[1]
    out_file = sys.argv[2]
    timeout = int(sys.argv[3]) if len(sys.argv) > 3 else 300
    
    result = measure(url, timeout)
    result["url"] = url
    result["timestamp"] = time.time()
    
    with open(out_file, "w") as f:
        json.dump(result, f, indent=2)
    
    print(f"Status: {result['status']}, Total: {result['time_total_ms']:.0f} ms")
