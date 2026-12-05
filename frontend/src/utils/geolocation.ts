export type GeolocationFailureCode =
  | 'unsupported'
  | 'insecure_context'
  | 'permission_denied'
  | 'position_unavailable'
  | 'timeout'

export type GeolocationOutcome =
  | {
      ok: true
      lat: number
      lng: number
      accuracy: number
    }
  | {
      ok: false
      code: GeolocationFailureCode
      message: string
    }

function requestPosition(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options)
  })
}

/**
 * Cross-platform device location detection (Android, iPhone Safari, Desktop browsers).
 * - Verifies HTTPS / localhost secure context (required on iOS Safari & Android Chrome)
 * - Checks Permissions API when supported without breaking Safari
 * - Tries high-accuracy GPS first (maximumAge: 0), then falls back to network/Wi-Fi
 *   only when GPS hardware times out or is unavailable indoors/on desktop
 * - Never returns hardcoded or fallback coordinates
 */
export async function detectCurrentPosition(): Promise<GeolocationOutcome> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      ok: false,
      code: 'unsupported',
      message: 'Geolocation is not supported by this browser.',
    }
  }

  if (!window.isSecureContext) {
    return {
      ok: false,
      code: 'insecure_context',
      message:
        'Live GPS detection requires HTTPS or localhost. On Android/iPhone, open this site over HTTPS (or localhost port-forwarding) to allow location access.',
    }
  }

  try {
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({ name: 'geolocation' })
      if (status.state === 'denied') {
        return {
          ok: false,
          code: 'permission_denied',
          message:
            'Location permission is blocked. Enable Location for this site in your browser settings (Safari/Chrome/Brave) and device Location Services, then try again.',
        }
      }
    }
  } catch {
    // Older iOS Safari or restricted WebViews may throw on Permissions API; continue to getCurrentPosition
  }

  try {
    const pos = await requestPosition({
      enableHighAccuracy: true,
      timeout: 10_000,
      maximumAge: 0,
    })
    return {
      ok: true,
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
    }
  } catch (err) {
    const geoErr = err as GeolocationPositionError | undefined
    if (geoErr?.code === 1) {
      return {
        ok: false,
        code: 'permission_denied',
        message:
          'Location permission denied. Allow Location access in your browser/device settings or search for your area manually.',
      }
    }

    // Retry once without strict GPS hardware requirement (helps indoors on iPhone/Android & on Windows desktops)
    try {
      const pos = await requestPosition({
        enableHighAccuracy: false,
        timeout: 10_000,
        maximumAge: 0,
      })
      return {
        ok: true,
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
      }
    } catch (fallbackErr) {
      const fbErr = fallbackErr as GeolocationPositionError | undefined
      if (fbErr?.code === 1) {
        return {
          ok: false,
          code: 'permission_denied',
          message:
            'Location permission denied. Allow Location access in your browser/device settings or search manually.',
        }
      }
      if (fbErr?.code === 3) {
        return {
          ok: false,
          code: 'timeout',
          message:
            'Location request timed out. Ensure GPS / Windows Location Services are turned on (or try Chrome/Edge/Safari over HTTPS), or search manually.',
        }
      }
      return {
        ok: false,
        code: 'position_unavailable',
        message:
          'Device location is unavailable (note: Brave blocks desktop network geolocation by default, and Windows Location Services must be enabled). Search or drop a pin on the map instead.',
      }
    }
  }
}
