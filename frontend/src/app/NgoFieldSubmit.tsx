import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { Camera, CheckCircle2, HeartPulse, Sprout, Trees, AlertTriangle } from 'lucide-react'
import {
  fetchPublicNgoProject,
  submitPublicNgoSurvivalCheck,
  submitPublicNgoUpdate,
  type PublicNgoProject,
} from '../services/chhayaApi'

export function NgoFieldSubmit() {
  const { token = '' } = useParams<{ token: string }>()
  const [project, setProject] = useState<PublicNgoProject | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [tab, setTab] = useState<'update' | 'survival'>('update')

  // Plantation update form
  const [zoneId, setZoneId] = useState('')
  const [treesPlanted, setTreesPlanted] = useState('50')
  const [plantationDate, setPlantationDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [description, setDescription] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)

  // Survival check form
  const [survZoneId, setSurvZoneId] = useState('')
  const [origTrees, setOrigTrees] = useState('100')
  const [survTrees, setSurvTrees] = useState('85')
  const [followUpDate, setFollowUpDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [survDesc, setSurvDesc] = useState('')
  const [survPhoto, setSurvPhoto] = useState<File | null>(null)

  const [submitting, setSubmitting] = useState(false)
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)

  useEffect(() => {
    if (!token) {
      setLoadError('Missing submission token.')
      setLoading(false)
      return
    }
    const ctrl = new AbortController()
    setLoading(true)
    fetchPublicNgoProject(token, ctrl.signal)
      .then((proj) => {
        if (!ctrl.signal.aborted) {
          setProject(proj)
          if (proj.zones.length > 0) {
            setZoneId(proj.zones[0].zone_id)
          }
          setLoading(false)
        }
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Invalid or revoked submission link.')
          setLoading(false)
        }
      })
    return () => ctrl.abort()
  }, [token])

  const handleSubmitUpdate = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitError(null)
    setSubmitSuccess(null)
    if (!zoneId) {
      setSubmitError('No project zone is available yet. Ask the coordinator to add a zone first.')
      return
    }
    setSubmitting(true)
    try {
      const fd = new FormData()
      fd.append('zone_id', zoneId)
      fd.append('trees_planted', treesPlanted)
      fd.append('plantation_date', plantationDate)
      fd.append('description', description.trim())
      if (photo) fd.append('photo', photo)
      const res = await submitPublicNgoUpdate(token, fd)
      setSubmitSuccess(`Submitted ${res.trees_planted.toLocaleString()} trees for ${res.zone_name} (Status: ${res.review_status}).`)
      setDescription('')
      setPhoto(null)
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit field update.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleSubmitSurvival = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitError(null)
    setSubmitSuccess(null)
    setSubmitting(true)
    try {
      const fd = new FormData()
      if (survZoneId) fd.append('zone_id', survZoneId)
      fd.append('original_trees_planted', origTrees)
      fd.append('surviving_trees', survTrees)
      fd.append('follow_up_date', followUpDate)
      fd.append('description', survDesc.trim())
      if (survPhoto) fd.append('photo', survPhoto)
      const res = await submitPublicNgoSurvivalCheck(token, fd)
      setSubmitSuccess(`Recorded survival check: ${res.surviving_trees}/${res.original_trees_planted} surviving (${res.survival_pct}%).`)
      setSurvDesc('')
      setSurvPhoto(null)
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit survival check.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="chhaya-app-bg min-h-screen px-3.5 py-6 pb-[max(2rem,env(safe-area-inset-bottom))] text-[var(--ink)] sm:px-5 sm:py-8">
      <div className="mx-auto max-w-2xl space-y-5">
        <div className="explore-panel p-5 sm:p-6">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
            <Sprout size={12} />
            <span>CHHAYA Field Update Portal</span>
          </div>

          {loading ? (
            <p className="mt-4 text-[13px] text-[var(--ink-2)]">Validating project submission link...</p>
          ) : loadError || !project ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-[14px] border border-[var(--heat)]/35 bg-[var(--heat)]/10 p-4 text-[13px] text-[var(--heat)]">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold">Link Unavailable</div>
                <p className="mt-0.5 text-[12px]">{loadError || 'This submission link is invalid or revoked.'}</p>
              </div>
            </div>
          ) : (
            <>
              <h1 className="font-display mt-2 text-2xl font-semibold text-[var(--ink)]">{project.project_name}</h1>
              <p className="mt-1 text-[13px] text-[var(--ink-2)]">
                Organisation: <strong className="text-[var(--ink)]">{project.organisation_name}</strong> · {project.location}
              </p>
              <div className="mt-3 flex flex-wrap gap-2 text-[11.5px] text-[var(--ink-2)]">
                <span className="inset-field rounded-full px-3 py-1">Area: {project.assigned_area_ha} ha</span>
                <span className="inset-field rounded-full px-3 py-1">
                  Target: {project.target_trees.toLocaleString()} trees
                </span>
                <span className="inset-field rounded-full px-3 py-1">
                  {project.start_date} → {project.expected_completion_date}
                </span>
              </div>

              {/* Form mode switch */}
              <div className="inset-field mt-5 flex w-full rounded-[14px] p-1 text-[12px] sm:inline-flex sm:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    setTab('update')
                    setSubmitError(null)
                    setSubmitSuccess(null)
                  }}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 font-semibold sm:flex-initial ${
                    tab === 'update' ? 'neo-btn-accent' : 'text-[var(--ink-2)]'
                  }`}
                >
                  <Trees size={13} className="shrink-0" /> Plantation Update
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('survival')
                    setSubmitError(null)
                    setSubmitSuccess(null)
                  }}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 font-semibold sm:flex-initial ${
                    tab === 'survival' ? 'neo-btn-accent' : 'text-[var(--ink-2)]'
                  }`}
                >
                  <HeartPulse size={13} className="shrink-0" /> Survival Check
                </button>
              </div>

              {submitSuccess && (
                <div className="mt-4 flex items-center gap-2 rounded-[12px] border border-[var(--accent)]/40 bg-[var(--accent)]/12 p-3 text-[12.5px] font-medium text-[var(--accent)]">
                  <CheckCircle2 size={16} className="shrink-0" />
                  <span>{submitSuccess}</span>
                </div>
              )}

              {submitError && (
                <div className="mt-4 rounded-[12px] border border-[var(--heat)]/35 bg-[var(--heat)]/10 p-3 text-[12.5px] text-[var(--heat)]">
                  {submitError}
                </div>
              )}

              {tab === 'update' ? (
                <form onSubmit={handleSubmitUpdate} className="mt-4 space-y-3.5">
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[var(--ink-2)]">Zone</label>
                    <select
                      required
                      value={zoneId}
                      onChange={(e) => setZoneId(e.target.value)}
                      className="inset-field h-10 w-full rounded-[10px] px-3 text-[13px] text-[var(--ink)] outline-none"
                    >
                      {project.zones.length === 0 ? (
                        <option value="">No zones created yet</option>
                      ) : (
                        project.zones.map((z) => (
                          <option key={z.zone_id} value={z.zone_id}>
                            {z.zone_name} ({z.assigned_area_ha} ha · target {z.target_trees} trees)
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--ink-2)]">Trees Planted</label>
                      <input
                        required
                        type="number"
                        min="1"
                        value={treesPlanted}
                        onChange={(e) => setTreesPlanted(e.target.value)}
                        className="inset-field h-10 w-full rounded-[10px] px-3 text-[13px] text-[var(--ink)] outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--ink-2)]">Plantation Date</label>
                      <input
                        required
                        type="date"
                        value={plantationDate}
                        onChange={(e) => setPlantationDate(e.target.value)}
                        className="inset-field h-10 w-full rounded-[10px] px-3 text-[13px] text-[var(--ink)] outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[var(--ink-2)]">Work Description</label>
                    <textarea
                      required
                      minLength={3}
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Species planted, watering arrangement, site conditions..."
                      className="inset-field w-full rounded-[10px] p-3 text-[13px] text-[var(--ink)] outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--ink-2)]">
                      <Camera size={13} /> Photograph Upload (JPG, PNG, WEBP · max 5 MB)
                    </label>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
                      className="inset-field w-full rounded-[10px] p-2 text-[12px] text-[var(--ink)]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="neo-btn-accent w-full rounded-[12px] py-2.5 text-[13px] font-semibold disabled:opacity-50"
                  >
                    {submitting ? 'Submitting...' : 'Submit Plantation Update'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleSubmitSurvival} className="mt-4 space-y-3.5">
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[var(--ink-2)]">Zone (optional)</label>
                    <select
                      value={survZoneId}
                      onChange={(e) => setSurvZoneId(e.target.value)}
                      className="inset-field h-10 w-full rounded-[10px] px-3 text-[13px] text-[var(--ink)] outline-none"
                    >
                      <option value="">Whole project</option>
                      {project.zones.map((z) => (
                        <option key={z.zone_id} value={z.zone_id}>
                          {z.zone_name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--ink-2)]">
                        Original Trees Planted
                      </label>
                      <input
                        required
                        type="number"
                        min="1"
                        value={origTrees}
                        onChange={(e) => setOrigTrees(e.target.value)}
                        className="inset-field h-10 w-full rounded-[10px] px-3 text-[13px] text-[var(--ink)] outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--ink-2)]">Surviving Trees</label>
                      <input
                        required
                        type="number"
                        min="0"
                        value={survTrees}
                        onChange={(e) => setSurvTrees(e.target.value)}
                        className="inset-field h-10 w-full rounded-[10px] px-3 text-[13px] text-[var(--ink)] outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--ink-2)]">Follow-up Date</label>
                      <input
                        required
                        type="date"
                        value={followUpDate}
                        onChange={(e) => setFollowUpDate(e.target.value)}
                        className="inset-field h-10 w-full rounded-[10px] px-3 text-[13px] text-[var(--ink)] outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[var(--ink-2)]">Description</label>
                    <textarea
                      required
                      minLength={3}
                      rows={3}
                      value={survDesc}
                      onChange={(e) => setSurvDesc(e.target.value)}
                      placeholder="Sapling health, mortality reasons, watering status..."
                      className="inset-field w-full rounded-[10px] p-3 text-[13px] text-[var(--ink)] outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--ink-2)]">
                      <Camera size={13} /> Photograph Upload (JPG, PNG, WEBP · max 5 MB)
                    </label>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => setSurvPhoto(e.target.files?.[0] ?? null)}
                      className="inset-field w-full rounded-[10px] p-2 text-[12px] text-[var(--ink)]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="neo-btn-accent w-full rounded-[12px] py-2.5 text-[13px] font-semibold disabled:opacity-50"
                  >
                    {submitting ? 'Submitting...' : 'Submit Survival Check'}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
