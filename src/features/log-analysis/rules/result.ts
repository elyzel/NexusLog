import type { Finding, RuleCoverage } from '../model/log'

export interface RuleResult {
  coverage: RuleCoverage
  findings: Finding[]
}
