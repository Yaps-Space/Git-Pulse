import { getServerSession } from "next-auth"
import { authOptions } from "@/shared/lib/auth"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/shared/lib/firebase"
import { doc, getDoc, updateDoc, collection, query, where, getDocs } from "firebase/firestore"
import { getProviderTokens } from "@/shared/lib/getProviderTokens"
import { getValidGitLabToken } from "@/shared/lib/gitlab"
import { GithubCommit, GitlabCommit, MembershipDoc, MlPredictResponse } from "@/features/team-space/detail/types/analyzeTypes"

interface MemberProviderIdentity {
  githubLogin?:    string
  gitlabId?:       string
  gitlabEmail?:    string
  gitlabUsername?: string
  gitlabName?:     string
}

function getLastNMonths(n: number): { year: number; month: number }[] {
  const now    = new Date()
  const result = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    result.push({ year: d.getFullYear(), month: d.getMonth() })
  }
  return result
}

async function getRepoProvider(repoFullName: string, ownerId: string): Promise<"github" | "gitlab"> {
  const snap = await getDocs(
    query(
      collection(db, "repositories"),
      where("fullName", "==", repoFullName),
      where("userId", "==", ownerId)
    )
  )
  if (snap.empty) return "github"
  return (snap.docs[0].data().provider as "github" | "gitlab") ?? "github"
}

async function getTokenForProvider(
  provider: "github" | "gitlab",
  teamSpaceOwnerId: string,
  fallbackUserId: string
): Promise<string | null> {
  const targetUserId = teamSpaceOwnerId || fallbackUserId

  const tryFor = async (userId: string) => {
    const base = await getProviderTokens(userId)
    if (provider === "github") return base.githubToken
    return base.gitlabToken ? await getValidGitLabToken(userId) : null
  }

  const targetToken = await tryFor(targetUserId)
  if (targetToken) return targetToken

  return tryFor(fallbackUserId)
}

async function getMemberProviderIdentity(member: MembershipDoc): Promise<MemberProviderIdentity> {
  const fallback: MemberProviderIdentity = {
    githubLogin:    member.userLogin?.toLowerCase(),
    gitlabUsername: member.userLogin?.toLowerCase(),
  }

  if (!member.userId) return fallback

  const userSnap = await getDoc(doc(db, "users", member.userId))
  if (!userSnap.exists()) return fallback

  const linked = userSnap.data().linkedProviders ?? {}
  return {
    githubLogin:    (linked.github?.username as string | undefined)?.toLowerCase() ?? fallback.githubLogin,
    gitlabId:       linked.gitlab?.id as string | undefined,
    gitlabEmail:    (linked.gitlab?.email as string | undefined)?.toLowerCase(),
    gitlabUsername: (linked.gitlab?.username as string | undefined)?.toLowerCase() ?? fallback.gitlabUsername,
    gitlabName:     (linked.gitlab?.name as string | undefined)?.toLowerCase(),
  }
}

function matchesGitlabCommit(c: GitlabCommit, identity: MemberProviderIdentity): boolean {
  const email = c.author_email?.toLowerCase()
  const name  = c.author_name?.toLowerCase()
  const noreplyEmail = identity.gitlabId && identity.gitlabUsername
    ? `${identity.gitlabId}-${identity.gitlabUsername}@users.noreply.gitlab.com`
    : undefined

  return (
    (!!identity.gitlabEmail && email === identity.gitlabEmail) ||
    (!!identity.gitlabName && name === identity.gitlabName) ||
    (!!identity.gitlabUsername && name === identity.gitlabUsername) ||
    (!!noreplyEmail && email === noreplyEmail)
  )
}

async function fetchMemberCommitDates(
  repoFullName: string,
  provider:     "github" | "gitlab",
  identity:     MemberProviderIdentity,
  sinceStr:     string,
  token:        string | null,
): Promise<string[]> {
  const dates: string[] = []
  if (!token) return dates

  if (provider === "github") {
    let page = 1
    while (true) {
      const res = await fetch(
        `https://api.github.com/repos/${repoFullName}/commits?per_page=100&page=${page}&since=${sinceStr}`,
        { headers: { Authorization: `Bearer ${token}` } }
      )
      if (!res.ok) {
        console.error("[fetchMemberCommitDates] github fetch failed", repoFullName, res.status)
        break
      }
      const data = await res.json() as GithubCommit[]
      if (!Array.isArray(data) || data.length === 0) break
      data.forEach(c => {
        const login =
          c.author?.login?.toLowerCase() ||
          c.commit?.author?.email?.toLowerCase() ||
          c.commit?.author?.name?.toLowerCase()
        if (login === identity.githubLogin) dates.push(c.commit?.author?.date || "")
      })
      if (data.length < 100) break
      page++
    }
    return dates
  }

  const encodedRepo = encodeURIComponent(repoFullName)
  let page = 1
  let totalFetched = 0
  while (true) {
    const res = await fetch(
      `https://gitlab.com/api/v4/projects/${encodedRepo}/repository/commits?per_page=100&page=${page}&since=${sinceStr}`,
      { headers: { Authorization: `Bearer ${token}` } }
    )
    if (!res.ok) {
      console.error("[fetchMemberCommitDates] gitlab fetch failed", repoFullName, res.status)
      break
    }
    const data = await res.json() as GitlabCommit[]
    if (!Array.isArray(data) || data.length === 0) break
    totalFetched += data.length
    data.forEach(c => {
      if (matchesGitlabCommit(c, identity)) dates.push(c.authored_date || "")
    })
    if (data.length < 100) break
    page++
  }
  if (totalFetched > 0 && dates.length === 0) {
    console.error("[fetchMemberCommitDates] no gitlab match", repoFullName, identity)
  }
  return dates
}

async function fetchRepoTotalCommits(
  repoFullName: string,
  provider:     "github" | "gitlab",
  sinceStr:     string,
  token:        string | null,
): Promise<number> {
  let total = 0
  if (!token) return total

  if (provider === "github") {
    let page = 1
    while (true) {
      const res = await fetch(
        `https://api.github.com/repos/${repoFullName}/commits?per_page=100&page=${page}&since=${sinceStr}`,
        { headers: { Authorization: `Bearer ${token}` } }
      )
      if (!res.ok) {
        console.error("[fetchRepoTotalCommits] github fetch failed", repoFullName, res.status)
        break
      }
      const data = await res.json() as GithubCommit[]
      if (!Array.isArray(data) || data.length === 0) break
      total += data.length
      if (data.length < 100) break
      page++
    }
    return total
  }

  const encodedRepo = encodeURIComponent(repoFullName)
  let page = 1
  while (true) {
    const res = await fetch(
      `https://gitlab.com/api/v4/projects/${encodedRepo}/repository/commits?per_page=100&page=${page}&since=${sinceStr}`,
      { headers: { Authorization: `Bearer ${token}` } }
    )
    if (!res.ok) {
      console.error("[fetchRepoTotalCommits] gitlab fetch failed", repoFullName, res.status)
      break
    }
    const data = await res.json() as unknown[]
    if (!Array.isArray(data) || data.length === 0) break
    total += data.length
    if (data.length < 100) break
    page++
  }
  return total
}

async function callMLPredictor(memberCommitCount: number, contributionShare: number, activeWeeks: number, activeRatio: number): Promise<MlPredictResponse> {
  const ML_URL = process.env.NEXT_PUBLIC_ML_SERVICE_URL || "http://127.0.0.1:8000"
  const mlRes  = await fetch(`${ML_URL}/predict/contributor`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({
      commit_count:     memberCommitCount,
      contribution_pct: contributionShare * 100,
      active_weeks:     activeWeeks,
      active_ratio:     activeRatio,
    }),
  })
  return mlRes.json() as Promise<MlPredictResponse>
}

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; memberId: string }> }
) {
  const { id: classId, memberId } = await params
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const [tsSnap, memberSnap] = await Promise.all([
      getDoc(doc(db, "teamSpaces", classId)),
      getDoc(doc(db, "memberships", memberId)),
    ])

    if (!tsSnap.exists())     return NextResponse.json({ error: "Team not found" },   { status: 404 })
    if (!memberSnap.exists()) return NextResponse.json({ error: "Member not found" }, { status: 404 })

    const ts     = tsSnap.data()
    const member = { membershipId: memberSnap.id, ...memberSnap.data() } as MembershipDoc

    await updateDoc(doc(db, "memberships", memberId), { memberStatus: "analyzing" })

    const repoFullNames: string[] = Array.isArray(ts.repoFullNames)
      ? ts.repoFullNames
      : ts.repoFullName ? [ts.repoFullName as string] : []

    const since = new Date()
    since.setFullYear(since.getFullYear() - 1)
    const sinceStr = since.toISOString()

    const last12Months = getLastNMonths(12)
    const identity      = await getMemberProviderIdentity(member)

    const datesByRepo: Record<string, string[]> = {}
    const commitsPerMonthByRepo: Record<string, number[]> = {}
    const commitVelocityByRepo: Record<string, number> = {}
    const contributionShareByRepo: Record<string, number> = {}
    const activityConsistencyByRepo: Record<string, number> = {}
    const activeWeeksRatioByRepo: Record<string, number> = {}
    const statusByRepo: Record<string, string> = {}
    const recommendationByRepo: Record<string, string> = {}

    let totalRepoCommitsAll = 0

    for (const repoFullName of repoFullNames) {
      const provider = await getRepoProvider(repoFullName, ts.ownerId as string)
      const token    = await getTokenForProvider(provider, ts.ownerId as string, session.user.id)

      const memberDates = await fetchMemberCommitDates(
        repoFullName, provider, identity, sinceStr, token
      )
      const repoTotalCommits = await fetchRepoTotalCommits(
        repoFullName, provider, sinceStr, token
      )

      datesByRepo[repoFullName] = memberDates
      totalRepoCommitsAll += repoTotalCommits

      const memberCommitCount = memberDates.length
      const commitVelocity    = memberCommitCount / 52
      const contributionShare = repoTotalCommits > 0 ? memberCommitCount / repoTotalCommits : 0

      const weeks = new Set(memberDates.map((d: string) => {
        const date        = new Date(d)
        const startOfYear = new Date(date.getFullYear(), 0, 1)
        return Math.floor((date.getTime() - startOfYear.getTime()) / (7 * 86400000))
      }))
      const activeWeeksRatio    = Math.min(weeks.size / 52, 1)
      const activityConsistency = memberCommitCount > 0 ? weeks.size / 52 : 0

      commitVelocityByRepo[repoFullName] = commitVelocity
      contributionShareByRepo[repoFullName] = contributionShare
      activityConsistencyByRepo[repoFullName] = activityConsistency
      activeWeeksRatioByRepo[repoFullName] = activeWeeksRatio

      commitsPerMonthByRepo[repoFullName] = last12Months.map(({ year, month }) =>
        memberDates.filter((d: string) => {
          const date = new Date(d)
          return date.getFullYear() === year && date.getMonth() === month
        }).length
      )

      const mlData = await callMLPredictor(memberCommitCount, contributionShare, weeks.size, activeWeeksRatio)
      statusByRepo[repoFullName] = mlData.status
      recommendationByRepo[repoFullName] = mlData.recommendation
    }

    const allDates = Object.values(datesByRepo).flat()
    const memberCommitCount = allDates.length
    const commitVelocity    = memberCommitCount / 52
    const contributionShare = totalRepoCommitsAll > 0 ? memberCommitCount / totalRepoCommitsAll : 0

    const weeks = new Set(allDates.map((d: string) => {
      const date        = new Date(d)
      const startOfYear = new Date(date.getFullYear(), 0, 1)
      return Math.floor((date.getTime() - startOfYear.getTime()) / (7 * 86400000))
    }))
    const activeWeeksRatio    = Math.min(weeks.size / 52, 1)
    const activityConsistency = memberCommitCount > 0 ? weeks.size / 52 : 0

    const commitsPerMonth = last12Months.map(({ year, month }) =>
      allDates.filter((d: string) => {
        const date = new Date(d)
        return date.getFullYear() === year && date.getMonth() === month
      }).length
    )

    const mlData = await callMLPredictor(memberCommitCount, contributionShare, weeks.size, activeWeeksRatio)

    await updateDoc(doc(db, "memberships", memberId), {
      memberStatus:          mlData.status,
      commitVelocity,
      contributionShare,
      activityConsistency,
      activeWeeksRatio,
      commitsPerMonth,
      commitsPerMonthByRepo,
      commitVelocityByRepo,
      contributionShareByRepo,
      activityConsistencyByRepo,
      activeWeeksRatioByRepo,
      statusByRepo,
      recommendationByRepo,
      recommendation:        mlData.recommendation,
      analyzedAt:            new Date(),
    })

    return NextResponse.json({ success: true })
  } catch (e) {
    console.error("Analyze member error:", e)
    return NextResponse.json({ error: "Failed" }, { status: 500 })
  }
}