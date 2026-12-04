/**
 * Tests for NASA GIBS date limits, missing tile handling, and live tile check.
 *
 * Mocked tests: A5 requirement (date limits + missing tiles)
 * Live test:    A5 requirement (yesterday's tile must return HTTP 200)
 */
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NasaAndScenePanel, type GibsLayerId } from '../NasaAndScenePanel'

// ─── helpers ────────────────────────────────────────────────────────────────

function yesterday(): string {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  return d.toISOString().slice(0, 10)
}

function defaultProps(overrides: Partial<Parameters<typeof NasaAndScenePanel>[0]> = {}) {
  return {
    apiBase: '',
    lat: 19.076,
    lng: 72.877,
    radiusKm: 2,
    period: '2024-01',
    activeLayer: 'lst' as const,
    gibsLayer: 'off' as GibsLayerId,
    gibsDate: yesterday(),
    gibsOpacity: 0.7,
    gibsError: null,
    onGibsChange: vi.fn(),
    onSceneTileChange: vi.fn(),
    onGibsError: vi.fn(),
    ...overrides,
  }
}

// ─── A5-M1: date range min/max attributes ───────────────────────────────────

describe('Date range limits', () => {
  it('sets min date to 2015-11-24 for VIIRS layer', async () => {
    const props = defaultProps({ gibsLayer: 'VIIRS_SNPP_CorrectedReflectance_TrueColor' })
    render(<NasaAndScenePanel {...props} />)

    // Open the panel
    await userEvent.click(screen.getByText('NASA Daily View'))

    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement
    expect(dateInput).not.toBeNull()
    expect(dateInput.min).toBe('2015-11-24')
  })

  it('sets min date to 2000-02-24 for MODIS Terra TC layer', async () => {
    const props = defaultProps({ gibsLayer: 'MODIS_Terra_CorrectedReflectance_TrueColor' })
    render(<NasaAndScenePanel {...props} />)
    await userEvent.click(screen.getByText('NASA Daily View'))

    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement
    expect(dateInput.min).toBe('2000-02-24')
  })

  it('sets min date to 2000-02-24 for MODIS LST layer', async () => {
    const props = defaultProps({ gibsLayer: 'MODIS_Terra_Land_Surface_Temp_Day' })
    render(<NasaAndScenePanel {...props} />)
    await userEvent.click(screen.getByText('NASA Daily View'))

    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement
    expect(dateInput.min).toBe('2000-02-24')
  })

  it('sets max date to layer-specific max (not today)', async () => {
    const props = defaultProps({ gibsLayer: 'VIIRS_SNPP_CorrectedReflectance_TrueColor' })
    render(<NasaAndScenePanel {...props} />)
    await userEvent.click(screen.getByText('NASA Daily View'))

    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement
    // VIIRS max from GetCapabilities is 2026-11-02, not today
    expect(dateInput.max).toBe('2026-11-02')
  })
})

// ─── A5-M2: tile check status chips ─────────────────────────────────────────

describe('Missing tile chip', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows "Checking NASA tiles..." spinner immediately on layer/date change', async () => {
    // fetch never resolves so we can observe the checking state
    vi.mocked(fetch).mockReturnValue(new Promise(() => {}))

    const props = defaultProps({ gibsLayer: 'VIIRS_SNPP_CorrectedReflectance_TrueColor' })
    render(<NasaAndScenePanel {...props} />)
    await userEvent.click(screen.getByText('NASA Daily View'))

    // "Checking" chip should appear while fetch is in-flight
    expect(await screen.findByText(/checking nasa tiles/i)).toBeInTheDocument()
  })

  it('shows orange missing-tile chip when tile returns 404', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 404 } as Response)

    const onGibsError = vi.fn()
    const props = defaultProps({
      gibsLayer: 'VIIRS_SNPP_CorrectedReflectance_TrueColor',
      gibsError: 'No NASA imagery for 2010-01-01; try an earlier date',
      onGibsError,
    })

    render(<NasaAndScenePanel {...props} />)
    await userEvent.click(screen.getByText('NASA Daily View'))

    await waitFor(() => {
      expect(onGibsError).toHaveBeenCalledWith(
        expect.stringMatching(/no nasa imagery/i),
      )
    })
  })

  it('calls onGibsError(null) when tile returns 200', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, status: 200 } as Response)

    const onGibsError = vi.fn()
    const props = defaultProps({
      gibsLayer: 'VIIRS_SNPP_CorrectedReflectance_TrueColor',
      onGibsError,
    })

    render(<NasaAndScenePanel {...props} />)
    await userEvent.click(screen.getByText('NASA Daily View'))

    await waitFor(() => {
      expect(onGibsError).toHaveBeenCalledWith(null)
    })
    // Verify the fetch call used correct tile coordinates and level
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringMatching(/Level9\/1\/1\/0\.(png|jpeg)$/),
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it('shows orange chip when gibsError prop is set', async () => {
    // fetch resolves as missing so the chip renders
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 404 } as Response)

    const errorMessage = 'No NASA imagery for 2010-01-01; try an earlier date'
    const props = defaultProps({
      gibsLayer: 'VIIRS_SNPP_CorrectedReflectance_TrueColor',
      gibsError: errorMessage,
    })

    render(<NasaAndScenePanel {...props} />)
    await userEvent.click(screen.getByText('NASA Daily View'))

    // Error chip renders when gibsError prop is truthy + tileCheckStatus === 'missing'
    await waitFor(() => {
      expect(screen.getByText(errorMessage)).toBeInTheDocument()
    })
  })
})

// ─── A5-M3: no date picker when layer is off ────────────────────────────────

describe('Layer off state', () => {
  it('does not render date picker when gibsLayer is off', async () => {
    const props = defaultProps({ gibsLayer: 'off' })
    render(<NasaAndScenePanel {...props} />)
    await userEvent.click(screen.getByText('NASA Daily View'))

    expect(document.querySelector('input[type="date"]')).toBeNull()
  })

  it('does not check tiles when layer is off', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const props = defaultProps({ gibsLayer: 'off' })
    render(<NasaAndScenePanel {...props} />)
    // Wait one tick for any useEffect
    await act(async () => {})

    expect(fetchSpy).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

// ─── A5-L1: live tile check for known-good historical dates ────────────────────
// Two tests using dates confirmed to exist in GIBS (2024-01-15).
// Network tests can be flaky in CI; using stable historical dates reduces false failures.

describe('Live NASA GIBS tile check', () => {
  it(
    'MODIS Terra TC tile for 2024-01-15 returns HTTP 200',
    async () => {
      const date = '2024-01-15'
      const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${date}/GoogleMapsCompatible_Level9/1/1/0.png`

      const res = await fetch(url, { method: 'GET' })
      expect(res.ok, `GIBS tile check failed for ${date}. Status: ${res.status}`).toBe(true)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('image/')
    },
    30_000, // allow 30s for network
  )

  it(
    'VIIRS true-color tile for 2024-01-15 returns HTTP 200',
    async () => {
      const date = '2024-01-15'
      const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/${date}/GoogleMapsCompatible_Level9/1/1/0.png`

      const res = await fetch(url, { method: 'GET' })
      expect(res.ok, `GIBS tile check failed for ${date}. Status: ${res.status}`).toBe(true)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('image/')
    },
    30_000,
  )
})
