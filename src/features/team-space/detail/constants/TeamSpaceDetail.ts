export const STATUS_COLOR: Record<string, string> = {
  Active:     "#83ECA7",
  Moderate:   "#FFDF61",
  Inactive:   "#FF9898",
  Pending:    "#dbcdff",
  Analyzing:  "#bdbaba",
  Not_joined: "#EBEBEB",
}

export const STATUS_LABEL: Record<string, string> = {
  Active:     "Active",
  Moderate:   "Moderate",
  Inactive:   "Inactive",
  Pending:    "Pending",
  Analyzing:  "Analyzing",
  Not_joined: "Belum Join",
}

export const STATUS_STATS_CONFIG = [
  { key: "Active",   label: "Active",   description: "Total account aktif",       keys: ["Active",   "ACTIVE"]   },
  { key: "Moderate", label: "Moderate", description: "Total account moderate",    keys: ["Moderate", "MODERATE"] },
  { key: "Inactive", label: "Inactive", description: "Total account tidak aktif", keys: ["Inactive", "INACTIVE"] },
]

export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]

export function getLastNMonthLabels(n: number): string[] {
  const now    = new Date()
  const result = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    result.push(MONTH_NAMES[d.getMonth()])
  }
  return result
}

const NO_DATA_STATUSES = ["pending", "not_joined", "analyzing"]

export function hasMemberData(status?: string): boolean {
  return !!status && !NO_DATA_STATUSES.includes(status.toLowerCase())
}

export const CONSISTENCY_LABEL = (value: number, status?: string, commitVelocity?: number): string => {
  if (!hasMemberData(status)) return "-"
  if (commitVelocity === 0) return "Tidak Ada Aktivitas"
  if (value >= 0.5) return "Sangat Konsisten"
  if (value >= 0.25) return "Konsisten"
  return "Tidak Konsisten"
}

export function formatCommitVelocity(value: number, status?: string): string {
  return hasMemberData(status) ? `${value.toFixed(1)} / minggu` : "-"
}

export function formatContributionShare(value: number, status?: string): string {
  return hasMemberData(status) ? `${(value * 100).toFixed(1)}%` : "-"
}

export function formatActiveWeeksRatio(value: number, status?: string): string {
  return hasMemberData(status) ? `${Math.round(value * 100)}%` : "-"
}

export const getContributionItems = (membership: {
  commitVelocity:      number
  contributionShare:   number
  activityConsistency: number
  activeWeeksRatio:    number
  status?:             string
}) => [
  { label: "Frekuensi Commits", value: formatCommitVelocity(membership.commitVelocity, membership.status) },
  { label: "Kontribusi",        value: formatContributionShare(membership.contributionShare, membership.status) },
  { label: "Konsistensi",       value: CONSISTENCY_LABEL(membership.activityConsistency, membership.status, membership.commitVelocity) },
  { label: "Active Weeks",      value: formatActiveWeeksRatio(membership.activeWeeksRatio, membership.status) },
]