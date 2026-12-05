import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  HeartPulse,
  Link2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sprout,
  Trees,
  Unlink,
} from 'lucide-react'
import {
  addFieldZone,
  createFieldProject,
  fetchFieldProjects,
  regenerateFieldProjectToken,
  resolveUploadUrl,
  revokeFieldProjectToken,
  updateFieldUpdateStatus,
  type CollaborationRecord,
  type FieldProject,
  type FieldReviewStatus,
  type OrganisationRecord,
} from '../services/chhayaApi'

interface FieldProgressSectionProps {
  organisations: OrganisationRecord[]
  collaborations: CollaborationRecord[]
  defaultLocation: string
  prefillCollab: CollaborationRecord | null
  onClearPrefill: () => void
}

const REVIEW_STATUSES: FieldReviewStatus[] = ['Submitted', 'Under Review', 'Reviewed', 'Rejected']

function reviewBadgeTone(status: string): string {
  if (status === 'Reviewed') return 'border-[var(--accent)]/40 bg-[var(--accent)]/15 text-[var(--accent)]'
  if (status === 'Rejected') return 'border-[var(--heat)]/40 bg-[var(--heat)]/15 text-[var(--heat)]'
  if (status === 'Under Review') return 'border-amber-500/40 bg-amber-500/12 text-amber-600 dark:text-amber-300'
  return 'border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink-2)]'
}

export function FieldProgressSection({
  organisations,
  collaborations,
  defaultLocation,
  prefillCollab,
  onClearPrefill,
}: FieldProgressSectionProps) {
  const [projects, setProjects] = useState<FieldProject[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Remember freshly generated plaintext tokens in memory per session (hashes only in DB)
  const [sessionTokens, setSessionTokens] = useState<Record<string, string>>({})
  const [copiedProjectId, setCopiedProjectId] = useState<string | null>(null)

  // Project creation form
  const acceptedCollabs = useMemo(
    () => collaborations.filter((c) => c.request_status.toLowerCase() === 'accepted'),
    [collaborations],
  )
  const [projectName, setProjectName] = useState('')
  const [orgId, setOrgId] = useState('')
  const [collabId, setCollabId] = useState('')
  const [location, setLocation] = useState(defaultLocation)
  const [areaHa, setAreaHa] = useState('2.5')
  const [targetTrees, setTargetTrees] = useState('1250')
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [endDate, setEndDate] = useState(() => {
    const d = new Date()
    d.setMonth(d.getMonth() + 6)
    return d.toISOString().slice(0, 10)
  })
  const [description, setDescription] = useState('')
  const [creating, setCreating] = useState(false)

  // Zone creation form
  const [zoneName, setZoneName] = useState('')
  const [zoneAreaHa, setZoneAreaHa] = useState('0.5')
  const [zoneTargetTrees, setZoneTargetTrees] = useState('250')
  const [addingZone, setAddingZone] = useState(false)

  const loadProjects = useCallback(() => {
    setLoading(true)
    fetchFieldProjects()
      .then((list) => {
        setProjects(list)
        setSelectedId((prev) => (prev && list.some((p) => p.project_id === prev) ? prev : list[0]?.project_id ?? null))
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load field projects.'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    loadProjects()
  }, [loadProjects])

  useEffect(() => {
    if (!orgId && organisations.length > 0) {
      setOrgId(organisations[0].organisation_id)
    }
  }, [organisations, orgId])

  useEffect(() => {
    if (prefillCollab) {
      setShowCreateForm(true)
      setOrgId(prefillCollab.organisation_id)
      setCollabId(prefillCollab.request_id)
      setProjectName(prefillCollab.project_name || `${prefillCollab.project_location} Plantation`)
      setLocation(prefillCollab.project_location)
    }
  }, [prefillCollab])

  const selectedProject = useMemo(
    () => projects.find((p) => p.project_id === selectedId) ?? projects[0] ?? null,
    [projects, selectedId],
  )

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!orgId) {
      setError('Please select an assigned organisation.')
      return
    }
    setCreating(true)
    try {
      const created = await createFieldProject({
        project_name: projectName.trim(),
        organisation_id: orgId,
        collaboration_request_id: collabId || null,
        location: location.trim(),
        assigned_area_ha: Number(areaHa),
        target_trees: Math.round(Number(targetTrees)),
        start_date: startDate,
        expected_completion_date: endDate,
        description: description.trim(),
      })
      if (created.submission_token) {
        setSessionTokens((prev) => ({ ...prev, [created.project_id]: created.submission_token! }))
      }
      setProjects((prev) => [created, ...prev])
      setSelectedId(created.project_id)
      setShowCreateForm(false)
      setProjectName('')
      setDescription('')
      setCollabId('')
      onClearPrefill()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create field project.')
    } finally {
      setCreating(false)
    }
  }

  const handleAddZone = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedProject) return
    setError(null)
    setAddingZone(true)
    try {
      await addFieldZone(selectedProject.project_id, {
        zone_name: zoneName.trim(),
        assigned_area_ha: Number(zoneAreaHa),
        target_trees: Math.round(Number(zoneTargetTrees)),
      })
      setZoneName('')
      loadProjects()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add zone.')
    } finally {
      setAddingZone(false)
    }
  }

  const handleReviewStatus = async (updateId: string, nextStatus: FieldReviewStatus) => {
    setError(null)
    try {
      await updateFieldUpdateStatus(updateId, nextStatus)
      loadProjects()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status.')
    }
  }

  const handleShareOrRegenerate = async (projectId: string) => {
    setError(null)
    let token = sessionTokens[projectId]
    if (!token) {
      const res = await regenerateFieldProjectToken(projectId)
      token = res.submission_token
      setSessionTokens((prev) => ({ ...prev, [projectId]: token }))
      loadProjects()
    }
    const shareUrl = `${window.location.origin}/ngo-submit/${token}`
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopiedProjectId(projectId)
      window.setTimeout(() => setCopiedProjectId(null), 2200)
    } catch {
      // Clipboard blocked: still keep token visible in panel
    }
  }

  const handleRegenerateToken = async (projectId: string) => {
    setError(null)
    try {
      const res = await regenerateFieldProjectToken(projectId)
      setSessionTokens((prev) => ({ ...prev, [projectId]: res.submission_token }))
      loadProjects()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to regenerate link.')
    }
  }

  const handleRevokeToken = async (projectId: string) => {
    setError(null)
    try {
      await revokeFieldProjectToken(projectId)
      setSessionTokens((prev) => {
        const next = { ...prev }
        delete next[projectId]
        return next
      })
      loadProjects()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke link.')
    }
  }

  const activeShareToken = selectedProject ? sessionTokens[selectedProject.project_id] : undefined
  const activeShareUrl = activeShareToken ? `${window.location.origin}/ngo-submit/${activeShareToken}` : null

  return (
    <section id="field-progress" className="explore-panel space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
            <Sprout size={13} />
            <span>Field Progress</span>
          </div>
          <h2 className="font-display mt-1 text-xl font-semibold text-[var(--ink)]">
            Plantation Project &amp; Field Progress Tracker
          </h2>
          <p className="mt-0.5 text-[12.5px] text-[var(--ink-2)]">
            Create projects from accepted collaborations or partner organisations, divide into zones, share an NGO update link, and track reported vs. reviewed plantation progress.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="neo-btn-accent inline-flex items-center gap-1.5 rounded-[11px] px-3.5 py-2 text-[12.5px] font-semibold"
          >
            <Plus size={14} />
            <span>{showCreateForm ? 'Close Form' : 'New Field Project'}</span>
          </button>
        </div>
      </div>

      {/* Prototype notice */}
      <div className="inset-field flex items-start gap-2 rounded-[12px] px-3.5 py-2.5 text-[11.5px] text-[var(--ink-2)]">
        <ShieldAlert size={14} className="mt-0.5 shrink-0 text-[var(--accent)]" />
        <span>
          <strong className="text-[var(--ink)]">Prototype Mode:</strong> Project creation and review statuses are operational tracking controls (no user authentication yet). Review status does not represent independent third-party verification.
        </span>
      </div>

      {error && (
        <div className="rounded-[12px] border border-[var(--heat)]/35 bg-[var(--heat)]/10 px-3.5 py-2.5 text-[12px] text-[var(--heat)]">
          {error}
        </div>
      )}

      {/* Create Project Form */}
      {showCreateForm && (
        <form onSubmit={handleCreateProject} className="glass-panel space-y-3.5 p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-semibold text-[var(--ink)]">Create Field Plantation Project</h3>
            {acceptedCollabs.length > 0 && (
              <span className="text-[11px] text-[var(--accent)]">
                {acceptedCollabs.length} accepted collaboration{acceptedCollabs.length > 1 ? 's' : ''} ready
              </span>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Project Name</label>
              <input
                required
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="e.g. Kopar East Shade Drive"
                className="inset-field h-10 w-full rounded-[10px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Assigned Organisation</label>
              <select
                value={orgId}
                onChange={(e) => setOrgId(e.target.value)}
                className="inset-field h-10 w-full rounded-[10px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
              >
                {organisations.map((o) => (
                  <option key={o.organisation_id} value={o.organisation_id}>
                    {o.organisation_name}
                  </option>
                ))}
              </select>
            </div>

            {acceptedCollabs.length > 0 && (
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">
                  Linked Accepted Collaboration (optional)
                </label>
                <select
                  value={collabId}
                  onChange={(e) => {
                    const cid = e.target.value
                    setCollabId(cid)
                    const found = acceptedCollabs.find((c) => c.request_id === cid)
                    if (found) {
                      setOrgId(found.organisation_id)
                      setLocation(found.project_location)
                    }
                  }}
                  className="inset-field h-10 w-full rounded-[10px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
                >
                  <option value="">Direct organisation project (demo)</option>
                  {acceptedCollabs.map((c) => (
                    <option key={c.request_id} value={c.request_id}>
                      {c.organisation_name} — {c.project_location}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Location</label>
              <input
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Ward / Locality"
                className="inset-field h-10 w-full rounded-[10px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Assigned Area (ha)</label>
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                value={areaHa}
                onChange={(e) => setAreaHa(e.target.value)}
                className="inset-field h-10 w-full rounded-[10px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Target Trees</label>
              <input
                required
                type="number"
                min="1"
                value={targetTrees}
                onChange={(e) => setTargetTrees(e.target.value)}
                className="inset-field h-10 w-full rounded-[10px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Start Date</label>
              <input
                required
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="inset-field h-10 w-full rounded-[10px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Expected Completion</label>
              <input
                required
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="inset-field h-10 w-full rounded-[10px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Project Description</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Scope, species plan, and watering responsibility..."
              className="inset-field w-full rounded-[10px] p-3 text-[12.5px] text-[var(--ink)] outline-none"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="neo-btn rounded-[10px] px-4 py-2 text-[12px] font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="neo-btn-accent rounded-[10px] px-4 py-2 text-[12px] font-semibold disabled:opacity-50"
            >
              {creating ? 'Creating...' : 'Create Project & Generate Link'}
            </button>
          </div>
        </form>
      )}

      {/* Project Selector Cards */}
      {loading ? (
        <div className="py-6 text-center text-[12.5px] text-[var(--ink-2)]">Loading field projects...</div>
      ) : projects.length === 0 ? (
        <div className="inset-field rounded-[14px] p-5 text-center text-[12.5px] text-[var(--ink-2)]">
          No field plantation projects created yet. Click <strong>New Field Project</strong> above (or mark a collaboration <strong>Accepted</strong>) to start tracking.
        </div>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => {
              const active = p.project_id === selectedProject?.project_id
              return (
                <button
                  key={p.project_id}
                  type="button"
                  onClick={() => setSelectedId(p.project_id)}
                  className={`rounded-[16px] p-4 text-left transition ${
                    active ? 'neu-card ring-2 ring-[var(--accent)]' : 'inset-field hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-semibold text-[var(--ink)]">{p.project_name}</div>
                      <div className="truncate text-[11.5px] text-[var(--ink-2)]">{p.organisation_name}</div>
                    </div>
                    <span className="shrink-0 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-semibold tabular-nums text-[var(--accent)]">
                      {p.reviewed_progress_pct.toFixed(0)}% reviewed
                    </span>
                  </div>
                  <div className="mt-2.5 text-[11px] text-[var(--ink-2)]">
                    {p.location} · {p.assigned_area_ha} ha · Target {p.target_trees.toLocaleString()} trees
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)]"
                      style={{ width: `${p.reviewed_progress_pct}%` }}
                    />
                  </div>
                </button>
              )
            })}
          </div>

          {/* Selected Project Dashboard */}
          {selectedProject && (
            <div className="glass-panel space-y-5 p-4 sm:p-5">
              {/* Top summary + NGO Link Controls */}
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-4">
                <div>
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[var(--accent)]">
                    Project ID: {selectedProject.project_id}
                  </span>
                  <h3 className="font-display mt-0.5 text-xl font-semibold text-[var(--ink)]">
                    {selectedProject.project_name}
                  </h3>
                  <p className="text-[12.5px] text-[var(--ink-2)]">
                    {selectedProject.organisation_name} · {selectedProject.location} · {selectedProject.assigned_area_ha} ha ({selectedProject.start_date} → {selectedProject.expected_completion_date})
                  </p>
                  {selectedProject.description && (
                    <p className="mt-1.5 text-[12px] text-[var(--ink-2)]">{selectedProject.description}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleShareOrRegenerate(selectedProject.project_id)}
                    className="neo-btn-accent inline-flex items-center gap-1.5 rounded-[10px] px-3 py-2 text-[12px] font-semibold"
                  >
                    {copiedProjectId === selectedProject.project_id ? <Check size={13} /> : <Link2 size={13} />}
                    <span>{copiedProjectId === selectedProject.project_id ? 'Link Copied' : 'Share Update Link'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRegenerateToken(selectedProject.project_id)}
                    className="neo-btn inline-flex items-center gap-1.5 rounded-[10px] px-3 py-2 text-[12px] font-medium"
                  >
                    <RefreshCw size={12} />
                    <span>Regenerate</span>
                  </button>
                  {selectedProject.token_active && (
                    <button
                      type="button"
                      onClick={() => void handleRevokeToken(selectedProject.project_id)}
                      className="neo-btn inline-flex items-center gap-1.5 rounded-[10px] px-3 py-2 text-[12px] font-medium text-[var(--heat)]"
                    >
                      <Unlink size={12} />
                      <span>Revoke</span>
                    </button>
                  )}
                </div>
              </div>

              {activeShareUrl && (
                <div className="inset-field flex flex-wrap items-center justify-between gap-2 rounded-[12px] px-3 py-2 text-[11.5px]">
                  <span className="truncate font-mono text-[var(--ink)]">{activeShareUrl}</span>
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard.writeText(activeShareUrl)}
                    className="neo-btn inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1 text-[11px] font-semibold"
                  >
                    <Copy size={11} /> Copy
                  </button>
                </div>
              )}

              {selectedProject.token_revoked && (
                <div className="rounded-[10px] border border-[var(--heat)]/30 bg-[var(--heat)]/10 px-3 py-2 text-[11.5px] text-[var(--heat)]">
                  The previous NGO submission link has been revoked. Click <strong>Regenerate</strong> to issue a new link.
                </div>
              )}

              {/* KPI Metrics Grid */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="neu-card rounded-[14px] p-3">
                  <div className="text-[10.5px] font-semibold uppercase text-[var(--ink-2)]">Target Trees</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-[var(--ink)]">
                    {selectedProject.target_trees.toLocaleString()}
                  </div>
                </div>
                <div className="neu-card rounded-[14px] p-3">
                  <div className="text-[10.5px] font-semibold uppercase text-[var(--ink-2)]">Reported Trees</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-[var(--ink)]">
                    {selectedProject.reported_trees.toLocaleString()}
                  </div>
                </div>
                <div className="neu-card rounded-[14px] p-3">
                  <div className="text-[10.5px] font-semibold uppercase text-[var(--ink-2)]">Reviewed Trees</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-[var(--accent)]">
                    {selectedProject.reviewed_trees.toLocaleString()}
                  </div>
                </div>
                <div className="neu-card rounded-[14px] p-3">
                  <div className="text-[10.5px] font-semibold uppercase text-[var(--ink-2)]">Remaining Target</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-[var(--ink)]">
                    {selectedProject.remaining_target.toLocaleString()}
                  </div>
                </div>
                <div className="neu-card rounded-[14px] p-3">
                  <div className="text-[10.5px] font-semibold uppercase text-[var(--ink-2)]">Pending / Survival</div>
                  <div className="mt-1 flex items-baseline gap-2 text-sm font-bold tabular-nums">
                    <span className="text-amber-600 dark:text-amber-300">{selectedProject.pending_updates} pending</span>
                    <span className="text-[var(--ink-2)]">·</span>
                    <span className="text-[var(--accent)]">
                      {selectedProject.latest_survival_pct != null ? `${selectedProject.latest_survival_pct}% survival` : 'No survival check'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Separate Reported vs Reviewed Progress Bars */}
              <div className="grid gap-3 md:grid-cols-2">
                <div className="inset-field space-y-1.5 rounded-[14px] p-3.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-semibold text-[var(--ink)]">Reported Progress (NGO Submitted)</span>
                    <span className="font-bold tabular-nums text-[var(--ink)]">{selectedProject.reported_progress_pct}%</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface)]">
                    <div
                      className="h-full rounded-full bg-amber-500 transition-all"
                      style={{ width: `${selectedProject.reported_progress_pct}%` }}
                    />
                  </div>
                </div>

                <div className="inset-field space-y-1.5 rounded-[14px] p-3.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-semibold text-[var(--ink)]">Reviewed Progress (Status: Reviewed)</span>
                    <span className="font-bold tabular-nums text-[var(--accent)]">{selectedProject.reviewed_progress_pct}%</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-all"
                      style={{ width: `${selectedProject.reviewed_progress_pct}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Zone Management */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--ink)]">
                    <Trees size={14} className="text-[var(--accent)]" />
                    <span>Project Zones ({selectedProject.zones.length})</span>
                  </h4>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {selectedProject.zones.map((z) => (
                    <div key={z.zone_id} className="neu-card space-y-2 rounded-[14px] p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[13.5px] font-semibold text-[var(--ink)]">{z.zone_name}</div>
                          <div className="text-[11px] text-[var(--ink-2)]">
                            {z.assigned_area_ha} ha · Target {z.target_trees.toLocaleString()} trees
                          </div>
                        </div>
                        {z.pending_updates > 0 && (
                          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                            {z.pending_updates} pending
                          </span>
                        )}
                      </div>
                      <div className="space-y-1 text-[11px]">
                        <div className="flex justify-between">
                          <span className="text-[var(--ink-2)]">Reported: {z.reported_trees.toLocaleString()}</span>
                          <span className="font-semibold">{z.reported_progress_pct}%</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[var(--ink-2)]">Reviewed: {z.reviewed_trees.toLocaleString()}</span>
                          <span className="font-semibold text-[var(--accent)]">{z.reviewed_progress_pct}%</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Add Zone inline form */}
                <form onSubmit={handleAddZone} className="inset-field grid grid-cols-1 gap-2 rounded-[14px] p-3 sm:grid-cols-2 lg:grid-cols-4">
                  <input
                    required
                    value={zoneName}
                    onChange={(e) => setZoneName(e.target.value)}
                    placeholder="Zone name (e.g. Sector A)"
                    className="h-9 min-w-0 w-full rounded-[9px] border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[12px] text-[var(--ink)] outline-none sm:col-span-2"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={zoneAreaHa}
                      onChange={(e) => setZoneAreaHa(e.target.value)}
                      placeholder="Area ha"
                      aria-label="Zone area in hectares"
                      className="h-9 rounded-[9px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[12px] text-[var(--ink)] outline-none"
                    />
                    <input
                      required
                      type="number"
                      min="1"
                      value={zoneTargetTrees}
                      onChange={(e) => setZoneTargetTrees(e.target.value)}
                      placeholder="Target trees"
                      aria-label="Zone target trees"
                      className="h-9 rounded-[9px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[12px] text-[var(--ink)] outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={addingZone}
                    className="neo-btn h-9 rounded-[9px] px-3 text-[12px] font-semibold"
                  >
                    {addingZone ? 'Adding...' : '+ Add Zone'}
                  </button>
                </form>
              </div>

              {/* Latest Activity Updates & Tree Survival Checks */}
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-2.5">
                  <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--ink)]">
                    <Clock size={14} className="text-[var(--accent)]" />
                    <span>Latest Field Updates ({selectedProject.updates.length})</span>
                  </h4>
                  {selectedProject.updates.length === 0 ? (
                    <div className="inset-field rounded-[12px] p-3.5 text-[12px] text-[var(--ink-2)]">
                      No NGO field updates submitted yet. Share the update link above with the partner NGO.
                    </div>
                  ) : (
                    <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
                      {selectedProject.updates.map((u) => {
                        const photoSrc = resolveUploadUrl(u.photograph_url)
                        return (
                          <div key={u.update_id} className="neu-card space-y-2 rounded-[14px] p-3 text-[12px]">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="font-semibold text-[var(--ink)]">
                                  {u.zone_name} · {u.trees_planted.toLocaleString()} trees planted
                                </div>
                                <div className="text-[11px] text-[var(--ink-2)]">Planted on {u.plantation_date}</div>
                              </div>
                              <select
                                aria-label="Review status"
                                value={u.review_status}
                                onChange={(e) => void handleReviewStatus(u.update_id, e.target.value as FieldReviewStatus)}
                                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold outline-none ${reviewBadgeTone(
                                  u.review_status,
                                )}`}
                              >
                                {REVIEW_STATUSES.map((st) => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <p className="text-[11.5px] text-[var(--ink-2)]">{u.description}</p>
                            {photoSrc && (
                              <a
                                href={photoSrc}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--accent)] hover:underline"
                              >
                                <Camera size={12} /> View uploaded field photo
                              </a>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Survival Checks */}
                <div className="space-y-2.5">
                  <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--ink)]">
                    <HeartPulse size={14} className="text-[var(--accent)]" />
                    <span>Tree Survival Checks ({selectedProject.survival_checks.length})</span>
                  </h4>
                  {selectedProject.survival_checks.length === 0 ? (
                    <div className="inset-field rounded-[12px] p-3.5 text-[12px] text-[var(--ink-2)]">
                      No follow-up survival checks submitted yet. NGOs can log survival checks via the same shareable link.
                    </div>
                  ) : (
                    <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
                      {selectedProject.survival_checks.map((c) => {
                        const photoSrc = resolveUploadUrl(c.photograph_url)
                        return (
                          <div key={c.check_id} className="neu-card space-y-1.5 rounded-[14px] p-3 text-[12px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[var(--ink)]">
                                {c.surviving_trees.toLocaleString()} / {c.original_trees_planted.toLocaleString()} surviving
                                {c.zone_name ? ` (${c.zone_name})` : ''}
                              </span>
                              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/15 px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                                <CheckCircle2 size={11} /> {c.survival_pct}%
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--ink-2)]">Follow-up: {c.follow_up_date}</div>
                            <p className="text-[11.5px] text-[var(--ink-2)]">{c.description}</p>
                            {photoSrc && (
                              <a
                                href={photoSrc}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--accent)] hover:underline"
                              >
                                <Camera size={12} /> View survival photo
                              </a>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
