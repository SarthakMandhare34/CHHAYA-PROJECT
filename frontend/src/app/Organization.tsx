import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  FilterX,
  Globe,
  Handshake,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Search,
  Send,
  Trees,
  User,
  X,
} from 'lucide-react'
import { FloatingAppNav } from '../components/FloatingAppNav'
import { FieldProgressSection } from '../components/FieldProgressSection'
import {
  fetchCollaborationRequests,
  fetchOrganisationDetail,
  fetchOrganisations,
  submitCollaborationRequest,
  updateCollaborationStatus,
  type CollaborationCreatePayload,
  type CollaborationRecord,
  type OrganisationRecord,
} from '../services/chhayaApi'

const ACTIVITY_TYPES: CollaborationCreatePayload['activity_type'][] = [
  'Tree Plantation',
  'Urban Greening',
  'Green Infrastructure',
  'Environmental Awareness',
  'Community Participation',
  'Other',
]

const PAGE_SIZE = 24

function formatTelHref(phone: string | null): string | null {
  if (!phone) return null
  const firstSegment = phone.split(/[\/,]/)[0] || phone
  const digits = firstSegment.replace(/[^\d+]/g, '')
  return digits.length >= 6 ? `tel:${digits}` : null
}

function buildMailtoHref(org: OrganisationRecord, defaultLocation: string): string | null {
  const email = org.valid_email
  if (!email) return null
  const subject = encodeURIComponent(`CHHAYA Environmental Collaboration Inquiry${defaultLocation ? ` — ${defaultLocation}` : ''}`)
  const body = encodeURIComponent(
    `Hello ${org.contact_person || org.organisation_name} Team,\n\n` +
      `We are reaching out via CHHAYA (Climate & Habitat Health Analytics for Urban Adaptation) regarding a local urban greening / tree plantation initiative` +
      `${defaultLocation ? ` in ${defaultLocation}` : ''}.\n\n` +
      `Please let us know if your organisation would be open to discussing collaboration.\n`,
  )
  return `mailto:${email}?subject=${subject}&body=${body}`
}

function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase()
  const tone =
    normalized === 'accepted'
      ? 'border-[var(--accent)]/40 bg-[var(--accent)]/15 text-[var(--accent)]'
      : normalized === 'rejected'
        ? 'border-[var(--heat)]/40 bg-[var(--heat)]/15 text-[var(--heat)]'
        : normalized === 'contacted'
          ? 'border-sky-500/40 bg-sky-500/12 text-sky-400'
          : 'border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink)]'
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${tone}`}>
      {status}
    </span>
  )
}

export function Organization() {
  const [searchParams] = useSearchParams()
  const carriedLocation = (searchParams.get('name') || '').trim()
  const latParam = searchParams.get('lat')
  const lngParam = searchParams.get('lng')
  const rParam = searchParams.get('r')
  const periodParam = searchParams.get('period')

  const querySuffix =
    latParam && lngParam
      ? `lat=${latParam}&lng=${lngParam}${rParam ? `&r=${rParam}` : ''}${periodParam ? `&period=${encodeURIComponent(periodParam)}` : ''}${carriedLocation ? `&name=${encodeURIComponent(carriedLocation)}` : ''}`
      : ''

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false
    try {
      const saved = window.localStorage.getItem('chhaya-theme')
      if (saved === 'dark' || saved === 'light') return saved === 'dark'
    } catch {}
    return document.documentElement.classList.contains('dark')
  })

  useEffect(() => {
    document.documentElement.classList.remove('theme-dark')
    document.documentElement.classList.toggle('dark', isDark)
    try {
      window.localStorage.setItem('chhaya-theme', isDark ? 'dark' : 'light')
    } catch {}
  }, [isDark])

  // Directory filters & state
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [district, setDistrict] = useState('')
  const [workArea, setWorkArea] = useState('')
  const [orgType, setOrgType] = useState('')
  const [page, setPage] = useState(1)

  const [orgs, setOrgs] = useState<OrganisationRecord[]>([])
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [facets, setFacets] = useState<{
    districts: string[]
    work_areas: string[]
    organisation_types: string[]
  }>({ districts: [], work_areas: [], organisation_types: [] })
  const [loadingOrgs, setLoadingOrgs] = useState(true)
  const [orgsError, setOrgsError] = useState<string | null>(null)

  // Modals / Drawers
  const [detailOrg, setDetailOrg] = useState<OrganisationRecord | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [contactOrg, setContactOrg] = useState<OrganisationRecord | null>(null)
  const [copiedField, setCopiedField] = useState<string | null>(null)

  // Collaboration Form
  const [collabOrg, setCollabOrg] = useState<OrganisationRecord | null>(null)
  const [projectName, setProjectName] = useState('CHHAYA')
  const [projectLocation, setProjectLocation] = useState(carriedLocation)
  const [activityType, setActivityType] = useState<CollaborationCreatePayload['activity_type']>('Tree Plantation')
  const [userName, setUserName] = useState('')
  const [userEmail, setUserEmail] = useState('')
  const [contactNumber, setContactNumber] = useState('')
  const [message, setMessage] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitOutcome, setSubmitOutcome] = useState<CollaborationRecord | null>(null)

  // My Collaborations
  const [collaborations, setCollaborations] = useState<CollaborationRecord[]>([])
  const [loadingCollabs, setLoadingCollabs] = useState(true)
  const [collabFilterEmail, setCollabFilterEmail] = useState('')
  const [prefillFieldCollab, setPrefillFieldCollab] = useState<CollaborationRecord | null>(null)

  useEffect(() => {
    if (carriedLocation && !projectLocation) {
      setProjectLocation(carriedLocation)
    }
  }, [carriedLocation, projectLocation])

  // Debounce search input
  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchInput)
      setPage(1)
    }, 250)
    return () => window.clearTimeout(t)
  }, [searchInput])

  // Load organisations from FastAPI
  useEffect(() => {
    const ctrl = new AbortController()
    setLoadingOrgs(true)
    setOrgsError(null)

    fetchOrganisations(
      {
        search: debouncedSearch,
        district,
        work_area: workArea,
        organisation_type: orgType,
        page,
        page_size: PAGE_SIZE,
      },
      ctrl.signal,
    )
      .then((res) => {
        if (ctrl.signal.aborted) return
        setOrgs(res.items)
        setTotal(res.total)
        setTotalPages(res.total_pages)
        setFacets(res.filters)
      })
      .catch((err) => {
        if ((err as Error)?.name !== 'AbortError') {
          setOrgsError(err instanceof Error ? err.message : 'Unable to load organisations.')
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingOrgs(false)
      })

    return () => ctrl.abort()
  }, [debouncedSearch, district, workArea, orgType, page])

  const loadCollaborations = useCallback((emailFilter?: string) => {
    setLoadingCollabs(true)
    fetchCollaborationRequests(emailFilter)
      .then((rows) => setCollaborations(rows))
      .catch(() => {})
      .finally(() => setLoadingCollabs(false))
  }, [])

  useEffect(() => {
    loadCollaborations()
  }, [loadCollaborations])

  const clearFilters = () => {
    setSearchInput('')
    setDebouncedSearch('')
    setDistrict('')
    setWorkArea('')
    setOrgType('')
    setPage(1)
  }

  const hasActiveFilters = Boolean(searchInput || district || workArea || orgType)

  const handleOpenDetails = async (org: OrganisationRecord) => {
    setDetailOrg(org)
    setDetailLoading(true)
    try {
      const fresh = await fetchOrganisationDetail(org.organisation_id)
      setDetailOrg(fresh)
    } catch {
      // Keep card snapshot if detail refresh fails
    } finally {
      setDetailLoading(false)
    }
  }

  const handleCopy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedField(label)
      window.setTimeout(() => setCopiedField(null), 1800)
    } catch {}
  }

  const openCollaborateForm = (org: OrganisationRecord) => {
    setCollabOrg(org)
    setProjectName('CHHAYA')
    setProjectLocation((prev) => prev || carriedLocation)
    setFormError(null)
    setSubmitOutcome(null)
  }

  const handleSubmitCollaboration = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!collabOrg) return
    setFormError(null)

    const loc = projectLocation.trim()
    const uName = userName.trim()
    const uEmail = userEmail.trim()
    const msg = message.trim()

    if (loc.length < 2) {
      setFormError('Please enter a project location (e.g. ward or locality).')
      return
    }
    if (uName.length < 2) {
      setFormError('Please enter your name.')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(uEmail)) {
      setFormError('Please enter a valid email address.')
      return
    }
    if (msg.length < 10) {
      setFormError('Please include a brief collaboration message (at least 10 characters).')
      return
    }

    setSubmitting(true)
    try {
      const created = await submitCollaborationRequest({
        organisation_id: collabOrg.organisation_id,
        project_name: projectName.trim() || 'CHHAYA',
        project_location: loc,
        activity_type: activityType,
        user_name: uName,
        user_email: uEmail,
        contact_number: contactNumber.trim() || undefined,
        message: msg,
      })
      setSubmitOutcome(created)
      setMessage('')
      loadCollaborations(collabFilterEmail || undefined)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to submit collaboration request.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="chhaya-app-bg min-h-screen pb-28 text-[var(--ink)] md:pb-12">
      <FloatingAppNav
        isDark={isDark}
        onToggleTheme={() => setIsDark((v) => !v)}
        querySuffix={querySuffix}
        mobileTitle="Organization"
        rightSlot={
          <Link
            to={`/priority-zones${querySuffix ? `?${querySuffix}` : ''}`}
            className="neo-btn hidden items-center gap-1.5 rounded-[11px] px-3 py-1.5 text-[12px] font-medium text-[var(--ink)] sm:inline-flex"
          >
            <Trees size={13} className="text-[var(--accent)]" />
            <span>Plantation zone</span>
          </Link>
        }
      />

      <main className="mx-auto max-w-7xl space-y-6 px-3.5 pt-4 sm:px-5 lg:px-6 lg:pt-6">
        {/* Page Heading */}
        <section className="explore-panel p-5 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-3xl">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
                <Handshake size={12} />
                <span>BMC NGO Directory 2025</span>
              </div>
              <h1 className="font-display mt-2.5 text-2xl font-semibold tracking-tight sm:text-3xl">
                Connect with Organisations
              </h1>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--ink-2)] sm:text-[14.5px]">
                Discover NGOs and organisations that can help turn greener city plans into real-world environmental initiatives.
              </p>
              <p className="mt-2 text-[11.5px] text-[var(--ink-2)]">
                Source: Official BMC NGO Directory 2025 PDF. Listing here reflects public directory data and does not indicate a confirmed CHHAYA partnership.
              </p>
            </div>

            {carriedLocation && (
              <div className="neu-card flex items-center gap-2 rounded-[14px] px-3.5 py-2 text-[12px]">
                <MapPin size={14} className="shrink-0 text-[var(--accent)]" />
                <div>
                  <span className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                    Active CHHAYA Location
                  </span>
                  <span className="font-semibold text-[var(--ink)]">{carriedLocation}</span>
                </div>
              </div>
            )}
          </div>

          {/* Search & Filters */}
          <div className="mt-5 grid gap-3 md:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_1fr_auto]">
            <div className="inset-field flex min-h-[42px] items-center gap-2 rounded-[12px] px-3">
              <Search size={14} className="shrink-0 text-[var(--ink-2)]" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search by organisation name, address, or keyword..."
                aria-label="Search by organisation name"
                className="w-full bg-transparent text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-2)]/70"
              />
            </div>

            <select
              aria-label="Filter by location or district"
              value={district}
              onChange={(e) => {
                setDistrict(e.target.value)
                setPage(1)
              }}
              className="inset-field h-[42px] rounded-[12px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
            >
              <option value="">All locations / districts</option>
              {facets.districts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by area of work"
              value={workArea}
              onChange={(e) => {
                setWorkArea(e.target.value)
                setPage(1)
              }}
              className="inset-field h-[42px] rounded-[12px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
            >
              <option value="">All areas of work</option>
              {facets.work_areas.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by organisation type"
              value={orgType}
              onChange={(e) => {
                setOrgType(e.target.value)
                setPage(1)
              }}
              className="inset-field h-[42px] rounded-[12px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
            >
              <option value="">All organisation types</option>
              {facets.organisation_types.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={clearFilters}
              disabled={!hasActiveFilters}
              className="neo-btn inline-flex h-[42px] items-center justify-center gap-1.5 rounded-[12px] px-3.5 text-[12.5px] font-medium text-[var(--ink)] disabled:opacity-45"
            >
              <FilterX size={14} />
              <span>Clear</span>
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--ink-2)]">
            <span>
              {loadingOrgs
                ? 'Loading organisations...'
                : `Showing ${orgs.length} of ${total.toLocaleString()} organisations (Page ${page} of ${totalPages})`}
            </span>
          </div>
        </section>

        {/* Directory Error or Loading */}
        {orgsError && (
          <div className="explore-panel flex items-center gap-3 border-[var(--heat)]/40 p-4 text-[13px] text-[var(--heat)]">
            <AlertCircle size={18} className="shrink-0" />
            <span>{orgsError}</span>
          </div>
        )}

        {loadingOrgs ? (
          <div className="glass-panel flex h-56 flex-col items-center justify-center gap-3 p-6 text-center">
            <Loader2 size={24} className="animate-spin text-[var(--accent)]" />
            <span className="text-[13px] text-[var(--ink-2)]">Loading authentic NGO directory records...</span>
          </div>
        ) : orgs.length === 0 ? (
          <div className="explore-panel flex flex-col items-center justify-center gap-3 p-10 text-center">
            <Building2 size={28} className="text-[var(--accent)]" />
            <h2 className="font-display text-lg font-semibold">No matching organisations found</h2>
            <p className="max-w-md text-[13px] text-[var(--ink-2)]">
              Try clearing one or more filters or searching with a broader district or keyword.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="neo-btn-accent rounded-[12px] px-4 py-2 text-[12.5px] font-semibold"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Organisation Cards Grid */}
            <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {orgs.map((org) => (
                <article
                  key={org.organisation_id}
                  className="neu-card flex flex-col justify-between gap-4 rounded-[20px] p-4 sm:p-5"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <span className="inline-flex items-center rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--accent)]">
                        {org.organisation_type}
                      </span>
                      {org.bmc_association && (
                        <span className="rounded-full border border-[var(--line)] px-2 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                          BMC: {org.bmc_association}
                        </span>
                      )}
                    </div>

                    <div>
                      <h2 className="font-display text-[17px] font-semibold leading-snug text-[var(--ink)]">
                        {org.organisation_name}
                      </h2>
                      {(org.district || org.address) && (
                        <p className="mt-1 flex items-start gap-1.5 text-[12px] leading-relaxed text-[var(--ink-2)]">
                          <MapPin size={13} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                          <span>
                            {org.district ? `${org.district} · ` : ''}
                            {org.address || 'Address not available'}
                          </span>
                        </p>
                      )}
                    </div>

                    {org.work_area && (
                      <div className="inset-field rounded-[12px] p-2.5 text-[12px] leading-relaxed text-[var(--ink)]">
                        <span className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                          Area of Work
                        </span>
                        <span className="mt-0.5 line-clamp-3 block">{org.work_area}</span>
                      </div>
                    )}

                    <div className="space-y-1 text-[12px] text-[var(--ink-2)]">
                      {org.contact_person && (
                        <div className="flex items-center gap-1.5">
                          <User size={13} className="shrink-0 text-[var(--accent)]" />
                          <span className="truncate text-[var(--ink)]">{org.contact_person}</span>
                        </div>
                      )}
                      {org.email && (
                        <div className="flex items-center gap-1.5">
                          <Mail size={13} className="shrink-0 text-[var(--accent)]" />
                          <span className="truncate">{org.email}</span>
                        </div>
                      )}
                      {org.phone && (
                        <div className="flex items-center gap-1.5">
                          <Phone size={13} className="shrink-0 text-[var(--accent)]" />
                          <span className="truncate">{org.phone}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 3 Action Buttons */}
                  <div className="grid grid-cols-3 gap-2 border-t border-[var(--line)] pt-3">
                    <button
                      type="button"
                      onClick={() => void handleOpenDetails(org)}
                      className="neo-btn inline-flex items-center justify-center gap-1 rounded-[11px] px-2 py-2 text-[11.5px] font-semibold text-[var(--ink)]"
                    >
                      <Eye size={13} />
                      <span>View Details</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setContactOrg(org)}
                      className="neo-btn inline-flex items-center justify-center gap-1 rounded-[11px] px-2 py-2 text-[11.5px] font-semibold text-[var(--ink)]"
                    >
                      <Phone size={13} />
                      <span>Contact</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openCollaborateForm(org)}
                      className="neo-btn-accent inline-flex items-center justify-center gap-1 rounded-[11px] px-2 py-2 text-[11.5px] font-semibold"
                    >
                      <Handshake size={13} />
                      <span>Collaborate</span>
                    </button>
                  </div>
                </article>
              ))}
            </section>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="neo-btn inline-flex items-center gap-1 rounded-[11px] px-3.5 py-2 text-[12.5px] font-semibold disabled:opacity-45"
                >
                  <ChevronLeft size={14} />
                  <span>Previous</span>
                </button>
                <span className="text-[12.5px] font-medium tabular-nums text-[var(--ink-2)]">
                  Page {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="neo-btn inline-flex items-center gap-1 rounded-[11px] px-3.5 py-2 text-[12.5px] font-semibold disabled:opacity-45"
                >
                  <span>Next</span>
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
          </>
        )}

        {/* My Collaborations Section */}
        <section className="explore-panel space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
                <FileText size={12} />
                <span>Tracking</span>
              </div>
              <h2 className="font-display mt-1 text-xl font-semibold text-[var(--ink)]">My Collaborations</h2>
              <p className="mt-0.5 text-[12.5px] text-[var(--ink-2)]">
                Submitted collaboration requests persisted in the database. Status updates only after confirmation.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                loadCollaborations(collabFilterEmail)
              }}
              className="flex w-full items-center gap-2 sm:w-auto"
            >
              <input
                type="email"
                value={collabFilterEmail}
                onChange={(e) => setCollabFilterEmail(e.target.value)}
                placeholder="Filter by your email..."
                aria-label="Filter collaborations by email"
                className="inset-field h-9 flex-1 rounded-[10px] px-3 text-[12px] text-[var(--ink)] outline-none sm:w-56"
              />
              <button type="submit" className="neo-btn h-9 rounded-[10px] px-3 text-[12px] font-semibold">
                Filter
              </button>
            </form>
          </div>

          {loadingCollabs ? (
            <div className="py-6 text-center text-[12.5px] text-[var(--ink-2)]">Loading collaboration requests...</div>
          ) : collaborations.length === 0 ? (
            <div className="inset-field rounded-[14px] p-5 text-center text-[12.5px] text-[var(--ink-2)]">
              No collaboration requests submitted yet. Click <strong>Collaborate</strong> on any organisation card above to send a request.
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {collaborations.map((c) => (
                <div key={c.request_id} className="neu-card space-y-2 rounded-[16px] p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-[14px] font-semibold text-[var(--ink)]">{c.organisation_name}</h3>
                      <p className="text-[12px] text-[var(--ink-2)]">
                        {c.project_location} · {c.activity_type}
                      </p>
                    </div>
                      <StatusBadge status={c.request_status} />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-2)]">
                    <span>Submitted: {new Date(c.created_at).toLocaleString()}</span>
                    <span>
                      Email:{' '}
                      <strong className={c.email_status === 'sent' ? 'text-[var(--accent)]' : 'text-[var(--ink)]'}>
                        {c.email_status === 'sent'
                          ? 'Sent'
                          : c.email_status === 'failed'
                            ? 'Delivery failed (saved)'
                            : c.email_status === 'no_recipient_email'
                              ? 'No valid email (saved)'
                              : 'Not sent — SMTP not configured (saved)'}
                      </strong>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)]/60 pt-2 text-[11px]">
                    <label className="inline-flex items-center gap-1.5 text-[var(--ink-2)]">
                      <span>Status (prototype):</span>
                      <select
                        aria-label={`Collaboration status for ${c.organisation_name}`}
                        value={c.request_status}
                        onChange={(e) => {
                          const next = e.target.value as 'Pending' | 'Contacted' | 'Accepted' | 'Rejected'
                          void updateCollaborationStatus(c.request_id, next).then((updated) => {
                            setCollaborations((prev) =>
                              prev.map((row) => (row.request_id === updated.request_id ? updated : row)),
                            )
                          })
                        }}
                        className="inset-field rounded-[8px] px-2 py-1 text-[11px] font-semibold text-[var(--ink)] outline-none"
                      >
                        <option value="Pending">Pending</option>
                        <option value="Contacted">Contacted</option>
                        <option value="Accepted">Accepted</option>
                        <option value="Rejected">Rejected</option>
                      </select>
                    </label>
                    {c.request_status.toLowerCase() === 'accepted' && (
                      <button
                        type="button"
                        onClick={() => {
                          setPrefillFieldCollab(c)
                          document.getElementById('field-progress')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                        }}
                        className="neo-btn-accent rounded-[9px] px-2.5 py-1 text-[11px] font-semibold"
                      >
                        Create Field Project
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Field Progress Tracking Section */}
        <FieldProgressSection
          organisations={orgs}
          collaborations={collaborations}
          defaultLocation={carriedLocation}
          prefillCollab={prefillFieldCollab}
          onClearPrefill={() => setPrefillFieldCollab(null)}
        />
      </main>

      {/* View Details Modal */}
      {detailOrg && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setDetailOrg(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Organisation details"
            className="explore-panel max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-[24px] p-5 sm:rounded-[24px] sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] pb-4">
              <div>
                <span className="inline-flex items-center rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                  {detailOrg.organisation_type}
                </span>
                <h2 className="font-display mt-2 text-xl font-semibold text-[var(--ink)]">
                  {detailOrg.organisation_name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDetailOrg(null)}
                aria-label="Close details"
                className="neo-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px]"
              >
                <X size={16} />
              </button>
            </div>

            {detailLoading ? (
              <div className="py-6 text-center text-[12.5px] text-[var(--ink-2)]">Refreshing record...</div>
            ) : (
              <div className="mt-4 space-y-3 text-[13px]">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="inset-field rounded-[12px] p-3">
                    <span className="block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                      Chairman / CEO
                    </span>
                    <span className="mt-0.5 block font-medium text-[var(--ink)]">
                      {detailOrg.chairman_or_ceo || 'Not Available'}
                    </span>
                  </div>
                  <div className="inset-field rounded-[12px] p-3">
                    <span className="block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                      Local Contact Person
                    </span>
                    <span className="mt-0.5 block font-medium text-[var(--ink)]">
                      {detailOrg.contact_person || 'Not Available'}
                    </span>
                  </div>
                  <div className="inset-field rounded-[12px] p-3">
                    <span className="block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                      Phone
                    </span>
                    <span className="mt-0.5 block font-medium text-[var(--ink)]">
                      {detailOrg.phone || 'Not Available'}
                    </span>
                  </div>
                  <div className="inset-field rounded-[12px] p-3">
                    <span className="block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                      Email
                    </span>
                    <span className="mt-0.5 block break-all font-medium text-[var(--ink)]">
                      {detailOrg.email || 'Not Available'}
                    </span>
                  </div>
                  <div className="inset-field rounded-[12px] p-3">
                    <span className="block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                      Works With BMC
                    </span>
                    <span className="mt-0.5 block font-medium text-[var(--ink)]">
                      {detailOrg.bmc_association || 'Not Available'}
                    </span>
                  </div>
                  <div className="inset-field rounded-[12px] p-3">
                    <span className="block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                      Ward / Department
                    </span>
                    <span className="mt-0.5 block font-medium text-[var(--ink)]">
                      {detailOrg.ward_department || 'Not Available'}
                    </span>
                  </div>
                </div>

                <div className="inset-field rounded-[12px] p-3">
                  <span className="block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                    Address &amp; District
                  </span>
                  <span className="mt-0.5 block text-[var(--ink)]">
                    {detailOrg.district ? `${detailOrg.district} — ` : ''}
                    {detailOrg.address || 'Not Available'}
                  </span>
                </div>

                <div className="inset-field rounded-[12px] p-3">
                  <span className="block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                    Area of Work
                  </span>
                  <span className="mt-0.5 block text-[var(--ink)]">{detailOrg.work_area || 'Not Available'}</span>
                </div>

                <div className="neu-card space-y-1.5 rounded-[14px] p-3.5 text-[12px]">
                  <div className="font-semibold text-[var(--ink)]">Directory Source &amp; Verification</div>
                  <div className="text-[var(--ink-2)]">
                    Last verified: <strong className="text-[var(--ink)]">{detailOrg.last_verified || '2025'}</strong> · PDF Page:{' '}
                    <strong className="text-[var(--ink)]">{detailOrg.source_page ?? 'N/A'}</strong>
                  </div>
                  <a
                    href={detailOrg.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                  >
                    <span>Open official BMC NGO Directory 2025 PDF</span>
                    <ExternalLink size={12} />
                  </a>
                  <p className="text-[11px] text-[var(--ink-2)]">
                    Note: Listed organisations are from the public BMC 2025 directory and are not claimed as confirmed CHHAYA partners.
                  </p>
                </div>

                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailOrg
                      setDetailOrg(null)
                      setContactOrg(target)
                    }}
                    className="neo-btn rounded-[11px] px-4 py-2 text-[12.5px] font-semibold"
                  >
                    Contact
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailOrg
                      setDetailOrg(null)
                      openCollaborateForm(target)
                    }}
                    className="neo-btn-accent rounded-[11px] px-4 py-2 text-[12.5px] font-semibold"
                  >
                    Collaborate
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Contact Modal */}
      {contactOrg && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setContactOrg(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Contact organisation"
            className="glass-sheet w-full max-w-md space-y-4 rounded-t-[28px] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-[28px] sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--accent)]">
                  Direct Contact Options
                </span>
                <h2 className="font-display mt-1 text-lg font-semibold text-[var(--ink)]">
                  {contactOrg.organisation_name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setContactOrg(null)}
                aria-label="Close contact options"
                className="neo-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px]"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-2.5">
              {buildMailtoHref(contactOrg, carriedLocation) && (
                <div className="flex items-center gap-2">
                  <a
                    href={buildMailtoHref(contactOrg, carriedLocation) || '#'}
                    className="neo-btn-accent flex min-w-0 flex-1 items-center justify-center gap-2 rounded-[12px] px-4 py-2.5 text-[13px] font-semibold"
                  >
                    <Mail size={15} className="shrink-0" />
                    <span className="truncate">Email ({contactOrg.valid_email})</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopy('email', contactOrg.valid_email!)}
                    className="neo-btn inline-flex h-[42px] shrink-0 items-center gap-1 rounded-[12px] px-3 text-[12px] font-medium"
                  >
                    {copiedField === 'email' ? <Check size={14} className="text-[var(--accent)]" /> : <Copy size={14} />}
                    <span>{copiedField === 'email' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              )}

              {formatTelHref(contactOrg.phone) && contactOrg.phone && (
                <div className="flex items-center gap-2">
                  <a
                    href={formatTelHref(contactOrg.phone) || '#'}
                    className="neo-btn flex min-w-0 flex-1 items-center justify-center gap-2 rounded-[12px] px-4 py-2.5 text-[13px] font-semibold text-[var(--ink)]"
                  >
                    <Phone size={15} className="shrink-0 text-[var(--accent)]" />
                    <span className="truncate">Call ({contactOrg.phone})</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopy('phone', contactOrg.phone!)}
                    className="neo-btn inline-flex h-[42px] shrink-0 items-center gap-1 rounded-[12px] px-3 text-[12px] font-medium"
                  >
                    {copiedField === 'phone' ? <Check size={14} className="text-[var(--accent)]" /> : <Copy size={14} />}
                    <span>{copiedField === 'phone' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              )}

              {contactOrg.website && (
                <a
                  href={contactOrg.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="neo-btn flex w-full items-center justify-center gap-2 rounded-[12px] px-4 py-2.5 text-[13px] font-semibold text-[var(--ink)]"
                >
                  <Globe size={15} className="text-[var(--accent)]" />
                  <span>Visit Official Website</span>
                  <ExternalLink size={13} />
                </a>
              )}

              {!buildMailtoHref(contactOrg, carriedLocation) &&
                !formatTelHref(contactOrg.phone) &&
                !contactOrg.website && (
                  <div className="inset-field rounded-[12px] p-3 text-[12.5px] text-[var(--ink-2)]">
                    No valid email, phone, or website URL is available in the 2025 directory for this record.
                  </div>
                )}

              {contactOrg.email && !contactOrg.valid_email && (
                <div className="inset-field rounded-[12px] p-3 text-[11.5px] text-[var(--ink-2)]">
                  Listed email in PDF (<span className="font-mono">{contactOrg.email}</span>) appears malformed, so automated email is disabled.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Start a Collaboration Modal */}
      {collabOrg && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setCollabOrg(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Start a Collaboration"
            className="glass-sheet max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-[28px] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-[28px] sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] pb-3.5">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--accent)]">
                  CHHAYA Partner Outreach
                </span>
                <h2 className="font-display mt-1 text-xl font-semibold text-[var(--ink)]">Start a Collaboration</h2>
              </div>
              <button
                type="button"
                onClick={() => setCollabOrg(null)}
                aria-label="Close collaboration form"
                className="neo-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px]"
              >
                <X size={16} />
              </button>
            </div>

            {submitOutcome ? (
              <div className="mt-4 space-y-4">
                <div
                  className={`rounded-[14px] border p-4 text-[13px] leading-relaxed ${
                    submitOutcome.email_status === 'sent'
                      ? 'border-[var(--accent)]/40 bg-[var(--accent)]/12 text-[var(--ink)]'
                      : 'border-[var(--heat)]/40 bg-[var(--heat)]/10 text-[var(--ink)]'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {submitOutcome.email_status === 'sent' ? (
                      <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                    ) : (
                      <AlertCircle size={18} className="mt-0.5 shrink-0 text-[var(--heat)]" />
                    )}
                    <div>
                      <div className="font-semibold">
                        Request Saved (Ref: {submitOutcome.request_id}) · Status: {submitOutcome.request_status}
                      </div>
                      <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">{submitOutcome.notice}</p>
                    </div>
                  </div>
                </div>

                {submitOutcome.email_status !== 'sent' && submitOutcome.direct_contact && (
                  <div className="inset-field space-y-1.5 rounded-[14px] p-4 text-[12.5px]">
                    <div className="font-semibold text-[var(--ink)]">Direct Contact Fallback</div>
                    {submitOutcome.direct_contact.contact_person && (
                      <div>Contact Person: {submitOutcome.direct_contact.contact_person}</div>
                    )}
                    {submitOutcome.direct_contact.phone && <div>Phone: {submitOutcome.direct_contact.phone}</div>}
                    {submitOutcome.direct_contact.email && <div>Email: {submitOutcome.direct_contact.email}</div>}
                    {submitOutcome.direct_contact.address && <div>Address: {submitOutcome.direct_contact.address}</div>}
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCollabOrg(null)}
                    className="neo-btn-accent rounded-[12px] px-4 py-2 text-[12.5px] font-semibold"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmitCollaboration} className="mt-4 space-y-3.5">
                {formError && (
                  <div className="rounded-[12px] border border-[var(--heat)]/40 bg-[var(--heat)]/10 px-3 py-2 text-[12px] text-[var(--heat)]">
                    {formError}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                      Organisation Name
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={collabOrg.organisation_name}
                      className="inset-field h-10 w-full rounded-[11px] px-3 text-[12.5px] font-medium text-[var(--ink)] opacity-85 outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                      Project Name
                    </label>
                    <input
                      type="text"
                      required
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      className="inset-field h-10 w-full rounded-[11px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                      Project Location *
                    </label>
                    <input
                      type="text"
                      required
                      value={projectLocation}
                      onChange={(e) => setProjectLocation(e.target.value)}
                      placeholder="e.g. T Ward, Dombivli East, Mumbai"
                      className="inset-field h-10 w-full rounded-[11px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                      Activity Type *
                    </label>
                    <select
                      value={activityType}
                      onChange={(e) => setActivityType(e.target.value as CollaborationCreatePayload['activity_type'])}
                      className="inset-field h-10 w-full rounded-[11px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
                    >
                      {ACTIVITY_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                      Your Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={userName}
                      onChange={(e) => setUserName(e.target.value)}
                      placeholder="Full name"
                      className="inset-field h-10 w-full rounded-[11px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                      Your Email *
                    </label>
                    <input
                      type="email"
                      required
                      value={userEmail}
                      onChange={(e) => setUserEmail(e.target.value)}
                      placeholder="you@example.org"
                      className="inset-field h-10 w-full rounded-[11px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                    Contact Number (Optional)
                  </label>
                  <input
                    type="tel"
                    value={contactNumber}
                    onChange={(e) => setContactNumber(e.target.value)}
                    placeholder="+91 ..."
                    className="inset-field h-10 w-full rounded-[11px] px-3 text-[12.5px] text-[var(--ink)] outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                    Message *
                  </label>
                  <textarea
                    required
                    rows={4}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Describe the proposed greening site, sapling target, or collaboration timeline..."
                    className="inset-field w-full rounded-[11px] p-3 text-[12.5px] text-[var(--ink)] outline-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setCollabOrg(null)}
                    className="neo-btn rounded-[12px] px-4 py-2.5 text-[12.5px] font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="neo-btn-accent inline-flex items-center gap-1.5 rounded-[12px] px-5 py-2.5 text-[12.5px] font-semibold disabled:opacity-50"
                  >
                    {submitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                    <span>{submitting ? 'Submitting...' : 'Submit Request'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
