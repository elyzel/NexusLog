import type { Finding, RuleCoverage } from '../types/log'

export interface RuleResult {
  coverage: RuleCoverage
  findings: Finding[]
}
