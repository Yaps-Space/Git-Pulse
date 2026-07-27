export interface GithubCommit {
  author: { login?: string } | null
  commit: {
    author: {
      email?: string
      name?:  string
      date?:  string
    }
  }
}

export interface GitlabCommit {
  author_email?:  string
  author_name?:   string
  authored_date?: string
}

export interface MembershipDoc {
  membershipId: string
  userName:     string
  userLogin?:   string
  userId?:      string
  [key: string]: unknown
}

export interface MlPredictResponse {
  status:         string
  recommendation: string
}